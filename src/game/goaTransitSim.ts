import {
  TRANSIT_MODE_COLORS,
  type GoaTransitRawFile,
  type LiveStopTime,
  type LiveVehicle,
  type RentalHub,
  type SearchEntry,
  type TransitAlert,
  type TransitMode,
  type TransitRouteDef,
  type TransitStop,
  type VehicleSpecs,
} from '../types/transit';

export interface GoaTransitSim {
  routes: TransitRouteDef[];
  stations: TransitStop[];
  rentalHubs: RentalHub[];
  alerts: TransitAlert[];
  getVehicles: () => LiveVehicle[];
  getVehicleById: (id: string) => LiveVehicle | undefined;
  getRouteById: (id: string) => TransitRouteDef | undefined;
  getCounts: () => Record<TransitMode, number>;
  getTrafficJamsKm: () => number;
  getSearchEntries: () => SearchEntry[];
  step: (elapsedSec: number) => void;
}

type LonLat = [number, number];

interface BridgeRaw {
  id: number;
  name: string;
  style?: string;
  pts: LonLat[];
}

interface RoadRaw {
  c?: number;
  b?: number;
  n?: string;
  r?: string;
  p: number[];
}

interface HeritageRaw {
  name: string;
  kind?: string;
  lat: number;
  lon: number;
}

interface MetaRaw {
  origin: {
    lat: number;
    lon: number;
    mPerDegLat: number;
    mPerDegLon: number;
  };
}

interface PrecomputedRoute {
  def: TransitRouteDef;
  cumDistM: Float64Array;
  totalLenM: number;
  isFlight: boolean;
  isArrival?: boolean;
  isPatrol?: boolean;
  cruiseAltM: number;
}

interface VehicleSimState {
  vehicle: LiveVehicle;
  route: PrecomputedRoute;
  basePhase: number;
  speedScale: number;
  dwellFrac: number;
  baseDelayMin: number;
  delayPhase: number;
  altitudeBaseM: number;
  isPatrol: boolean;
  isFlight: boolean;
  isArrival: boolean;
  lastTimelineMin: number;
  lastNextIdx: number;
  lastDir: 1 | -1;
}

const DEFAULT_META: MetaRaw = {
  origin: {
    lat: 15.4989,
    lon: 73.8278,
    mPerDegLat: 110650.0,
    mPerDegLon: 107271.91317075327,
  },
};

const M_PER_DEG_LAT = 110650;
const M_PER_DEG_LON = 107272;
const DEG_PER_RAD = 180 / Math.PI;
const IST_OFFSET_MS = 5.5 * 3600 * 1000;

function seededRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function isValidGoaCoord(lon: number, lat: number, wide = false): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (wide) {
    return lat >= 14.55 && lat <= 16.05 && lon >= 73.15 && lon <= 74.65;
  }
  return lat >= 14.8 && lat <= 15.88 && lon >= 73.55 && lon <= 74.45;
}

function distMeters(a: LonLat, b: LonLat): number {
  const dx = (b[0] - a[0]) * M_PER_DEG_LON;
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

function bearingDeg(a: LonLat, b: LonLat): number {
  const dx = (b[0] - a[0]) * M_PER_DEG_LON;
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return 0;
  let deg = Math.atan2(dx, dy) * DEG_PER_RAD;
  if (deg < 0) deg += 360;
  return deg;
}

function normalizeAngleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function computeCumDist(path: LonLat[]): Float64Array {
  const out = new Float64Array(path.length);
  for (let i = 1; i < path.length; i++) {
    out[i] = out[i - 1] + distMeters(path[i - 1], path[i]);
  }
  return out;
}

function projectFractionOnPath(path: LonLat[], cum: Float64Array, lon: number, lat: number): number {
  const total = cum[cum.length - 1];
  if (total <= 1 || path.length < 2) return 0;
  let bestDistSq = Infinity;
  let bestLen = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const ax = path[i][0] * M_PER_DEG_LON;
    const ay = path[i][1] * M_PER_DEG_LAT;
    const bx = path[i + 1][0] * M_PER_DEG_LON;
    const by = path[i + 1][1] * M_PER_DEG_LAT;
    const px = lon * M_PER_DEG_LON;
    const py = lat * M_PER_DEG_LAT;
    const vx = bx - ax;
    const vy = by - ay;
    const lenSq = vx * vx + vy * vy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq)) : 0;
    const cx = ax + vx * t;
    const cy = ay + vy * t;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestLen = cum[i] + t * (cum[i + 1] - cum[i]);
    }
  }
  return Math.max(0, Math.min(1, bestLen / total));
}

function interpolatePath(
  route: PrecomputedRoute,
  frac: number,
  out: { lon: number; lat: number; headingDeg: number },
): void {
  const path = route.def.path;
  const cum = route.cumDistM;
  const n = path.length;
  if (n === 0) {
    out.lon = 73.8282;
    out.lat = 15.499;
    out.headingDeg = 0;
    return;
  }
  if (n === 1 || route.totalLenM <= 0.1) {
    out.lon = path[0][0];
    out.lat = path[0][1];
    out.headingDeg = 0;
    return;
  }

  const clamped = Math.max(0, Math.min(1, frac));
  const target = clamped * route.totalLenM;

  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid - 1;
  }

  const segStart = cum[lo];
  const segLen = Math.max(0.001, cum[lo + 1] - segStart);
  const t = Math.max(0, Math.min(1, (target - segStart) / segLen));
  const a = path[lo];
  const b = path[lo + 1];
  out.lon = a[0] + (b[0] - a[0]) * t;
  out.lat = a[1] + (b[1] - a[1]) * t;

  let hdg = bearingDeg(a, b);
  if (t > 0.72 && lo < n - 2) {
    const nextHdg = bearingDeg(path[lo + 1], path[lo + 2]);
    const blend = (t - 0.72) / 0.28;
    hdg = (hdg + normalizeAngleDiff(hdg, nextHdg) * blend * 0.5 + 360) % 360;
  } else if (t < 0.28 && lo > 0) {
    const prevHdg = bearingDeg(path[lo - 1], path[lo]);
    const blend = (0.28 - t) / 0.28;
    hdg = (hdg + normalizeAngleDiff(hdg, prevHdg) * blend * 0.5 + 360) % 360;
  }
  out.headingDeg = hdg;
}

function getIstTotalMinutes(nowMs: number): number {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes() + ist.getUTCSeconds() / 60;
}

function formatHHMM(totalMinutes: number): string {
  const m = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
}

function worldToLonLat(x: number, z: number, meta: MetaRaw): LonLat {
  return [
    meta.origin.lon + x / meta.origin.mPerDegLon,
    meta.origin.lat - z / meta.origin.mPerDegLat,
  ];
}

function normalizeLonLatArray(raw: unknown, meta: MetaRaw, wide = false): LonLat[] {
  if (!Array.isArray(raw)) return [];
  const out: LonLat[] = [];
  for (let i = 0; i < raw.length; i++) {
    const pt = raw[i];
    if (Array.isArray(pt) && pt.length >= 2) {
      const a = Number(pt[0]);
      const b = Number(pt[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      let lon = a;
      let lat = b;
      // Handle swapped [lat, lon] pairs cleanly (Goa lat ~15, lon ~73.8)
      if (a >= 14.4 && a <= 16.2 && b >= 73.0 && b <= 74.8) {
        lat = a;
        lon = b;
      } else if (Math.abs(a) > 180 || Math.abs(b) > 90) {
        const ll = worldToLonLat(a, b, meta);
        lon = ll[0];
        lat = ll[1];
      }
      if (isValidGoaCoord(lon, lat, wide)) {
        if (out.length === 0 || distMeters(out[out.length - 1], [lon, lat]) > 3) {
          out.push([lon, lat]);
        }
      }
    } else if (pt && typeof pt === 'object') {
      const rec = pt as Record<string, unknown>;
      const lat = Number(rec.lat);
      const lon = Number(rec.lon ?? rec.lng);
      if (isValidGoaCoord(lon, lat, wide)) {
        if (out.length === 0 || distMeters(out[out.length - 1], [lon, lat]) > 3) {
          out.push([lon, lat]);
        }
      }
    }
  }
  return out;
}

function stitchSegments(segments: LonLat[][], maxGapM = 65): LonLat[] {
  if (segments.length === 0) return [];
  const pool = segments.filter((s) => s.length >= 2).map((s) => s.slice());
  if (pool.length === 0) return [];

  let chain = pool.shift()!;
  let changed = true;
  while (changed && pool.length > 0) {
    changed = false;
    let bestIdx = -1;
    let bestDist = maxGapM;
    let mode: 'append' | 'append-rev' | 'prepend' | 'prepend-rev' = 'append';

    const head = chain[0];
    const tail = chain[chain.length - 1];
    for (let i = 0; i < pool.length; i++) {
      const seg = pool[i];
      const s0 = seg[0];
      const s1 = seg[seg.length - 1];
      const dTailStart = distMeters(tail, s0);
      if (dTailStart < bestDist) {
        bestDist = dTailStart;
        bestIdx = i;
        mode = 'append';
      }
      const dTailEnd = distMeters(tail, s1);
      if (dTailEnd < bestDist) {
        bestDist = dTailEnd;
        bestIdx = i;
        mode = 'append-rev';
      }
      const dHeadEnd = distMeters(head, s1);
      if (dHeadEnd < bestDist) {
        bestDist = dHeadEnd;
        bestIdx = i;
        mode = 'prepend';
      }
      const dHeadStart = distMeters(head, s0);
      if (dHeadStart < bestDist) {
        bestDist = dHeadStart;
        bestIdx = i;
        mode = 'prepend-rev';
      }
    }

    if (bestIdx >= 0) {
      const picked = pool.splice(bestIdx, 1)[0];
      if (mode === 'append') chain = chain.concat(picked);
      else if (mode === 'append-rev') chain = chain.concat(picked.reverse());
      else if (mode === 'prepend') chain = picked.concat(chain);
      else chain = picked.reverse().concat(chain);
      changed = true;
    }
  }
  return chain;
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

// ---------- Rolling Stock Specifications ----------

const SPECS_VANDE_BHARAT: VehicleSpecs = {
  model: 'Vande Bharat (Train 18)',
  maker: 'ICF Chennai',
  built: '2023',
  lengthM: 210,
  seats: 530,
  topSpeedKmh: 160,
  drive: '25 kV AC EMU (Distributed)',
  cars: 8,
  description: 'Goa–Mumbai semi-high-speed Vistadome-window express along Konkan Railway.',
};

const SPECS_KONKAN_LHB: VehicleSpecs = {
  model: 'LHB Superfast Express',
  maker: 'RCF Kapurthala / WAP-7',
  built: '2018–2024',
  lengthM: 240,
  seats: 1180,
  topSpeedKmh: 130,
  drive: '25 kV AC Electric / WDP-4D',
  cars: 18,
  description: 'Flagship Konkan Railway & SWR long-distance express linking Goa with Mumbai and Delhi.',
};

const SPECS_SWR_PASSENGER: VehicleSpecs = {
  model: 'ICF / DEMU Coastal Shuttle',
  maker: 'ICF Chennai / WDM-3A',
  built: '2014–2021',
  lengthM: 175,
  seats: 640,
  topSpeedKmh: 85,
  drive: 'Diesel-Electric (B-G)',
  cars: 8,
  description: 'Scenic ghat and estuarine passenger rail connecting Vasco, Madgaon, Kulem and Dudhsagar.',
};

const SPECS_KTC_EV: VehicleSpecs = {
  model: 'Kadamba Smart EV (12m)',
  maker: 'PMI / JBM / Olectra',
  built: '2023–2025',
  lengthM: 12,
  seats: 41,
  topSpeedKmh: 80,
  drive: 'Battery Electric (300 kWh)',
  description: 'Zero-emission AC coastal shuttle operated by Kadamba Transport Corporation across Goa.',
};

const SPECS_KTC_CLASSIC: VehicleSpecs = {
  model: 'KTC Express Intercity',
  maker: 'Tata Marcopolo / Ashok Leyland',
  built: '2017–2022',
  lengthM: 11,
  seats: 46,
  topSpeedKmh: 75,
  drive: 'BS-VI Diesel',
  description: 'Iconic red-and-cream Goa state bus serving inter-taluka stands and coastal villages.',
};

const SPECS_FERRY: VehicleSpecs = {
  model: 'Double-Ended Ro-Ro Ferry',
  maker: 'Goa River Navigation Dept',
  built: '2006–2024',
  lengthM: 26,
  seats: 140,
  topSpeedKmh: 16,
  drive: 'Twin Marine Diesel',
  description: 'Flat-deck steel river ferry carrying scooters, cars and foot passengers across Goa estuaries.',
};

const SPECS_CASINO_SHIP: VehicleSpecs = {
  model: 'Offshore Casino / River Cruise',
  maker: 'Mandovi Maritime Fleet',
  built: '2012–2022',
  lengthM: 66,
  seats: 900,
  topSpeedKmh: 18,
  drive: 'Twin Azimuth Marine Diesel',
  description: 'Multi-deck illuminated entertainment and sunset cruise vessel on the Mandovi River.',
};

const SPECS_CARGO_SHIP: VehicleSpecs = {
  model: 'Coastal Bulk / Cruise Liner',
  maker: 'Mormugao Port Shipping',
  built: '2010–2020',
  lengthM: 165,
  seats: 24,
  topSpeedKmh: 28,
  drive: 'Marine Heavy-Fuel / LNG',
  description: 'Deep-draft vessel transiting Mormugao Harbour approaches and the Arabian Sea corridor.',
};

const SPECS_AIRLINER: VehicleSpecs = {
  model: 'Airbus A320neo / B737-8',
  maker: 'Airbus / Boeing',
  built: '2019–2025',
  lengthM: 38,
  seats: 186,
  topSpeedKmh: 840,
  drive: 'Twin High-Bypass Turbofans',
  description: 'Scheduled domestic and international flight operating into GOI Dabolim or GOX Mopa.',
};

const SPECS_ROAD_TAXI: VehicleSpecs = {
  model: 'Goa Tourist Taxi',
  maker: 'Maruti / Hyundai',
  built: '2020–2025',
  lengthM: 4.3,
  seats: 4,
  topSpeedKmh: 110,
  drive: 'Petrol / CNG / EV',
  description: 'Licensed white-and-blue coastal tourist cab flowing across NH-66 and Mandovi/Zuari bridges.',
};

const SPECS_ROAD_CAR: VehicleSpecs = {
  model: 'Private Hatchback / SUV',
  maker: 'Tata / Mahindra / Suzuki',
  built: '2018–2025',
  lengthM: 4.2,
  seats: 5,
  topSpeedKmh: 110,
  drive: 'Petrol / EV',
  description: 'Live highway flow sample vehicle on Goa arterial roads and bridges.',
};

const SPECS_COAST_GUARD: VehicleSpecs = {
  model: 'HAL ALH Dhruv Mk-III',
  maker: 'Hindustan Aeronautics Ltd',
  built: '2021',
  lengthM: 15.9,
  seats: 12,
  topSpeedKmh: 250,
  drive: 'Twin Shakti Turboshafts',
  description: 'Indian Coast Guard Air Enclave Goa maritime surveillance and SAR patrol helicopter.',
};

// ---------- Verified Built-in Goa Coordinate Corridors (Fallback + Enrichment) ----------

const KR_MAINLINE_FALLBACK: LonLat[] = [
  [73.8169, 15.7248], // Pernem
  [73.8295, 15.6542], // Thivim
  [73.8602, 15.5885], // Tivim->Corlim curve
  [73.8965, 15.5345], // Approach Karmali
  [73.9278, 15.4932], // Karmali (Old Goa)
  [73.9382, 15.4422], // Zuari rail bridge north
  [73.9344, 15.3991], // Zuari rail bridge south
  [73.9316, 15.3526], // Verna
  [73.9194, 15.3136], // Majorda
  [73.9318, 15.2911], // Suravali
  [73.9562, 15.2683], // Madgaon Junction
  [73.9896, 15.2141], // Approach Balli
  [74.0207, 15.1636], // Balli
  [74.0419, 15.0755], // Barcem curve
  [74.0468, 14.9964], // Canacona
  [74.0846, 14.9488], // Loliem approach
  [74.1047, 14.9163], // Loliem
];

const SWR_LINE_FALLBACK: LonLat[] = [
  [73.8141, 15.3958], // Vasco da Gama
  [73.8355, 15.3886], // Dabolim Halt
  [73.8812, 15.3712], // Sankval curve
  [73.9022, 15.3492], // Cansaulim
  [73.9194, 15.3136], // Majorda Jn
  [73.9318, 15.2911], // Suravali
  [73.9562, 15.2683], // Madgaon Jn
  [74.0185, 15.2602], // Chandor Goa
  [74.0725, 15.2589], // Sanvordem Curchorem approach
  [74.1055, 15.2624], // Sanvordem Curchorem
  [74.1561, 15.2951], // Kalay
  [74.2225, 15.3358], // Kulem
  [74.2738, 15.3249], // Western Ghats climb
  [74.3143, 15.3156], // Dudhsagar Falls Viaduct
  [74.3268, 15.3262], // Sonaulim
];

const DDS_SHUTTLE_FALLBACK: LonLat[] = [
  [74.2225, 15.3358], // Kulem
  [74.2545, 15.3292],
  [74.2858, 15.3212],
  [74.3143, 15.3156], // Dudhsagar Falls
  [74.3268, 15.3262], // Sonaulim
];

const FALLBACK_STATIONS: TransitStop[] = [
  // Rail Stations (KR & SWR)
  { id: 'st-pernem', name: 'Pernem', kind: 'rail', lat: 15.7248, lon: 73.8169, code: 'PERN', platforms: 2 },
  { id: 'st-thivim', name: 'Thivim', kind: 'rail', lat: 15.6542, lon: 73.8295, code: 'THVM', platforms: 3 },
  { id: 'st-karmali', name: 'Karmali (Old Goa)', kind: 'rail', lat: 15.4932, lon: 73.9278, code: 'KRMI', platforms: 2 },
  { id: 'st-verna', name: 'Verna', kind: 'rail', lat: 15.3526, lon: 73.9316, code: 'VEN', platforms: 2 },
  { id: 'st-majorda', name: 'Majorda Jn', kind: 'rail', lat: 15.3136, lon: 73.9194, code: 'MJO', platforms: 3 },
  { id: 'st-suravali', name: 'Suravali', kind: 'rail', lat: 15.2911, lon: 73.9318, code: 'SRVX', platforms: 2 },
  { id: 'st-madgaon', name: 'Madgaon Junction', kind: 'rail', lat: 15.2683, lon: 73.9562, code: 'MAO', platforms: 5 },
  { id: 'st-balli', name: 'Balli', kind: 'rail', lat: 15.1636, lon: 74.0207, code: 'BLLI', platforms: 2 },
  { id: 'st-canacona', name: 'Canacona', kind: 'rail', lat: 14.9964, lon: 74.0468, code: 'CNO', platforms: 2 },
  { id: 'st-loliem', name: 'Loliem', kind: 'rail', lat: 14.9163, lon: 74.1047, code: 'LOL', platforms: 2 },
  { id: 'st-vasco', name: 'Vasco da Gama', kind: 'rail', lat: 15.3958, lon: 73.8141, code: 'VSG', platforms: 4 },
  { id: 'st-dabolim', name: 'Dabolim', kind: 'rail', lat: 15.3886, lon: 73.8355, code: 'DBM', platforms: 1 },
  { id: 'st-cansaulim', name: 'Cansaulim', kind: 'rail', lat: 15.3492, lon: 73.9022, code: 'CSM', platforms: 2 },
  { id: 'st-chandor', name: 'Chandor Goa', kind: 'rail', lat: 15.2602, lon: 74.0185, code: 'CNR', platforms: 1 },
  { id: 'st-sanvordem', name: 'Sanvordem Curchorem', kind: 'rail', lat: 15.2624, lon: 74.1055, code: 'SVM', platforms: 2 },
  { id: 'st-kalay', name: 'Kalay', kind: 'rail', lat: 15.2951, lon: 74.1561, code: 'KLY', platforms: 1 },
  { id: 'st-kulem', name: 'Kulem', kind: 'rail', lat: 15.3358, lon: 74.2225, code: 'QLM', platforms: 3 },
  { id: 'st-dudhsagar', name: 'Dudhsagar Falls', kind: 'rail', lat: 15.3156, lon: 74.3143, code: 'DDS', platforms: 1 },
  { id: 'st-sonaulim', name: 'Sonaulim', kind: 'rail', lat: 15.3262, lon: 74.3268, code: 'SLM', platforms: 1 },

  // Major KTC Bus Stands
  { id: 'bus-panaji', name: 'Panaji KTC Bus Stand', kind: 'bus', lat: 15.4959, lon: 73.8396, code: 'KTC-PJM', platforms: 16 },
  { id: 'bus-mapusa', name: 'Mapusa KTC Bus Stand', kind: 'bus', lat: 15.5914, lon: 73.8124, code: 'KTC-MAP', platforms: 12 },
  { id: 'bus-margao', name: 'Margao KTC Bus Stand', kind: 'bus', lat: 15.2862, lon: 73.9631, code: 'KTC-MAO', platforms: 14 },
  { id: 'bus-vasco', name: 'Vasco KTC Bus Stand', kind: 'bus', lat: 15.3982, lon: 73.8121, code: 'KTC-VSG', platforms: 8 },
  { id: 'bus-ponda', name: 'Ponda KTC Bus Stand', kind: 'bus', lat: 15.4021, lon: 74.0067, code: 'KTC-PND', platforms: 8 },
  { id: 'bus-calangute', name: 'Calangute Market', kind: 'bus', lat: 15.5456, lon: 73.7646, code: 'CLG', platforms: 2 },
  { id: 'bus-baga', name: 'Baga Beach Junction', kind: 'bus', lat: 15.5579, lon: 73.7536, code: 'BGA', platforms: 2 },
  { id: 'bus-anjuna', name: 'Anjuna Cross', kind: 'bus', lat: 15.5794, lon: 73.7446, code: 'ANJ', platforms: 2 },
  { id: 'bus-vagator', name: 'Vagator Square', kind: 'bus', lat: 15.5978, lon: 73.7442, code: 'VGT', platforms: 2 },
  { id: 'bus-candolim', name: 'Candolim Church', kind: 'bus', lat: 15.5186, lon: 73.7689, code: 'CDL', platforms: 2 },
  { id: 'bus-miramar', name: 'Miramar Circle', kind: 'bus', lat: 15.4819, lon: 73.8091, code: 'MRM', platforms: 2 },
  { id: 'bus-donapaula', name: 'Dona Paula Circle', kind: 'bus', lat: 15.4565, lon: 73.8058, code: 'DPL', platforms: 2 },
  { id: 'bus-oldgoa', name: 'Old Goa Church', kind: 'bus', lat: 15.5021, lon: 73.9114, code: 'OG', platforms: 2 },
  { id: 'bus-porvorim', name: 'Porvorim O Coqueiro', kind: 'bus', lat: 15.5295, lon: 73.8295, code: 'PRV', platforms: 2 },
  { id: 'bus-colva', name: 'Colva Beach Stand', kind: 'bus', lat: 15.2788, lon: 73.9175, code: 'CLV', platforms: 2 },
  { id: 'bus-palolem', name: 'Palolem Beach Stand', kind: 'bus', lat: 15.0128, lon: 74.0226, code: 'PLM', platforms: 2 },
  { id: 'bus-chaudi', name: 'Chaudi (Canacona)', kind: 'bus', lat: 15.0085, lon: 74.0548, code: 'CHD', platforms: 4 },

  // Ferry Terminals
  { id: 'ferry-panaji', name: 'Panaji Ferry Terminal', kind: 'ferry', lat: 15.501756, lon: 73.825694, code: 'PJM-F' },
  { id: 'ferry-betim', name: 'Betim Ferry Terminal', kind: 'ferry', lat: 15.505711, lon: 73.825515, code: 'BTM-F' },
  { id: 'ferry-ribandar', name: 'Ribandar Ferry Wharf', kind: 'ferry', lat: 15.5042, lon: 73.8618, code: 'RBD-F' },
  { id: 'ferry-chorao', name: 'Chorao Island Wharf', kind: 'ferry', lat: 15.5096, lon: 73.8624, code: 'CHR-F' },
  { id: 'ferry-oldgoa', name: 'Old Goa Ferry Jetty', kind: 'ferry', lat: 15.505973, lon: 73.911887, code: 'OG-F' },
  { id: 'ferry-divar', name: 'Divar (Piedade) Jetty', kind: 'ferry', lat: 15.5122, lon: 73.9102, code: 'DVR-F' },
  { id: 'ferry-aldona', name: 'Aldona Ferry Wharf', kind: 'ferry', lat: 15.5955, lon: 73.8842, code: 'ALD-F' },
  { id: 'ferry-corjuem', name: 'Corjuem Ferry Wharf', kind: 'ferry', lat: 15.5961, lon: 73.8901, code: 'CRJ-F' },
  { id: 'ferry-querim', name: 'Querim Ferry Terminal', kind: 'ferry', lat: 15.7161, lon: 73.6941, code: 'QRM-F' },
  { id: 'ferry-tiracol', name: 'Tiracol Fort Jetty', kind: 'ferry', lat: 15.7202, lon: 73.6902, code: 'TRC-F' },
  { id: 'ferry-siolim', name: 'Siolim Ferry Wharf', kind: 'ferry', lat: 15.6305, lon: 73.7604, code: 'SLM-F' },
  { id: 'ferry-chopdem', name: 'Chopdem Ferry Wharf', kind: 'ferry', lat: 15.6358, lon: 73.7589, code: 'CHP-F' },
  { id: 'ferry-cortalim', name: 'Cortalim Ferry Wharf', kind: 'ferry', lat: 15.4059, lon: 73.9119, code: 'CRT-F' },
  { id: 'ferry-madkai', name: 'Madkai Ferry Wharf', kind: 'ferry', lat: 15.4119, lon: 73.9242, code: 'MDK-F' },
  { id: 'ferry-estevam', name: 'St. Estevam Wharf', kind: 'ferry', lat: 15.5171, lon: 73.9371, code: 'STE-F' },
  { id: 'ferry-tonca', name: 'Tonca Wharf', kind: 'ferry', lat: 15.5194, lon: 73.9396, code: 'TNC-F' },

  // Airports & Port
  { id: 'apt-goi', name: 'Dabolim Airport (GOI)', kind: 'airport', lat: 15.3808, lon: 73.8314, code: 'GOI' },
  { id: 'apt-gox', name: 'Manohar Intl Airport Mopa (GOX)', kind: 'airport', lat: 15.7317, lon: 73.8689, code: 'GOX' },
  { id: 'port-mormugao', name: 'Mormugao Port Terminal', kind: 'port', lat: 15.4109, lon: 73.7997, code: 'MRM' },
  { id: 'port-panaji-cop', name: 'Captain of Ports Jetty', kind: 'port', lat: 15.5015, lon: 73.8289, code: 'COP' },
];

interface BusBlueprint {
  code: string;
  name: string;
  variant: 'ktc-ev' | 'ktc-classic';
  count: number;
  cruiseKmh: number;
  frequencyMin: number;
  stops: Array<{ name: string; lat: number; lon: number; platform?: string }>;
  path: LonLat[];
}

const BUS_BLUEPRINTS: BusBlueprint[] = [
  {
    code: 'EV-1',
    name: 'Panaji – Mopa Airport (GOX)',
    variant: 'ktc-ev',
    count: 8,
    cruiseKmh: 48,
    frequencyMin: 20,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: 'B1' },
      { name: 'Atal Setu Approach', lat: 15.5058, lon: 73.8364, platform: 'N' },
      { name: 'Porvorim', lat: 15.5295, lon: 73.8295, platform: '1' },
      { name: 'Mapusa KTC', lat: 15.5914, lon: 73.8124, platform: 'A3' },
      { name: 'Colvale Bridge', lat: 15.6491, lon: 73.8362, platform: 'N' },
      { name: 'Mopa Airport (GOX)', lat: 15.7317, lon: 73.8689, platform: 'T1' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8375, 15.4966],
      [73.8368, 15.5026],
      [73.8351, 15.5150],
      [73.8295, 15.5295],
      [73.8195, 15.5602],
      [73.8124, 15.5914],
      [73.8275, 15.6225],
      [73.8362, 15.6491],
      [73.8312, 15.6895],
      [73.8482, 15.7165],
      [73.8689, 15.7317],
    ],
  },
  {
    code: 'EV-2',
    name: 'Margao – Mopa Airport (GOX)',
    variant: 'ktc-ev',
    count: 6,
    cruiseKmh: 50,
    frequencyMin: 30,
    stops: [
      { name: 'Margao KTC', lat: 15.2862, lon: 73.9631, platform: 'E2' },
      { name: 'Verna', lat: 15.3526, lon: 73.9316, platform: '1' },
      { name: 'New Zuari Bridge', lat: 15.4148, lon: 73.9061, platform: 'N' },
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: 'B2' },
      { name: 'Mapusa KTC', lat: 15.5914, lon: 73.8124, platform: 'A4' },
      { name: 'Mopa Airport (GOX)', lat: 15.7317, lon: 73.8689, platform: 'T1' },
    ],
    path: [
      [73.9631, 15.2862],
      [73.9498, 15.3185],
      [73.9316, 15.3526],
      [73.9188, 15.3886],
      [73.9061, 15.4148],
      [73.8902, 15.4422],
      [73.8602, 15.4682],
      [73.8396, 15.4959],
      [73.8368, 15.5026],
      [73.8295, 15.5295],
      [73.8124, 15.5914],
      [73.8362, 15.6491],
      [73.8689, 15.7317],
    ],
  },
  {
    code: 'KTC-101',
    name: 'Panaji – Margao Shuttle',
    variant: 'ktc-classic',
    count: 8,
    cruiseKmh: 46,
    frequencyMin: 12,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: '1' },
      { name: 'Bambolim', lat: 15.4638, lon: 73.8588, platform: 'S' },
      { name: 'Pilar Cross', lat: 15.4425, lon: 73.8950, platform: 'S' },
      { name: 'New Zuari Bridge', lat: 15.4148, lon: 73.9061, platform: 'S' },
      { name: 'Cortalim', lat: 15.3969, lon: 73.9168, platform: 'S' },
      { name: 'Verna Estate', lat: 15.3585, lon: 73.9308, platform: 'S' },
      { name: 'Margao KTC', lat: 15.2862, lon: 73.9631, platform: '3' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8492, 15.4795],
      [73.8588, 15.4638],
      [73.8805, 15.4495],
      [73.8950, 15.4425],
      [73.9020, 15.4204],
      [73.9061, 15.4148],
      [73.9081, 15.4018],
      [73.9168, 15.3969],
      [73.9244, 15.3831],
      [73.9308, 15.3585],
      [73.9452, 15.3235],
      [73.9631, 15.2862],
    ],
  },
  {
    code: 'KTC-102',
    name: 'Panaji – Mapusa Shuttle',
    variant: 'ktc-classic',
    count: 8,
    cruiseKmh: 42,
    frequencyMin: 10,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: '2' },
      { name: 'Atal Setu', lat: 15.5058, lon: 73.8364, platform: 'N' },
      { name: 'Porvorim O Coqueiro', lat: 15.5295, lon: 73.8295, platform: '1' },
      { name: 'Guirim', lat: 15.5655, lon: 73.8128, platform: '1' },
      { name: 'Mapusa KTC', lat: 15.5914, lon: 73.8124, platform: '1' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8375, 15.4966],
      [73.8368, 15.5026],
      [73.8351, 15.5150],
      [73.8295, 15.5295],
      [73.8212, 15.5468],
      [73.8128, 15.5655],
      [73.8124, 15.5914],
    ],
  },
  {
    code: 'KTC-103',
    name: 'Panaji – Vasco da Gama',
    variant: 'ktc-classic',
    count: 6,
    cruiseKmh: 44,
    frequencyMin: 18,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: '4' },
      { name: 'Bambolim', lat: 15.4638, lon: 73.8588, platform: 'S' },
      { name: 'New Zuari Bridge', lat: 15.4148, lon: 73.9061, platform: 'S' },
      { name: 'Cortalim', lat: 15.3969, lon: 73.9168, platform: 'W' },
      { name: 'Chicalim', lat: 15.3948, lon: 73.8452, platform: 'W' },
      { name: 'Vasco KTC', lat: 15.3982, lon: 73.8121, platform: '2' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8588, 15.4638],
      [73.8950, 15.4425],
      [73.9061, 15.4148],
      [73.9168, 15.3969],
      [73.8805, 15.3942],
      [73.8452, 15.3948],
      [73.8121, 15.3982],
    ],
  },
  {
    code: 'KTC-104',
    name: 'Panaji – Calangute – Baga',
    variant: 'ktc-ev',
    count: 8,
    cruiseKmh: 36,
    frequencyMin: 14,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: '5' },
      { name: 'Old Mandovi Bridge', lat: 15.5022, lon: 73.8365, platform: 'N' },
      { name: 'Betim', lat: 15.5065, lon: 73.8242, platform: 'W' },
      { name: 'Reis Magos', lat: 15.5015, lon: 73.8012, platform: 'W' },
      { name: 'Candolim', lat: 15.5186, lon: 73.7689, platform: 'N' },
      { name: 'Calangute Market', lat: 15.5456, lon: 73.7646, platform: '1' },
      { name: 'Baga Beach', lat: 15.5579, lon: 73.7536, platform: '1' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8365, 15.5022],
      [73.8342, 15.5161],
      [73.8242, 15.5065],
      [73.8012, 15.5015],
      [73.7812, 15.5072],
      [73.7689, 15.5186],
      [73.7646, 15.5456],
      [73.7536, 15.5579],
    ],
  },
  {
    code: 'KTC-105',
    name: 'Panaji – Old Goa – Ponda',
    variant: 'ktc-classic',
    count: 6,
    cruiseKmh: 42,
    frequencyMin: 16,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: '6' },
      { name: 'Ribandar', lat: 15.5028, lon: 73.8642, platform: 'E' },
      { name: 'Old Goa Church', lat: 15.5021, lon: 73.9114, platform: '1' },
      { name: 'Banastarim', lat: 15.4892, lon: 73.9522, platform: 'E' },
      { name: 'Mangueshi', lat: 15.4466, lon: 73.9702, platform: 'S' },
      { name: 'Ponda KTC', lat: 15.4021, lon: 74.0067, platform: '2' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8492, 15.5008],
      [73.8642, 15.5028],
      [73.8888, 15.5016],
      [73.9114, 15.5021],
      [73.9385, 15.4978],
      [73.9522, 15.4892],
      [73.9622, 15.4682],
      [73.9702, 15.4466],
      [73.9885, 15.4215],
      [74.0067, 15.4021],
    ],
  },
  {
    code: 'KTC-106',
    name: 'Margao – Canacona – Palolem',
    variant: 'ktc-classic',
    count: 5,
    cruiseKmh: 45,
    frequencyMin: 25,
    stops: [
      { name: 'Margao KTC', lat: 15.2862, lon: 73.9631, platform: '5' },
      { name: 'Cuncolim', lat: 15.1801, lon: 73.9979, platform: 'S' },
      { name: 'Balli', lat: 15.1636, lon: 74.0207, platform: 'S' },
      { name: 'Canacona Bypass', lat: 15.0085, lon: 74.0548, platform: 'S' },
      { name: 'Palolem Beach', lat: 15.0128, lon: 74.0226, platform: '1' },
    ],
    path: [
      [73.9631, 15.2862],
      [73.9762, 15.2352],
      [73.9979, 15.1801],
      [74.0207, 15.1636],
      [74.0342, 15.0955],
      [74.0493, 14.9893],
      [74.0548, 15.0085],
      [74.0226, 15.0128],
    ],
  },
  {
    code: 'KTC-107',
    name: 'Margao – Colva – Vasco',
    variant: 'ktc-classic',
    count: 5,
    cruiseKmh: 38,
    frequencyMin: 22,
    stops: [
      { name: 'Margao KTC', lat: 15.2862, lon: 73.9631, platform: '6' },
      { name: 'Colva Beach', lat: 15.2788, lon: 73.9175, platform: '1' },
      { name: 'Betalbatim', lat: 15.2945, lon: 73.9125, platform: 'N' },
      { name: 'Cansaulim', lat: 15.3412, lon: 73.9022, platform: 'N' },
      { name: 'Dabolim', lat: 15.3832, lon: 73.8415, platform: 'W' },
      { name: 'Vasco KTC', lat: 15.3982, lon: 73.8121, platform: '3' },
    ],
    path: [
      [73.9631, 15.2862],
      [73.9395, 15.2812],
      [73.9175, 15.2788],
      [73.9125, 15.2945],
      [73.9022, 15.3412],
      [73.8795, 15.3742],
      [73.8415, 15.3832],
      [73.8121, 15.3982],
    ],
  },
  {
    code: 'KTC-108',
    name: 'Panaji – Miramar – Dona Paula',
    variant: 'ktc-ev',
    count: 6,
    cruiseKmh: 32,
    frequencyMin: 12,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: 'EV-A' },
      { name: 'DB Marg Campal', lat: 15.4968, lon: 73.8212, platform: 'W' },
      { name: 'Miramar Beach', lat: 15.4819, lon: 73.8091, platform: '1' },
      { name: 'Caranzalem', lat: 15.4712, lon: 73.8082, platform: 'S' },
      { name: 'Dona Paula', lat: 15.4565, lon: 73.8058, platform: '1' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8318, 15.5011],
      [73.8212, 15.4968],
      [73.8142, 15.4898],
      [73.8091, 15.4819],
      [73.8082, 15.4712],
      [73.8058, 15.4565],
    ],
  },
  {
    code: 'KTC-109',
    name: 'Mapusa – Anjuna – Vagator',
    variant: 'ktc-classic',
    count: 5,
    cruiseKmh: 35,
    frequencyMin: 20,
    stops: [
      { name: 'Mapusa KTC', lat: 15.5914, lon: 73.8124, platform: 'C2' },
      { name: 'Assagao', lat: 15.5981, lon: 73.7721, platform: 'W' },
      { name: 'Anjuna Cross', lat: 15.5794, lon: 73.7446, platform: '1' },
      { name: 'Vagator Square', lat: 15.5978, lon: 73.7442, platform: '1' },
    ],
    path: [
      [73.8124, 15.5914],
      [73.7925, 15.5948],
      [73.7721, 15.5981],
      [73.7585, 15.5882],
      [73.7446, 15.5794],
      [73.7442, 15.5978],
    ],
  },
  {
    code: 'KTC-110',
    name: 'Panaji – Old Goa – Karmali',
    variant: 'ktc-ev',
    count: 5,
    cruiseKmh: 38,
    frequencyMin: 18,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: 'EV-B' },
      { name: 'Patto / Ribandar', lat: 15.5028, lon: 73.8642, platform: 'E' },
      { name: 'Old Goa Church', lat: 15.5021, lon: 73.9114, platform: '2' },
      { name: 'Karmali Station', lat: 15.4932, lon: 73.9278, platform: 'KR' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8512, 15.5005],
      [73.8642, 15.5028],
      [73.8895, 15.5018],
      [73.9114, 15.5021],
      [73.9278, 15.4932],
    ],
  },
  {
    code: 'KTC-111',
    name: 'Panaji – Dabolim Airport (GOI)',
    variant: 'ktc-ev',
    count: 4,
    cruiseKmh: 46,
    frequencyMin: 30,
    stops: [
      { name: 'Panaji KTC', lat: 15.4959, lon: 73.8396, platform: 'EV-C' },
      { name: 'New Zuari Bridge', lat: 15.4148, lon: 73.9061, platform: 'S' },
      { name: 'Cortalim', lat: 15.3969, lon: 73.9168, platform: 'W' },
      { name: 'Dabolim Airport (GOI)', lat: 15.3808, lon: 73.8314, platform: 'T1' },
    ],
    path: [
      [73.8396, 15.4959],
      [73.8588, 15.4638],
      [73.9061, 15.4148],
      [73.9168, 15.3969],
      [73.8795, 15.3921],
      [73.8314, 15.3808],
    ],
  },
  {
    code: 'KTC-112',
    name: 'Margao – Curchorem – Kulem',
    variant: 'ktc-classic',
    count: 4,
    cruiseKmh: 42,
    frequencyMin: 35,
    stops: [
      { name: 'Margao KTC', lat: 15.2862, lon: 73.9631, platform: '8' },
      { name: 'Chandor', lat: 15.2602, lon: 74.0185, platform: 'E' },
      { name: 'Curchorem', lat: 15.2617, lon: 74.1083, platform: '1' },
      { name: 'Kulem', lat: 15.3358, lon: 74.2225, platform: '1' },
    ],
    path: [
      [73.9631, 15.2862],
      [73.9895, 15.2712],
      [74.0185, 15.2602],
      [74.0725, 15.2588],
      [74.1083, 15.2617],
      [74.1625, 15.2985],
      [74.2225, 15.3358],
    ],
  },
];

interface FerryBlueprint {
  code: string;
  name: string;
  from: string;
  to: string;
  path: LonLat[];
  boats: number;
}

const FERRY_BLUEPRINTS: FerryBlueprint[] = [
  {
    code: 'PJM-BTM',
    name: 'Panaji – Betim Ferry',
    from: 'Panaji Ferry Terminal',
    to: 'Betim Ferry Terminal',
    path: [
      [73.825694, 15.501756],
      [73.82562, 15.50375],
      [73.825515, 15.505711],
    ],
    boats: 2,
  },
  {
    code: 'RBD-CHR',
    name: 'Ribandar – Chorao Ferry',
    from: 'Ribandar Wharf',
    to: 'Chorao Island',
    path: [
      [73.8618, 15.5042],
      [73.8621, 15.5069],
      [73.8624, 15.5096],
    ],
    boats: 2,
  },
  {
    code: 'OG-DVR',
    name: 'Old Goa – Divar Ferry',
    from: 'Old Goa Jetty',
    to: 'Divar (Piedade)',
    path: [
      [73.911887, 15.505973],
      [73.91105, 15.5091],
      [73.9102, 15.5122],
    ],
    boats: 2,
  },
  {
    code: 'ALD-CRJ',
    name: 'Aldona – Corjuem Ferry',
    from: 'Aldona Wharf',
    to: 'Corjuem Wharf',
    path: [
      [73.8842, 15.5955],
      [73.8872, 15.5958],
      [73.8901, 15.5961],
    ],
    boats: 2,
  },
  {
    code: 'QRM-TRC',
    name: 'Querim – Tiracol Ferry',
    from: 'Querim Terminal',
    to: 'Tiracol Fort',
    path: [
      [73.6941, 15.7161],
      [73.6921, 15.7182],
      [73.6902, 15.7202],
    ],
    boats: 2,
  },
  {
    code: 'SLM-CHP',
    name: 'Siolim – Chopdem Ferry',
    from: 'Siolim Wharf',
    to: 'Chopdem Wharf',
    path: [
      [73.7604, 15.6305],
      [73.7596, 15.6331],
      [73.7589, 15.6358],
    ],
    boats: 2,
  },
  {
    code: 'CRT-MDK',
    name: 'Cortalim – Madkai Ferry',
    from: 'Cortalim Wharf',
    to: 'Madkai Wharf',
    path: [
      [73.9119, 15.4059],
      [73.9181, 15.4089],
      [73.9242, 15.4119],
    ],
    boats: 2,
  },
  {
    code: 'STE-TNC',
    name: 'St. Estevam – Tonca Ferry',
    from: 'St. Estevam Wharf',
    to: 'Tonca Wharf',
    path: [
      [73.9371, 15.5171],
      [73.9384, 15.5182],
      [73.9396, 15.5194],
    ],
    boats: 2,
  },
];

const BUILTIN_RENTAL_HUBS: RentalHub[] = [
  { id: 'hub-panaji', name: 'Panaji KTC', lat: 15.4968, lon: 73.8384, count: 68, kind: 'scooter' },
  { id: 'hub-calangute', name: 'Calangute', lat: 15.5442, lon: 73.7615, count: 142, kind: 'scooter' },
  { id: 'hub-baga', name: 'Baga', lat: 15.5564, lon: 73.7539, count: 118, kind: 'scooter' },
  { id: 'hub-anjuna', name: 'Anjuna', lat: 15.5768, lon: 73.7438, count: 94, kind: 'scooter' },
  { id: 'hub-candolim', name: 'Candolim', lat: 15.5185, lon: 73.7675, count: 87, kind: 'scooter' },
  { id: 'hub-vagator', name: 'Vagator', lat: 15.5979, lon: 73.7435, count: 72, kind: 'bike' },
  { id: 'hub-arambol', name: 'Arambol', lat: 15.6868, lon: 73.7048, count: 64, kind: 'scooter' },
  { id: 'hub-miramar', name: 'Miramar', lat: 15.4809, lon: 73.8095, count: 38, kind: 'scooter' },
  { id: 'hub-donapaula', name: 'Dona Paula', lat: 15.4558, lon: 73.8054, count: 29, kind: 'scooter' },
  { id: 'hub-madgaon', name: 'Madgaon Jn', lat: 15.2695, lon: 73.9571, count: 56, kind: 'bike' },
  { id: 'hub-colva', name: 'Colva', lat: 15.2775, lon: 73.9178, count: 76, kind: 'scooter' },
  { id: 'hub-palolem', name: 'Palolem', lat: 15.0112, lon: 74.0229, count: 82, kind: 'scooter' },
  { id: 'hub-vasco', name: 'Vasco', lat: 15.3965, lon: 73.8135, count: 34, kind: 'bike' },
  { id: 'hub-thivim', name: 'Thivim', lat: 15.6548, lon: 73.8299, count: 44, kind: 'bike' },
  { id: 'hub-karmali', name: 'Karmali', lat: 15.4936, lon: 73.9285, count: 26, kind: 'scooter' },
  { id: 'hub-oldgoa', name: 'Old Goa', lat: 15.5029, lon: 73.9112, count: 18, kind: 'scooter' },
];

const BUILTIN_ALERTS: TransitAlert[] = [
  {
    id: 'al-atal-setu',
    title: 'Atal Setu: Two-wheelers restricted',
    mode: 'road',
    severity: 'warn',
    area: 'Panaji – Porvorim',
    summary: 'Routine lane sweeping south span 01:00–04:00. Scooters & cycles must use the Old Mandovi Bridge; KTC EV buses unaffected.',
    lat: 15.5058,
    lon: 73.8364,
    updatedAt: 'Live',
  },
  {
    id: 'al-divar-ferry',
    title: 'Old Goa – Divar ferry tide advisory',
    mode: 'ferry',
    severity: 'info',
    area: 'Old Goa / Divar Island',
    summary: 'Low-tide ramp slope expected between 14:30–16:00 IST. Allow +3 min loading time for SUVs at Piedade Jetty.',
    lat: 15.5060,
    lon: 73.9119,
    updatedAt: '12 min ago',
  },
  {
    id: 'al-kr-schedule',
    title: 'Konkan Railway: Normal non-monsoon speed',
    mode: 'train',
    severity: 'info',
    area: 'Pernem – Loliem',
    summary: 'Full 110–130 km/h line speeds active. Minor +4–8 min passing holds possible near Madgaon Junction and Verna.',
    lat: 15.2683,
    lon: 73.9562,
    updatedAt: '8 min ago',
  },
  {
    id: 'al-new-zuari',
    title: 'New Zuari Bridge: Observatory tower works',
    mode: 'road',
    severity: 'warn',
    area: 'Cortalim – Agacaim',
    summary: 'Inner median lane cones active beneath the north tower viewing gallery fit-out. Keep speed below 60 km/h near splitter.',
    lat: 15.4148,
    lon: 73.9061,
    updatedAt: '21 min ago',
  },
  {
    id: 'al-mopa-ev',
    title: 'Mopa Airport EV-1 shuttle boosted',
    mode: 'bus',
    severity: 'info',
    area: 'Panaji – Mapusa – GOX',
    summary: 'Extra Kadamba Smart EV coaches dispatched to hold 20 min headways matching evening Mumbai/Delhi arrival banks at GOX.',
    lat: 15.7317,
    lon: 73.8689,
    updatedAt: '5 min ago',
  },
];

const ICONIC_SPOTS: Array<{ name: string; sub: string; lat: number; lon: number; zoom: number }> = [
  { name: 'Atal Setu', sub: '3rd Mandovi Cable-Stayed Bridge', lat: 15.5058, lon: 73.8364, zoom: 15.6 },
  { name: 'New Zuari Bridge', sub: 'Cable-Stayed Bridge & Observatory Tower', lat: 15.4148, lon: 73.9061, zoom: 15.0 },
  { name: 'Panaji', sub: 'Capital · Fontainhas & Mandovi Waterfront', lat: 15.499, lon: 73.829, zoom: 15.3 },
  { name: 'Calangute', sub: 'Queen of Beaches · North Goa', lat: 15.5435, lon: 73.758, zoom: 14.8 },
  { name: 'Baga', sub: 'Baga Beach & Creek', lat: 15.5575, lon: 73.7515, zoom: 15.0 },
  { name: 'Old Goa', sub: 'Basilica of Bom Jesus & Se Cathedral', lat: 15.5023, lon: 73.9117, zoom: 15.6 },
  { name: 'Dudhsagar Falls', sub: 'Four-Tier Waterfall & Railway Viaduct', lat: 15.3156, lon: 74.3143, zoom: 14.8 },
  { name: 'Fort Aguada', sub: '17th-Century Sea Fort & Lighthouse', lat: 15.4924, lon: 73.7739, zoom: 15.4 },
  { name: 'Palolem', sub: 'Crescent Bay · South Goa', lat: 15.0087, lon: 74.0203, zoom: 14.8 },
  { name: 'Mormugao Port', sub: 'Deep-Water Harbour · Vasco da Gama', lat: 15.4109, lon: 73.7997, zoom: 14.4 },
  { name: 'Dona Paula', sub: 'Miramar Bay Headland & Jetty', lat: 15.4512, lon: 73.8035, zoom: 15.4 },
];

// ---------- Helpers for Building Precomputed Routes ----------

function buildPrecomputedRoute(
  def: TransitRouteDef,
  opts?: { isFlight?: boolean; isArrival?: boolean; isPatrol?: boolean; cruiseAltM?: number },
): PrecomputedRoute {
  const cumDistM = computeCumDist(def.path);
  const totalLenM = cumDistM.length > 0 ? cumDistM[cumDistM.length - 1] : 0;

  // Ensure every stop has a valid 0..1 fraction sorted along route
  const stops = def.stops.map((s) => ({
    ...s,
    fraction:
      typeof s.fraction === 'number' && Number.isFinite(s.fraction) && s.fraction >= 0 && s.fraction <= 1
        ? s.fraction
        : projectFractionOnPath(def.path, cumDistM, s.lon, s.lat),
  }));
  stops.sort((a, b) => a.fraction - b.fraction);
  if (stops.length >= 2) {
    stops[0].fraction = 0;
    stops[stops.length - 1].fraction = 1;
  }
  def.stops = stops;

  return {
    def,
    cumDistM,
    totalLenM,
    isFlight: Boolean(opts?.isFlight),
    isArrival: opts?.isArrival,
    isPatrol: Boolean(opts?.isPatrol),
    cruiseAltM: opts?.cruiseAltM ?? 0,
  };
}

function buildDelayForVehicle(seed: number, mode: TransitMode): { baseDelayMin: number; phase: number } {
  if (mode === 'emergency' || mode === 'road') {
    return { baseDelayMin: 0, phase: seededRand(seed + 7) * 6.283 };
  }
  const r = seededRand(seed * 3.17 + 19.3);
  let baseDelayMin = 0;
  if (mode === 'ferry') {
    if (r > 0.86) baseDelayMin = 3;
    else if (r > 0.72) baseDelayMin = 1 + Math.floor(seededRand(seed + 41) * 2);
  } else if (mode === 'plane') {
    if (r > 0.86) baseDelayMin = 6 + Math.floor(seededRand(seed + 13) * 9);
    else if (r > 0.68) baseDelayMin = 2 + Math.floor(seededRand(seed + 29) * 3);
  } else if (mode === 'train') {
    if (r > 0.85) baseDelayMin = 5 + Math.floor(seededRand(seed + 17) * 10);
    else if (r > 0.64) baseDelayMin = 1 + Math.floor(seededRand(seed + 37) * 4);
  } else if (mode === 'ship') {
    if (r > 0.88) baseDelayMin = 5 + Math.floor(seededRand(seed + 23) * 5);
    else if (r > 0.76) baseDelayMin = 2;
  } else {
    // bus: ~70% on time, ~22% 1..4m, ~8% 5..12m
    if (r > 0.92) baseDelayMin = 5 + Math.floor(seededRand(seed + 11) * 8);
    else if (r > 0.70) baseDelayMin = 1 + Math.floor(seededRand(seed + 5) * 4);
  }
  return { baseDelayMin, phase: seededRand(seed + 91) * Math.PI * 2 };
}

function makeInitialVehicle(
  id: string,
  code: string,
  route: PrecomputedRoute,
  direction: 1 | -1,
  variant: string,
  delayMin: number,
  sourceNote: string,
  overrideOrigin?: string,
  overrideDest?: string,
  alertText?: string,
): LiveVehicle {
  const rStops = route.def.stops;
  const origin =
    overrideOrigin ?? (rStops.length > 0 ? (direction === 1 ? rStops[0].name : rStops[rStops.length - 1].name) : route.def.name);
  const destination =
    overrideDest ?? (rStops.length > 0 ? (direction === 1 ? rStops[rStops.length - 1].name : rStops[0].name) : route.def.name);

  return {
    id,
    code,
    routeId: route.def.id,
    routeName: route.def.name,
    mode: route.def.mode,
    operator: route.def.operator,
    origin,
    destination,
    lat: route.def.path[0]?.[1] ?? 15.499,
    lon: route.def.path[0]?.[0] ?? 73.828,
    altM: route.cruiseAltM,
    headingDeg: 0,
    pitchDeg: 0,
    speedKmh: route.def.cruiseKmh,
    progress: 0,
    delayMin,
    color: route.def.color,
    variant,
    direction,
    nextStopName: destination,
    nextStopTime: '--:--',
    nextPlatform: '1',
    stops: [],
    specs: route.def.specs,
    lengthM: route.def.specs.lengthM,
    sourceNote,
    alertText,
  };
}

function refreshStopTimeline(state: VehicleSimState, legProgress: number, istNowMin: number): void {
  const v = state.vehicle;
  const rStops = state.route.def.stops;
  if (rStops.length === 0) {
    v.nextStopName = v.destination;
    v.nextStopTime = formatHHMM(istNowMin + 5);
    v.nextPlatform = '1';
    v.stops = [];
    return;
  }

  const ordered = state.lastDir === 1 ? rStops : rStops.slice().reverse();
  const totalDistKm = Math.max(0.5, state.route.totalLenM / 1000);
  const avgSpeedKmh = Math.max(10, state.route.def.cruiseKmh * 0.85);
  const tripDurationMin = (totalDistKm / avgSpeedKmh) * 60 + Math.max(0, ordered.length - 1) * 1.2;

  let nextIdx = ordered.length - 1;
  for (let i = 0; i < ordered.length; i++) {
    const effFrac = state.lastDir === 1 ? ordered[i].fraction : 1 - ordered[i].fraction;
    if (effFrac >= legProgress - 0.012) {
      nextIdx = i;
      break;
    }
  }

  const curMinInt = Math.floor(istNowMin);
  if (state.lastTimelineMin === curMinInt && state.lastNextIdx === nextIdx && v.stops.length === ordered.length) {
    return;
  }
  state.lastTimelineMin = curMinInt;
  state.lastNextIdx = nextIdx;

  const list: LiveStopTime[] = new Array(ordered.length);
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i];
    const effFrac = state.lastDir === 1 ? s.fraction : 1 - s.fraction;
    const offsetMin = (effFrac - legProgress) * tripDurationMin;
    const expectedMin = istNowMin + offsetMin;
    const scheduledMin = expectedMin - v.delayMin;
    const status: 'passed' | 'next' | 'upcoming' =
      i < nextIdx ? 'passed' : i === nextIdx ? 'next' : 'upcoming';
    list[i] = {
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      platform: s.platform ?? '1',
      scheduledTime: formatHHMM(scheduledMin),
      expectedTime: formatHHMM(expectedMin),
      delayMin: v.delayMin,
      fraction: effFrac,
      status,
    };
  }

  v.stops = list;
  const nextStop = list[nextIdx];
  v.nextStopName = nextStop.name;
  v.nextStopTime = nextStop.expectedTime;
  v.nextPlatform = nextStop.platform;
}

// Compute shuttle position with smooth dwell pause at both terminals & short station holds
function computeShuttleProgress(
  cycleU: number,
  dwellFrac: number,
): { pathFrac: number; dir: 1 | -1; speedFactor: number } {
  const half = 0.5;
  const dwell = Math.max(0.01, Math.min(0.18, dwellFrac));
  const moveSpan = half - dwell;
  if (cycleU < dwell) {
    return { pathFrac: 0, dir: 1, speedFactor: 0 };
  }
  if (cycleU < half) {
    const t = (cycleU - dwell) / moveSpan;
    const smooth = t < 0.08 ? t / 0.08 : t > 0.92 ? (1 - t) / 0.08 : 1;
    return { pathFrac: t, dir: 1, speedFactor: Math.max(0.05, smooth) };
  }
  if (cycleU < half + dwell) {
    return { pathFrac: 1, dir: -1, speedFactor: 0 };
  }
  const t = (cycleU - half - dwell) / moveSpan;
  const smooth = t < 0.08 ? t / 0.08 : t > 0.92 ? (1 - t) / 0.08 : 1;
  return { pathFrac: 1 - t, dir: -1, speedFactor: Math.max(0.05, smooth) };
}

// Build slight dwell slowdowns near intermediate stops
function applyStopDwellSlowdown(
  frac: number,
  route: PrecomputedRoute,
  baseFactor: number,
): number {
  if (baseFactor <= 0.01 || route.isFlight || route.isPatrol || route.def.mode === 'road') {
    return baseFactor;
  }
  const stops = route.def.stops;
  if (stops.length < 3 || route.totalLenM < 1500) return baseFactor;
  const stopRadius = route.def.mode === 'train' ? 0.014 : 0.018;
  let minFactor = baseFactor;
  for (let i = 1; i < stops.length - 1; i++) {
    const d = Math.abs(frac - stops[i].fraction);
    if (d < stopRadius) {
      const f = d < stopRadius * 0.28 ? 0.08 : 0.25 + 0.75 * (d / stopRadius);
      if (f < minFactor) minFactor = f;
    }
  }
  return minFactor;
}

// ---------- Main Loader ----------

export async function loadGoaTransitSim(): Promise<GoaTransitSim> {
  const [rawTransit, rawBridges, rawRoads, rawHeritage, rawMeta] = await Promise.all([
    fetchJsonSafe<GoaTransitRawFile>('/data/goa-transit.json', 4500),
    fetchJsonSafe<BridgeRaw[]>('/data/goa-bridges.json', 4000),
    fetchJsonSafe<RoadRaw[]>('/data/goa-roads-major.json', 5000),
    fetchJsonSafe<HeritageRaw[]>('/data/goa-heritage.json', 3500),
    fetchJsonSafe<MetaRaw>('/data/goa-meta.json', 3000),
  ]);

  const meta = rawMeta ?? DEFAULT_META;
  const hasRealTransit = Boolean(
    rawTransit &&
      ((rawTransit.railLines?.length ?? 0) > 0 ||
        (rawTransit.busRoutes?.length ?? 0) > 0 ||
        (rawTransit.ferryRoutes?.length ?? 0) > 0),
  );
  const transitSourceLabel = hasRealTransit
    ? 'OSM Goa network + simulated timetable'
    : 'Built-in Goa corridor fallback + simulated timetable';

  // ---- 1. Merge Stations & Terminals ----
  const stations: TransitStop[] = [];
  const addStationDedup = (s: TransitStop) => {
    if (!isValidGoaCoord(s.lon, s.lat)) return;
    const keyName = s.name.trim().toLowerCase();
    for (let i = 0; i < stations.length; i++) {
      const ex = stations[i];
      if (ex.kind === s.kind) {
        if (ex.name.trim().toLowerCase() === keyName) return;
        if (distMeters([ex.lon, ex.lat], [s.lon, s.lat]) < 140) return;
      }
    }
    stations.push(s);
  };

  if (rawTransit) {
    const pushList = (
      arr: Array<Record<string, unknown>> | undefined,
      kind: TransitStop['kind'],
      prefix: string,
    ) => {
      if (!Array.isArray(arr)) return;
      arr.forEach((it, idx) => {
        const lat = Number(it.lat);
        const lon = Number(it.lon ?? it.lng);
        const name = String(it.name ?? it.n ?? '').trim();
        if (!name || !isValidGoaCoord(lon, lat)) return;
        addStationDedup({
          id: `${prefix}-${idx}-${hashString(name) % 9999}`,
          name,
          kind,
          lat,
          lon,
          code: typeof it.code === 'string' ? it.code : undefined,
          platforms: typeof it.platforms === 'number' ? it.platforms : undefined,
        });
      });
    };
    pushList(rawTransit.stations as Array<Record<string, unknown>> | undefined, 'rail', 'tr-rail');
    pushList(rawTransit.busStops as Array<Record<string, unknown>> | undefined, 'bus', 'tr-bus');
    pushList(rawTransit.ferryTerminals as Array<Record<string, unknown>> | undefined, 'ferry', 'tr-ferry');
    pushList(rawTransit.airports as Array<Record<string, unknown>> | undefined, 'airport', 'tr-apt');
  }

  // Enrich with verified Goa heritage ferry terminals if missing
  if (Array.isArray(rawHeritage)) {
    for (const h of rawHeritage) {
      if (h.kind === 'ferry') {
        addStationDedup({
          id: `her-${hashString(h.name) % 99999}`,
          name: h.name,
          kind: 'ferry',
          lat: h.lat,
          lon: h.lon,
        });
      }
    }
  }
  // Ensure every core Goa station is present
  for (const s of FALLBACK_STATIONS) addStationDedup(s);

  const routes: PrecomputedRoute[] = [];
  const routeById = new Map<string, PrecomputedRoute>();
  const registerRoute = (r: PrecomputedRoute) => {
    routes.push(r);
    routeById.set(r.def.id, r);
  };

  const simVehicles: VehicleSimState[] = [];
  const pushVehicle = (state: VehicleSimState) => {
    simVehicles.push(state);
  };

  // ---- 2. Extract Real Rail Lines from goa-transit.json (or fallbacks) ----
  let krLine: LonLat[] = KR_MAINLINE_FALLBACK;
  let swrLine: LonLat[] = SWR_LINE_FALLBACK;
  let ddsLine: LonLat[] = DDS_SHUTTLE_FALLBACK;

  if (Array.isArray(rawTransit?.railLines) && rawTransit.railLines.length > 0) {
    const krSegs: LonLat[][] = [];
    const swrSegs: LonLat[][] = [];
    for (const rl of rawTransit.railLines) {
      const pts = normalizeLonLatArray(rl.coords ?? rl.p, meta);
      if (pts.length < 2) continue;
      const op = String(rl.operator ?? rl.n ?? '').toLowerCase();
      if (op.includes('swr') || op.includes('south western') || op.includes('vasco') || op.includes('kulem')) {
        swrSegs.push(pts);
      } else {
        krSegs.push(pts);
      }
    }
    const stitchedKr = stitchSegments(krSegs, 320);
    if (stitchedKr.length >= 6 && distMeters(stitchedKr[0], stitchedKr[stitchedKr.length - 1]) > 25000) {
      // Orient north-to-south (Pernem -> Loliem)
      krLine =
        stitchedKr[0][1] < stitchedKr[stitchedKr.length - 1][1] ? stitchedKr.reverse() : stitchedKr;
    }
    const stitchedSwr = stitchSegments(swrSegs, 320);
    if (stitchedSwr.length >= 6 && distMeters(stitchedSwr[0], stitchedSwr[stitchedSwr.length - 1]) > 18000) {
      // Orient west-to-east (Vasco -> Dudhsagar)
      swrLine =
        stitchedSwr[0][0] > stitchedSwr[stitchedSwr.length - 1][0] ? stitchedSwr.reverse() : stitchedSwr;
      const eastSlice = swrLine.filter((p) => p[0] >= 74.21);
      if (eastSlice.length >= 3) ddsLine = eastSlice;
    }
  }

  // Extract rail services override map if goa-transit.json provided clean polylines
  const rawRailServices = Array.isArray(rawTransit?.services) ? rawTransit.services : [];
  const pickRailServicePath = (matchKey: string, fallback: LonLat[]): LonLat[] => {
    for (const svc of rawRailServices) {
      const label = String(svc.code ?? svc.id ?? svc.name ?? svc.n ?? '').toLowerCase();
      if (label.includes(matchKey)) {
        const pts = normalizeLonLatArray(svc.coords ?? svc.path ?? svc.pts ?? svc.p, meta);
        if (pts.length >= 5) return pts;
      }
    }
    return fallback;
  };

  const krStops = [
    { name: 'Pernem', lat: 15.7248, lon: 73.8169, platform: '1', fraction: 0 },
    { name: 'Thivim', lat: 15.6542, lon: 73.8295, platform: '2', fraction: 0 },
    { name: 'Karmali (Old Goa)', lat: 15.4932, lon: 73.9278, platform: '1', fraction: 0 },
    { name: 'Verna', lat: 15.3526, lon: 73.9316, platform: '1', fraction: 0 },
    { name: 'Majorda Jn', lat: 15.3136, lon: 73.9194, platform: '2', fraction: 0 },
    { name: 'Madgaon Junction', lat: 15.2683, lon: 73.9562, platform: '1', fraction: 0 },
    { name: 'Balli', lat: 15.1636, lon: 74.0207, platform: '1', fraction: 0 },
    { name: 'Canacona', lat: 14.9964, lon: 74.0468, platform: '1', fraction: 0 },
    { name: 'Loliem', lat: 14.9163, lon: 74.1047, platform: '1', fraction: 1 },
  ];

  const swrStops = [
    { name: 'Vasco da Gama', lat: 15.3958, lon: 73.8141, platform: '1', fraction: 0 },
    { name: 'Dabolim', lat: 15.3886, lon: 73.8355, platform: '1', fraction: 0 },
    { name: 'Cansaulim', lat: 15.3492, lon: 73.9022, platform: '1', fraction: 0 },
    { name: 'Majorda Jn', lat: 15.3136, lon: 73.9194, platform: '3', fraction: 0 },
    { name: 'Madgaon Junction', lat: 15.2683, lon: 73.9562, platform: '4', fraction: 0 },
    { name: 'Chandor Goa', lat: 15.2602, lon: 74.0185, platform: '1', fraction: 0 },
    { name: 'Sanvordem Curchorem', lat: 15.2624, lon: 74.1055, platform: '1', fraction: 0 },
    { name: 'Kalay', lat: 15.2951, lon: 74.1561, platform: '1', fraction: 0 },
    { name: 'Kulem', lat: 15.3358, lon: 74.2225, platform: '2', fraction: 0 },
    { name: 'Dudhsagar Falls', lat: 15.3156, lon: 74.3143, platform: '1', fraction: 0 },
    { name: 'Sonaulim', lat: 15.3262, lon: 74.3268, platform: '1', fraction: 1 },
  ];

  const ddsStops = [
    { name: 'Kulem', lat: 15.3358, lon: 74.2225, platform: '3', fraction: 0 },
    { name: 'Dudhsagar Falls', lat: 15.3156, lon: 74.3143, platform: '1', fraction: 0.72 },
    { name: 'Sonaulim', lat: 15.3262, lon: 74.3268, platform: '1', fraction: 1 },
  ];

  const rVande = buildPrecomputedRoute({
    id: 'rail-vb',
    code: 'VB-22229',
    name: 'Vande Bharat Express',
    mode: 'train',
    operator: 'Konkan Railway / CR',
    color: TRANSIT_MODE_COLORS.train,
    path: pickRailServicePath('vande', krLine),
    stops: krStops.filter((s) => ['Pernem', 'Thivim', 'Karmali (Old Goa)', 'Madgaon Junction'].includes(s.name)).map((s) => ({ ...s, fraction: NaN })),
    cruiseKmh: 120,
    frequencyMin: 120,
    isShuttle: true,
    vehicleVariant: 'vande-bharat',
    specs: SPECS_VANDE_BHARAT,
  });
  registerRoute(rVande);

  const rKrExp = buildPrecomputedRoute({
    id: 'rail-kr-exp',
    code: 'KR-10103',
    name: 'Konkan Mainline Express',
    mode: 'train',
    operator: 'Konkan Railway',
    color: TRANSIT_MODE_COLORS.train,
    path: pickRailServicePath('mandovi', krLine),
    stops: krStops.map((s) => ({ ...s, fraction: NaN })),
    cruiseKmh: 98,
    frequencyMin: 60,
    isShuttle: true,
    vehicleVariant: 'konkan-express',
    specs: SPECS_KONKAN_LHB,
  });
  registerRoute(rKrExp);

  const rSwrExp = buildPrecomputedRoute({
    id: 'rail-swr',
    code: 'GOA-12779',
    name: 'Vasco – Madgaon – Kulem – Ghat Line',
    mode: 'train',
    operator: 'South Western Railway',
    color: TRANSIT_MODE_COLORS.train,
    path: pickRailServicePath('goa express', swrLine),
    stops: swrStops.map((s) => ({ ...s, fraction: NaN })),
    cruiseKmh: 76,
    frequencyMin: 90,
    isShuttle: true,
    vehicleVariant: 'konkan-express',
    specs: SPECS_KONKAN_LHB,
  });
  registerRoute(rSwrExp);

  const rSwrPass = buildPrecomputedRoute({
    id: 'rail-swr-pass',
    code: 'SWR-07380',
    name: 'Vasco – Kulem Passenger',
    mode: 'train',
    operator: 'South Western Railway',
    color: TRANSIT_MODE_COLORS.train,
    path: pickRailServicePath('kulem', swrLine.slice(0, Math.max(4, Math.floor(swrLine.length * 0.85)))),
    stops: swrStops.slice(0, 9).map((s) => ({ ...s, fraction: NaN })),
    cruiseKmh: 60,
    frequencyMin: 120,
    isShuttle: true,
    vehicleVariant: 'swr-passenger',
    specs: SPECS_SWR_PASSENGER,
  });
  registerRoute(rSwrPass);

  const rDds = buildPrecomputedRoute({
    id: 'rail-dds',
    code: 'DDS-01',
    name: 'Dudhsagar Rail Shuttle',
    mode: 'train',
    operator: 'South Western Railway',
    color: TRANSIT_MODE_COLORS.train,
    path: pickRailServicePath('dudhsagar', ddsLine),
    stops: ddsStops,
    cruiseKmh: 45,
    frequencyMin: 45,
    isShuttle: true,
    vehicleVariant: 'swr-passenger',
    specs: SPECS_SWR_PASSENGER,
  });
  registerRoute(rDds);

  // 14 active KR & SWR trains
  const trainRoster: Array<{
    code: string;
    route: PrecomputedRoute;
    phase: number;
    dir: 1 | -1;
    variant: string;
    origin: string;
    dest: string;
    specs: VehicleSpecs;
    alert?: string;
  }> = [
    { code: 'VB-22229', route: rVande, phase: 0.24, dir: 1, variant: 'vande-bharat', origin: 'Mumbai CSMT', dest: 'Madgaon Jn', specs: SPECS_VANDE_BHARAT },
    { code: 'VB-22230', route: rVande, phase: 0.72, dir: -1, variant: 'vande-bharat', origin: 'Madgaon Jn', dest: 'Mumbai CSMT', specs: SPECS_VANDE_BHARAT },
    { code: 'KR-10103', route: rKrExp, phase: 0.14, dir: 1, variant: 'konkan-express', origin: 'Mumbai CSMT (Mandovi Exp)', dest: 'Madgaon Jn', specs: SPECS_KONKAN_LHB },
    { code: 'KR-10104', route: rKrExp, phase: 0.62, dir: -1, variant: 'konkan-express', origin: 'Madgaon Jn (Mandovi Exp)', dest: 'Mumbai CSMT', specs: SPECS_KONKAN_LHB },
    { code: 'KR-10111', route: rKrExp, phase: 0.34, dir: 1, variant: 'konkan-express', origin: 'Mumbai CSMT (Konkan Kanya)', dest: 'Madgaon Jn', specs: SPECS_KONKAN_LHB },
    { code: 'KR-10112', route: rKrExp, phase: 0.85, dir: -1, variant: 'konkan-express', origin: 'Madgaon Jn (Konkan Kanya)', dest: 'Mumbai CSMT', specs: SPECS_KONKAN_LHB },
    { code: 'JS-12051', route: rKrExp, phase: 0.06, dir: 1, variant: 'konkan-express', origin: 'Dadar (Jan Shatabdi)', dest: 'Madgaon Jn', specs: SPECS_KONKAN_LHB },
    { code: 'JS-12052', route: rKrExp, phase: 0.56, dir: -1, variant: 'konkan-express', origin: 'Madgaon Jn (Jan Shatabdi)', dest: 'Dadar', specs: SPECS_KONKAN_LHB },
    { code: 'KR-10115', route: rKrExp, phase: 0.44, dir: 1, variant: 'swr-passenger', origin: 'Sawantwadi Road', dest: 'Canacona', specs: SPECS_SWR_PASSENGER },
    { code: 'GOA-12779', route: rSwrExp, phase: 0.19, dir: 1, variant: 'konkan-express', origin: 'Vasco da Gama', dest: 'Hazrat Nizamuddin', specs: SPECS_KONKAN_LHB },
    { code: 'GOA-12780', route: rSwrExp, phase: 0.69, dir: -1, variant: 'konkan-express', origin: 'Hazrat Nizamuddin', dest: 'Vasco da Gama', specs: SPECS_KONKAN_LHB },
    { code: 'SWR-07380', route: rSwrPass, phase: 0.12, dir: 1, variant: 'swr-passenger', origin: 'Vasco da Gama', dest: 'Kulem', specs: SPECS_SWR_PASSENGER },
    { code: 'SWR-07379', route: rSwrPass, phase: 0.64, dir: -1, variant: 'swr-passenger', origin: 'Kulem', dest: 'Vasco da Gama', specs: SPECS_SWR_PASSENGER },
    { code: 'DDS-01', route: rDds, phase: 0.28, dir: 1, variant: 'swr-passenger', origin: 'Kulem', dest: 'Dudhsagar Falls', specs: SPECS_SWR_PASSENGER, alert: 'Scenic ghat section — speed limited to 40 km/h across arch viaduct.' },
  ];

  trainRoster.forEach((t, i) => {
    const d = buildDelayForVehicle(100 + i * 7, 'train');
    const v = makeInitialVehicle(
      `train-${t.code.toLowerCase()}`,
      t.code,
      t.route,
      t.dir,
      t.variant,
      d.baseDelayMin,
      `Konkan Railway / SWR live simulation (${transitSourceLabel})`,
      t.origin,
      t.dest,
      t.alert,
    );
    v.specs = t.specs;
    v.lengthM = t.specs.lengthM;
    pushVehicle({
      vehicle: v,
      route: t.route,
      basePhase: t.phase,
      speedScale: 0.94 + seededRand(i + 20) * 0.14,
      dwellFrac: 0.03,
      baseDelayMin: d.baseDelayMin,
      delayPhase: d.phase,
      altitudeBaseM: 0,
      isPatrol: false,
      isFlight: false,
      isArrival: false,
      lastTimelineMin: -1,
      lastNextIdx: -1,
      lastDir: t.dir,
    });
  });

  // ---- 3. KTC & Kadamba EV Smart Buses (~84 active) ----
  const rawBusRoutes = Array.isArray(rawTransit?.busRoutes) ? rawTransit.busRoutes : [];
  const busRoutes: PrecomputedRoute[] = [];
  const usedBusCodes = new Set<string>();

  for (const bp of BUS_BLUEPRINTS) {
    // Prefer real road-snapped polyline from /data/goa-transit.json if code/name matches
    let chosenPath = bp.path;
    let chosenStops = bp.stops.map((s) => ({ ...s, fraction: NaN }));

    const matched = rawBusRoutes.find((rb) => {
      const code = String(rb.code ?? rb.id ?? rb.name ?? rb.n ?? '').toUpperCase();
      return code.includes(bp.code.toUpperCase());
    });
    if (matched) {
      const pts = normalizeLonLatArray(matched.coords ?? matched.path ?? matched.pts ?? matched.p, meta);
      if (pts.length >= 4) {
        chosenPath = pts;
        usedBusCodes.add(String(matched.code ?? matched.id ?? bp.code));
      }
      if (Array.isArray(matched.stops) && matched.stops.length >= 2) {
        const parsedStops = matched.stops
          .map((rs: Record<string, unknown>) => ({
            name: String(rs.name ?? rs.n ?? '').trim(),
            lat: Number(rs.lat),
            lon: Number(rs.lon ?? rs.lng),
            platform: typeof rs.platform === 'string' ? rs.platform : undefined,
            fraction: typeof rs.fraction === 'number' ? rs.fraction : NaN,
          }))
          .filter((s) => s.name && isValidGoaCoord(s.lon, s.lat));
        if (parsedStops.length >= 2) chosenStops = parsedStops;
      }
    }

    const r = buildPrecomputedRoute({
      id: `bus-${bp.code.toLowerCase()}`,
      code: bp.code,
      name: bp.name,
      mode: 'bus',
      operator: bp.variant === 'ktc-ev' ? 'Kadamba EV Smart' : 'Kadamba Transport Corp (KTC)',
      color: TRANSIT_MODE_COLORS.bus,
      path: chosenPath,
      stops: chosenStops,
      cruiseKmh: bp.cruiseKmh,
      frequencyMin: bp.frequencyMin,
      isShuttle: true,
      vehicleVariant: bp.variant,
      specs: bp.variant === 'ktc-ev' ? SPECS_KTC_EV : SPECS_KTC_CLASSIC,
    });
    registerRoute(r);
    busRoutes.push(r);

    for (let j = 0; j < bp.count; j++) {
      const phase = ((j / bp.count) + seededRand(hashString(bp.code) + j * 13) * 0.04) % 1;
      const dir: 1 | -1 = phase < 0.5 ? 1 : -1;
      const numSuffix = j + 1;
      const d = buildDelayForVehicle(hashString(bp.code) + j * 31, 'bus');
      const v = makeInitialVehicle(
        `bus-${bp.code.toLowerCase()}-${numSuffix}`,
        bp.code,
        r,
        dir,
        bp.variant,
        d.baseDelayMin,
        `KTC Goa corridor (${transitSourceLabel})`,
      );
      pushVehicle({
        vehicle: v,
        route: r,
        basePhase: phase,
        speedScale: 0.88 + seededRand(hashString(bp.code) + j * 5) * 0.24,
        dwellFrac: 0.025,
        baseDelayMin: d.baseDelayMin,
        delayPhase: d.phase,
        altitudeBaseM: 0,
        isPatrol: false,
        isFlight: false,
        isArrival: false,
        lastTimelineMin: -1,
        lastNextIdx: -1,
        lastDir: dir,
      });
    }
  }

  // Add any extra bus routes from /data/goa-transit.json (e.g., KTC-113 Mapusa-Bicholim-Valpoi)
  for (let i = 0; i < rawBusRoutes.length && busRoutes.length < 16; i++) {
    const rb = rawBusRoutes[i];
    const code = String(rb.code ?? rb.id ?? `KTC-${120 + i}`).trim();
    if (usedBusCodes.has(code)) continue;
    const exists = busRoutes.some((br) => br.def.code.toUpperCase() === code.toUpperCase());
    if (exists) continue;
    const pts = normalizeLonLatArray(rb.coords ?? rb.path ?? rb.pts ?? rb.p, meta);
    if (pts.length < 4) continue;
    const name = String(rb.name ?? rb.n ?? code);
    const isEv = code.toUpperCase().includes('EV') || name.toLowerCase().includes('ev');
    const r = buildPrecomputedRoute({
      id: `bus-ext-${i}`,
      code: code.slice(0, 10),
      name,
      mode: 'bus',
      operator: isEv ? 'Kadamba EV Smart' : 'Kadamba Transport Corp (KTC)',
      color: TRANSIT_MODE_COLORS.bus,
      path: pts,
      stops: [
        { name: name.split(/[–-]/)[0]?.trim() || 'Origin', lat: pts[0][1], lon: pts[0][0], fraction: 0 },
        {
          name: name.split(/[–-]/).slice(-1)[0]?.trim() || 'Terminus',
          lat: pts[pts.length - 1][1],
          lon: pts[pts.length - 1][0],
          fraction: 1,
        },
      ],
      cruiseKmh: 40,
      frequencyMin: 25,
      isShuttle: true,
      vehicleVariant: isEv ? 'ktc-ev' : 'ktc-classic',
      specs: isEv ? SPECS_KTC_EV : SPECS_KTC_CLASSIC,
    });
    registerRoute(r);
    busRoutes.push(r);

    for (let j = 0; j < 2; j++) {
      const phase = j * 0.5 + 0.1;
      const d = buildDelayForVehicle(800 + i * 17 + j * 9, 'bus');
      const v = makeInitialVehicle(
        `bus-ext-${i}-${j}`,
        r.def.code,
        r,
        j === 0 ? 1 : -1,
        r.def.vehicleVariant,
        d.baseDelayMin,
        `KTC Goa corridor (${transitSourceLabel})`,
      );
      pushVehicle({
        vehicle: v,
        route: r,
        basePhase: phase,
        speedScale: 0.92 + j * 0.1,
        dwellFrac: 0.03,
        baseDelayMin: d.baseDelayMin,
        delayPhase: d.phase,
        altitudeBaseM: 0,
        isPatrol: false,
        isFlight: false,
        isArrival: false,
        lastTimelineMin: -1,
        lastNextIdx: -1,
        lastDir: j === 0 ? 1 : -1,
      });
    }
  }

  // ---- 4. Goa River Navigation Dept Ferries (16 active) ----
  const rawFerries = Array.isArray(rawTransit?.ferryRoutes) ? rawTransit.ferryRoutes : [];
  const ferryList: FerryBlueprint[] = [];
  for (const fb of FERRY_BLUEPRINTS) {
    let path = fb.path;
    const matched = rawFerries.find((rf) => {
      const s = String(rf.code ?? rf.id ?? rf.name ?? rf.n ?? '').toLowerCase();
      return (
        s.includes(fb.code.toLowerCase()) ||
        (s.includes(fb.from.split(' ')[0].toLowerCase()) && s.includes(fb.to.split(' ')[0].toLowerCase()))
      );
    });
    if (matched) {
      const pts = normalizeLonLatArray(matched.coords ?? matched.path ?? matched.pts ?? matched.p, meta);
      if (pts.length >= 2) path = pts;
    }
    ferryList.push({ ...fb, path });
  }

  ferryList.forEach((fb, idx) => {
    const r = buildPrecomputedRoute({
      id: `ferry-${fb.code.toLowerCase()}`,
      code: fb.code,
      name: fb.name,
      mode: 'ferry',
      operator: 'Goa River Navigation Dept',
      color: TRANSIT_MODE_COLORS.ferry,
      path: fb.path,
      stops: [
        { name: fb.from, lat: fb.path[0][1], lon: fb.path[0][0], platform: 'Ramp', fraction: 0 },
        {
          name: fb.to,
          lat: fb.path[fb.path.length - 1][1],
          lon: fb.path[fb.path.length - 1][0],
          platform: 'Ramp',
          fraction: 1,
        },
      ],
      cruiseKmh: 13,
      frequencyMin: 15,
      isShuttle: true,
      vehicleVariant: 'rnd-roro',
      specs: SPECS_FERRY,
    });
    registerRoute(r);

    for (let j = 0; j < fb.boats; j++) {
      const phase = (j / fb.boats + 0.22 + idx * 0.09) % 1;
      const d = buildDelayForVehicle(2000 + idx * 19 + j * 7, 'ferry');
      const v = makeInitialVehicle(
        `ferry-${fb.code.toLowerCase()}-${j + 1}`,
        fb.code,
        r,
        j === 0 ? 1 : -1,
        'rnd-roro',
        d.baseDelayMin,
        `Goa RND river crossing (${transitSourceLabel})`,
        j === 0 ? fb.from : fb.to,
        j === 0 ? fb.to : fb.from,
      );
      pushVehicle({
        vehicle: v,
        route: r,
        basePhase: phase,
        speedScale: 0.96 + j * 0.06,
        dwellFrac: 0.14, // realistic jetty loading/unloading pause
        baseDelayMin: d.baseDelayMin,
        delayPhase: d.phase,
        altitudeBaseM: 0,
        isPatrol: false,
        isFlight: false,
        isArrival: false,
        lastTimelineMin: -1,
        lastNextIdx: -1,
        lastDir: j === 0 ? 1 : -1,
      });
    }
  });

  // ---- 5. Mandovi Casino/Cruise Ships & Mormugao Port Vessels (10 active) ----
  const shipDefs: Array<{
    code: string;
    name: string;
    operator: string;
    variant: 'casino' | 'cargo';
    path: LonLat[];
    cruiseKmh: number;
    specs: VehicleSpecs;
    isLoop: boolean;
    phase: number;
    origin: string;
    dest: string;
  }> = [
    {
      code: 'BIG-DADDY',
      name: 'Big Daddy Casino (Mandovi)',
      operator: 'Big Daddy Goa',
      variant: 'casino',
      path: [
        [73.8292, 15.5028],
        [73.8301, 15.5030],
        [73.8303, 15.5026],
        [73.8293, 15.5025],
        [73.8292, 15.5028],
      ],
      cruiseKmh: 2,
      specs: SPECS_CASINO_SHIP,
      isLoop: true,
      phase: 0.1,
      origin: 'Captain of Ports Jetty',
      dest: 'Mandovi Mooring #1',
    },
    {
      code: 'DELTIN-R',
      name: 'Deltin Royale (Mandovi)',
      operator: 'Deltin Corp',
      variant: 'casino',
      path: [
        [73.8322, 15.5031],
        [73.8331, 15.5032],
        [73.8332, 15.5028],
        [73.8323, 15.5028],
        [73.8322, 15.5031],
      ],
      cruiseKmh: 2,
      specs: SPECS_CASINO_SHIP,
      isLoop: true,
      phase: 0.45,
      origin: 'Noah’s Ark Jetty',
      dest: 'Mandovi Mooring #2',
    },
    {
      code: 'MAJESTIC',
      name: 'Majestic Pride Casino',
      operator: 'Majestic Pride Group',
      variant: 'casino',
      path: [
        [73.8269, 15.5034],
        [73.8277, 15.5036],
        [73.8279, 15.5032],
        [73.8270, 15.5031],
        [73.8269, 15.5034],
      ],
      cruiseKmh: 2,
      specs: SPECS_CASINO_SHIP,
      isLoop: true,
      phase: 0.7,
      origin: 'Captain of Ports Jetty',
      dest: 'Mandovi Mooring #3',
    },
    {
      code: 'DELTIN-J',
      name: 'Deltin Jaqk',
      operator: 'Deltin Corp',
      variant: 'casino',
      path: [
        [73.8342, 15.5034],
        [73.8349, 15.5036],
        [73.8351, 15.5031],
        [73.8343, 15.5030],
        [73.8342, 15.5034],
      ],
      cruiseKmh: 2,
      specs: SPECS_CASINO_SHIP,
      isLoop: true,
      phase: 0.28,
      origin: 'Fisheries Wharf',
      dest: 'Mandovi Mooring #4',
    },
    {
      code: 'SUNSET-1',
      name: 'Santa Monica Sunset Cruise',
      operator: 'GTDC Cruises',
      variant: 'casino',
      path: [
        [73.8364, 15.5004],
        [73.8240, 15.5026],
        [73.8090, 15.4958],
        [73.7945, 15.4892],
        [73.7885, 15.4912],
        [73.8095, 15.4988],
        [73.8255, 15.5034],
        [73.8364, 15.5004],
      ],
      cruiseKmh: 15,
      specs: { ...SPECS_CASINO_SHIP, lengthM: 38, seats: 280 },
      isLoop: true,
      phase: 0.15,
      origin: 'Santa Monica Boat Jetty',
      dest: 'Miramar & Aguada Bay Loop',
    },
    {
      code: 'SUNSET-2',
      name: 'Mandovi Heritage River Cruise',
      operator: 'Paradise Cruises',
      variant: 'casino',
      path: [
        [73.8289, 15.5022],
        [73.8455, 15.5042],
        [73.8725, 15.5065],
        [73.9025, 15.5072],
        [73.8985, 15.5055],
        [73.8685, 15.5045],
        [73.8385, 15.5018],
        [73.8289, 15.5022],
      ],
      cruiseKmh: 16,
      specs: { ...SPECS_CASINO_SHIP, lengthM: 36, seats: 240 },
      isLoop: true,
      phase: 0.58,
      origin: 'Captain of Ports Jetty',
      dest: 'Old Goa Riverfront Loop',
    },
    {
      code: 'MV-KONKAN',
      name: 'MV Konkan Trader',
      operator: 'Mormugao Port Shipping',
      variant: 'cargo',
      path: [
        [73.7997, 15.4112],
        [73.7815, 15.4192],
        [73.7482, 15.4325],
        [73.6995, 15.4488],
        [73.6482, 15.4622],
      ],
      cruiseKmh: 24,
      specs: SPECS_CARGO_SHIP,
      isLoop: false,
      phase: 0.32,
      origin: 'Mormugao Berth 8',
      dest: 'Arabian Sea / JNPT Mumbai',
    },
    {
      code: 'MV-ZUARI',
      name: 'MV Zuari Star',
      operator: 'Goa Bulk Carriers',
      variant: 'cargo',
      path: [
        [73.6582, 15.3822],
        [73.7115, 15.3945],
        [73.7582, 15.4052],
        [73.7955, 15.4125],
        [73.8065, 15.4148],
      ],
      cruiseKmh: 20,
      specs: SPECS_CARGO_SHIP,
      isLoop: false,
      phase: 0.62,
      origin: 'New Mangalore',
      dest: 'Mormugao Harbour',
    },
    {
      code: 'SAGAR-1',
      name: 'Sagar Coastal Feeder',
      operator: 'West Coast Shipping',
      variant: 'cargo',
      path: [
        [73.6885, 15.6352],
        [73.7025, 15.5522],
        [73.7125, 15.4725],
        [73.7295, 15.3982],
        [73.7592, 15.3125],
        [73.7945, 15.2225],
      ],
      cruiseKmh: 26,
      specs: { ...SPECS_CARGO_SHIP, lengthM: 120 },
      isLoop: false,
      phase: 0.21,
      origin: 'Ratnagiri',
      dest: 'Karwar / Kochi',
    },
    {
      code: 'CORAL-Q',
      name: 'MV Coral Queen Cruise',
      operator: 'Cordelia Cruises',
      variant: 'cargo',
      path: [
        [73.6625, 15.4695],
        [73.7155, 15.4512],
        [73.7585, 15.4322],
        [73.7925, 15.4185],
        [73.8022, 15.4142],
      ],
      cruiseKmh: 22,
      specs: { ...SPECS_CARGO_SHIP, lengthM: 195, seats: 1600, model: 'Coastal Passenger Liner' },
      isLoop: false,
      phase: 0.78,
      origin: 'Mumbai Cruise Terminal',
      dest: 'Mormugao Cruise Berth',
    },
  ];

  shipDefs.forEach((sd, i) => {
    const r = buildPrecomputedRoute({
      id: `ship-${sd.code.toLowerCase()}`,
      code: sd.code,
      name: sd.name,
      mode: 'ship',
      operator: sd.operator,
      color: TRANSIT_MODE_COLORS.ship,
      path: sd.path,
      stops: [
        { name: sd.origin, lat: sd.path[0][1], lon: sd.path[0][0], platform: 'Pier', fraction: 0 },
        {
          name: sd.dest,
          lat: sd.path[sd.path.length - 1][1],
          lon: sd.path[sd.path.length - 1][0],
          platform: 'Berth',
          fraction: 1,
        },
      ],
      cruiseKmh: sd.cruiseKmh,
      frequencyMin: 60,
      isLoop: sd.isLoop,
      isShuttle: !sd.isLoop,
      vehicleVariant: sd.variant,
      specs: sd.specs,
    });
    registerRoute(r);
    const d = buildDelayForVehicle(3000 + i * 23, 'ship');
    const v = makeInitialVehicle(
      `ship-${sd.code.toLowerCase()}`,
      sd.code,
      r,
      1,
      sd.variant,
      d.baseDelayMin,
      'AIS simulated Goa marine lane (Mandovi / Mormugao)',
      sd.origin,
      sd.dest,
    );
    pushVehicle({
      vehicle: v,
      route: r,
      basePhase: sd.phase,
      speedScale: 1,
      dwellFrac: sd.isLoop ? 0 : 0.06,
      baseDelayMin: d.baseDelayMin,
      delayPhase: d.phase,
      altitudeBaseM: 0,
      isPatrol: false,
      isFlight: false,
      isArrival: false,
      lastTimelineMin: -1,
      lastNextIdx: -1,
      lastDir: 1,
    });
  });

  // ---- 6. Flights into/out of GOI (Dabolim) & GOX (Mopa) (14 active) ----
  const rawFlights = Array.isArray(rawTransit?.flightRoutes) ? rawTransit.flightRoutes : [];
  const flightDefs: Array<{
    code: string;
    operator: string;
    origin: string;
    dest: string;
    isArrival: boolean;
    airport: 'GOI' | 'GOX';
    path: LonLat[];
    phase: number;
    cruiseAltM: number;
  }> = [
    // GOI Dabolim (RWY 08/26, 15.3808, 73.8314)
    {
      code: '6E-512',
      operator: 'IndiGo',
      origin: 'Mumbai (BOM)',
      dest: 'Dabolim (GOI)',
      isArrival: true,
      airport: 'GOI',
      path: [[73.58, 15.56], [73.68, 15.44], [73.75, 15.376], [73.812, 15.379], [73.8314, 15.3808]],
      phase: 0.34,
      cruiseAltM: 2800,
    },
    {
      code: 'AI-884',
      operator: 'Air India',
      origin: 'Delhi (DEL)',
      dest: 'Dabolim (GOI)',
      isArrival: true,
      airport: 'GOI',
      path: [[74.16, 15.72], [74.02, 15.50], [73.92, 15.405], [73.854, 15.385], [73.8314, 15.3808]],
      phase: 0.62,
      cruiseAltM: 3200,
    },
    {
      code: 'UK-842',
      operator: 'Vistara / Air India',
      origin: 'Bengaluru (BLR)',
      dest: 'Dabolim (GOI)',
      isArrival: true,
      airport: 'GOI',
      path: [[74.26, 15.16], [74.08, 15.27], [73.95, 15.355], [73.856, 15.383], [73.8314, 15.3808]],
      phase: 0.16,
      cruiseAltM: 2900,
    },
    {
      code: 'IX-274',
      operator: 'Air India Express',
      origin: 'Dubai (DXB)',
      dest: 'Dabolim (GOI)',
      isArrival: true,
      airport: 'GOI',
      path: [[73.44, 15.38], [73.59, 15.376], [73.71, 15.376], [73.802, 15.379], [73.8314, 15.3808]],
      phase: 0.51,
      cruiseAltM: 3100,
    },
    {
      code: 'QP-1109',
      operator: 'Akasa Air',
      origin: 'Hyderabad (HYD)',
      dest: 'Dabolim (GOI)',
      isArrival: true,
      airport: 'GOI',
      path: [[74.28, 15.44], [74.10, 15.41], [73.96, 15.394], [73.855, 15.384], [73.8314, 15.3808]],
      phase: 0.81,
      cruiseAltM: 2700,
    },
    {
      code: '6E-6421',
      operator: 'IndiGo',
      origin: 'Dabolim (GOI)',
      dest: 'Chennai (MAA)',
      isArrival: false,
      airport: 'GOI',
      path: [[73.8314, 15.3808], [73.875, 15.385], [73.975, 15.372], [74.12, 15.31], [74.28, 15.22]],
      phase: 0.29,
      cruiseAltM: 3000,
    },
    {
      code: 'SG-491',
      operator: 'SpiceJet',
      origin: 'Dabolim (GOI)',
      dest: 'Mumbai (BOM)',
      isArrival: false,
      airport: 'GOI',
      path: [[73.8314, 15.3808], [73.782, 15.382], [73.715, 15.44], [73.685, 15.56], [73.66, 15.72]],
      phase: 0.67,
      cruiseAltM: 2850,
    },

    // GOX Manohar Intl Airport Mopa (RWY 10/28, 15.7317, 73.8689)
    {
      code: '6E-2041',
      operator: 'IndiGo',
      origin: 'Mumbai (BOM)',
      dest: 'Mopa (GOX)',
      isArrival: true,
      airport: 'GOX',
      path: [[73.54, 15.79], [73.65, 15.76], [73.77, 15.744], [73.842, 15.734], [73.8689, 15.7317]],
      phase: 0.22,
      cruiseAltM: 2800,
    },
    {
      code: 'AI-526',
      operator: 'Air India',
      origin: 'Delhi (DEL)',
      dest: 'Mopa (GOX)',
      isArrival: true,
      airport: 'GOX',
      path: [[74.16, 15.80], [74.03, 15.755], [73.94, 15.730], [73.892, 15.729], [73.8689, 15.7317]],
      phase: 0.56,
      cruiseAltM: 3200,
    },
    {
      code: 'QP-1542',
      operator: 'Akasa Air',
      origin: 'Bengaluru (BLR)',
      dest: 'Mopa (GOX)',
      isArrival: true,
      airport: 'GOX',
      path: [[74.18, 15.46], [74.06, 15.58], [73.96, 15.69], [73.895, 15.728], [73.8689, 15.7317]],
      phase: 0.74,
      cruiseAltM: 2950,
    },
    {
      code: 'IX-782',
      operator: 'Air India Express',
      origin: 'Sharjah (SHJ)',
      dest: 'Mopa (GOX)',
      isArrival: true,
      airport: 'GOX',
      path: [[73.42, 15.66], [73.59, 15.70], [73.73, 15.732], [73.835, 15.735], [73.8689, 15.7317]],
      phase: 0.42,
      cruiseAltM: 3150,
    },
    {
      code: '6E-318',
      operator: 'IndiGo',
      origin: 'Mopa (GOX)',
      dest: 'Pune (PNQ)',
      isArrival: false,
      airport: 'GOX',
      path: [[73.8689, 15.7317], [73.918, 15.725], [73.98, 15.76], [74.04, 15.80], [74.08, 15.83]],
      phase: 0.14,
      cruiseAltM: 2700,
    },
    {
      code: 'SG-102',
      operator: 'SpiceJet',
      origin: 'Mopa (GOX)',
      dest: 'Kolkata (CCU)',
      isArrival: false,
      airport: 'GOX',
      path: [[73.8689, 15.7317], [73.93, 15.72], [74.05, 15.68], [74.18, 15.63], [74.30, 15.58]],
      phase: 0.48,
      cruiseAltM: 3200,
    },
    {
      code: '6E-910',
      operator: 'IndiGo',
      origin: 'Mopa (GOX)',
      dest: 'Ahmedabad (AMD)',
      isArrival: false,
      airport: 'GOX',
      path: [[73.8689, 15.7317], [73.81, 15.742], [73.73, 15.76], [73.68, 15.80], [73.64, 15.84]],
      phase: 0.88,
      cruiseAltM: 3000,
    },
  ];

  flightDefs.forEach((fd, i) => {
    let path = fd.path;
    const matched = rawFlights.find((rf) => String(rf.code ?? rf.id ?? '').toUpperCase() === fd.code);
    if (matched) {
      const pts = normalizeLonLatArray(matched.coords ?? matched.path ?? matched.pts, meta, true);
      if (pts.length >= 3) path = pts;
    }
    const r = buildPrecomputedRoute(
      {
        id: `flight-${fd.code.toLowerCase()}`,
        code: fd.code,
        name: `${fd.origin} → ${fd.dest}`,
        mode: 'plane',
        operator: fd.operator,
        color: TRANSIT_MODE_COLORS.plane,
        path,
        stops: [
          { name: fd.origin, lat: path[0][1], lon: path[0][0], platform: fd.airport === 'GOI' ? '08/26' : '10/28', fraction: 0 },
          {
            name: fd.dest,
            lat: path[path.length - 1][1],
            lon: path[path.length - 1][0],
            platform: fd.airport === 'GOI' ? 'RWY 26' : 'RWY 28',
            fraction: 1,
          },
        ],
        cruiseKmh: 480,
        frequencyMin: 45,
        isLoop: false,
        vehicleVariant: 'a320neo',
        specs: SPECS_AIRLINER,
      },
      { isFlight: true, isArrival: fd.isArrival, cruiseAltM: fd.cruiseAltM },
    );
    registerRoute(r);
    const d = buildDelayForVehicle(4000 + i * 17, 'plane');
    const v = makeInitialVehicle(
      `plane-${fd.code.toLowerCase()}`,
      fd.code,
      r,
      1,
      'a320neo',
      d.baseDelayMin,
      `Simulated ${fd.airport} approach/departure glide slope`,
      fd.origin,
      fd.dest,
    );
    pushVehicle({
      vehicle: v,
      route: r,
      basePhase: fd.phase,
      speedScale: 0.92 + seededRand(i + 55) * 0.16,
      dwellFrac: 0,
      baseDelayMin: d.baseDelayMin,
      delayPhase: d.phase,
      altitudeBaseM: fd.cruiseAltM,
      isPatrol: false,
      isFlight: true,
      isArrival: fd.isArrival,
      lastTimelineMin: -1,
      lastNextIdx: -1,
      lastDir: 1,
    });
  });

  // ---- 7. Highway & Bridge Flow Cars / Cabs (56 active) ----
  const roadCorridors: Array<{ name: string; code: string; path: LonLat[]; count: number; speedKmh: number }> = [];

  if (Array.isArray(rawBridges) && rawBridges.length > 0) {
    const byName = (sub: string) =>
      rawBridges
        .filter((b) => b.name.toLowerCase().includes(sub))
        .map((b) => b.pts.filter((p) => isValidGoaCoord(p[0], p[1])));

    const atal = stitchSegments(byName('atal setu').slice(0, 1), 80);
    if (atal.length >= 2) {
      roadCorridors.push({ name: 'Atal Setu Bridge (NH-66)', code: 'NH66-AS', path: atal, count: 10, speedKmh: 62 });
    }
    const zuari = stitchSegments(byName('new zuari'), 80);
    if (zuari.length >= 4) {
      roadCorridors.push({ name: 'New Zuari Bridge (NH-66)', code: 'NH66-ZB', path: zuari, count: 12, speedKmh: 68 });
    }
    const oldMandovi = stitchSegments(byName('mandovi bridge').slice(0, 2), 80);
    if (oldMandovi.length >= 2) {
      roadCorridors.push({ name: 'Old Mandovi Bridge', code: 'MDV-BR', path: oldMandovi, count: 4, speedKmh: 46 });
    }
    const siolim = stitchSegments(byName('siolim'), 80);
    if (siolim.length >= 2) {
      roadCorridors.push({ name: 'Siolim Bridge', code: 'SLM-BR', path: siolim, count: 2, speedKmh: 42 });
    }
    const colvale = stitchSegments(byName('colvale'), 80);
    if (colvale.length >= 2) {
      roadCorridors.push({ name: 'Colvale Bridge (NH-66)', code: 'CLV-BR', path: colvale, count: 4, speedKmh: 56 });
    }
  }

  if (Array.isArray(rawRoads) && rawRoads.length > 0) {
    const pickRoad = (substr: string, maxLen: number): LonLat[] => {
      const segs: LonLat[][] = [];
      for (const rd of rawRoads) {
        if (!rd.n || !rd.n.toLowerCase().includes(substr)) continue;
        const pts: LonLat[] = [];
        for (let k = 0; k + 1 < rd.p.length; k += 2) {
          const ll = worldToLonLat(rd.p[k], rd.p[k + 1], meta);
          if (isValidGoaCoord(ll[0], ll[1])) pts.push(ll);
        }
        if (pts.length >= 2) segs.push(pts);
        if (segs.length >= maxLen) break;
      }
      return stitchSegments(segs, 110);
    };

    const dbMarg = pickRoad('dayanand bandodkar', 30);
    if (dbMarg.length >= 4) {
      roadCorridors.push({ name: 'Dayanand Bandodkar Marg', code: 'DB-MARG', path: dbMarg, count: 6, speedKmh: 38 });
    }
    const calMap = pickRoad('calangute - mapusa', 30);
    if (calMap.length >= 4) {
      roadCorridors.push({ name: 'Calangute – Mapusa Rd', code: 'CLG-MAP', path: calMap, count: 6, speedKmh: 40 });
    }
    const ribOld = pickRoad('panaji - ribandar - old goa', 20);
    if (ribOld.length >= 4) {
      roadCorridors.push({ name: 'Panaji – Ribandar – Old Goa', code: 'OG-RD', path: ribOld, count: 6, speedKmh: 44 });
    }
    const nh66South = pickRoad('nh566', 40);
    if (nh66South.length >= 4) {
      roadCorridors.push({ name: 'NH-566 (Vasco – Verna)', code: 'NH-566', path: nh66South, count: 6, speedKmh: 58 });
    }
  }

  // Fallback road corridors if JSON files unavailable or fewer than target 56 cars
  if (roadCorridors.length < 3) {
    roadCorridors.push(
      {
        name: 'Atal Setu Bridge (NH-66)',
        code: 'NH66-AS',
        path: [[73.8376, 15.4961], [73.8368, 15.5026], [73.8350, 15.5150]],
        count: 10,
        speedKmh: 62,
      },
      {
        name: 'New Zuari Bridge (NH-66)',
        code: 'NH66-ZB',
        path: [[73.9201, 15.3875], [73.9081, 15.4018], [73.9061, 15.4148], [73.9020, 15.4204]],
        count: 12,
        speedKmh: 68,
      },
      {
        name: 'Panaji – Miramar DB Marg',
        code: 'DB-MARG',
        path: [[73.8388, 15.4961], [73.8280, 15.5008], [73.8165, 15.4915], [73.8091, 15.4819]],
        count: 10,
        speedKmh: 38,
      },
      {
        name: 'Panaji – Calangute Coastal',
        code: 'CLG-RD',
        path: [[73.8242, 15.5065], [73.7985, 15.5018], [73.7689, 15.5186], [73.7646, 15.5456]],
        count: 12,
        speedKmh: 40,
      },
      {
        name: 'Margao – Vasco NH-566',
        code: 'NH-566',
        path: [[73.9631, 15.2862], [73.9316, 15.3526], [73.8805, 15.3942], [73.8121, 15.3982]],
        count: 12,
        speedKmh: 58,
      },
    );
  }

  // Normalize exact road count to 56 cars
  const targetRoadCount = 56;
  let spawnedRoad = 0;
  let corridorCursor = 0;
  const roadRoutes: PrecomputedRoute[] = [];
  for (let i = 0; i < roadCorridors.length; i++) {
    const rc = roadCorridors[i];
    const r = buildPrecomputedRoute({
      id: `road-${i}-${rc.code.toLowerCase()}`,
      code: rc.code,
      name: rc.name,
      mode: 'road',
      operator: 'Goa Highway Flow',
      color: TRANSIT_MODE_COLORS.road,
      path: rc.path,
      stops: [
        { name: `${rc.name} Start`, lat: rc.path[0][1], lon: rc.path[0][0], fraction: 0 },
        {
          name: `${rc.name} End`,
          lat: rc.path[rc.path.length - 1][1],
          lon: rc.path[rc.path.length - 1][0],
          fraction: 1,
        },
      ],
      cruiseKmh: rc.speedKmh,
      frequencyMin: 2,
      isShuttle: true,
      vehicleVariant: 'car',
      specs: SPECS_ROAD_CAR,
    });
    registerRoute(r);
    roadRoutes.push(r);
  }

  while (spawnedRoad < targetRoadCount && roadRoutes.length > 0) {
    const ci = corridorCursor % roadRoutes.length;
    const rc = roadCorridors[ci];
    const r = roadRoutes[ci];
    const isTaxi = spawnedRoad % 3 === 0;
    const regSeries = isTaxi ? 'T' : 'K';
    const rto = ci % 2 === 0 ? '01' : '07';
    const plateNum = 104 + ((spawnedRoad * 73) % 880);
    const code = `GA-${rto}-${regSeries}-${plateNum}`;
    const phase = seededRand(5000 + spawnedRoad * 17.3);
    const dir: 1 | -1 = spawnedRoad % 2 === 0 ? 1 : -1;
    const v = makeInitialVehicle(
      `road-${spawnedRoad}`,
      code,
      r,
      dir,
      isTaxi ? 'taxi' : 'car',
      0,
      `Live corridor traffic model (${rc.name})`,
    );
    v.specs = isTaxi ? SPECS_ROAD_TAXI : SPECS_ROAD_CAR;
    v.lengthM = v.specs.lengthM;
    pushVehicle({
      vehicle: v,
      route: r,
      basePhase: phase,
      speedScale: 0.78 + seededRand(5500 + spawnedRoad) * 0.44,
      dwellFrac: 0,
      baseDelayMin: 0,
      delayPhase: spawnedRoad * 0.7,
      altitudeBaseM: 0,
      isPatrol: false,
      isFlight: false,
      isArrival: false,
      lastTimelineMin: -1,
      lastNextIdx: -1,
      lastDir: dir,
    });
    spawnedRoad++;
    corridorCursor++;
  }

  // ---- 8. Indian Coast Guard / Goa Maritime Helicopters (2 active) ----
  const cgNorthPath: LonLat[] = [
    [73.835, 15.502], // Panaji / Atal Setu
    [73.809, 15.497], // Reis Magos
    [73.774, 15.492], // Fort Aguada
    [73.758, 15.518], // Sinquerim / Candolim
    [73.750, 15.556], // Calangute / Baga
    [73.778, 15.535], // Inland return
    [73.809, 15.482], // Miramar
    [73.835, 15.502],
  ];

  const cgSouthPath: LonLat[] = [
    [73.799, 15.411], // Mormugao Port
    [73.804, 15.451], // Dona Paula
    [73.831, 15.381], // Dabolim coast
    [73.864, 15.344], // Bogmalo / Hollant
    [73.902, 15.276], // Colva Bay
    [73.854, 15.324], // Arabian Sea return
    [73.799, 15.411],
  ];

  const patrols: Array<{ code: string; name: string; path: LonLat[]; altM: number; phase: number }> = [
    {
      code: 'CG-714',
      name: 'North Goa Coast Patrol (Mandovi–Aguada–Calangute)',
      path: cgNorthPath,
      altM: 185,
      phase: 0.12,
    },
    {
      code: 'CG-821',
      name: 'South Goa SAR Patrol (Mormugao–Dona Paula–Colva)',
      path: cgSouthPath,
      altM: 210,
      phase: 0.56,
    },
  ];

  patrols.forEach((p, idx) => {
    const r = buildPrecomputedRoute(
      {
        id: `emg-${p.code.toLowerCase()}`,
        code: p.code,
        name: p.name,
        mode: 'emergency',
        operator: 'Indian Coast Guard (Dabolim)',
        color: TRANSIT_MODE_COLORS.emergency,
        path: p.path,
        stops: [
          { name: idx === 0 ? 'Fort Aguada Sector' : 'Mormugao Sector', lat: p.path[2][1], lon: p.path[2][0], platform: 'Air', fraction: 0.35 },
          { name: idx === 0 ? 'Panaji Waterfront' : 'Colva Bay', lat: p.path[0][1], lon: p.path[0][0], platform: 'Air', fraction: 0.9 },
        ],
        cruiseKmh: 165,
        frequencyMin: 0,
        isLoop: true,
        vehicleVariant: 'coast-guard',
        specs: SPECS_COAST_GUARD,
      },
      { isPatrol: true, cruiseAltM: p.altM },
    );
    registerRoute(r);
    const v = makeInitialVehicle(
      `emergency-${p.code.toLowerCase()}`,
      p.code,
      r,
      1,
      'coast-guard',
      0,
      'Simulated Indian Coast Guard maritime patrol circuit',
      idx === 0 ? 'Panaji / Mandovi' : 'Mormugao Air Enclave',
      idx === 0 ? 'Aguada – Calangute Loop' : 'Dona Paula – Colva Loop',
    );
    pushVehicle({
      vehicle: v,
      route: r,
      basePhase: p.phase,
      speedScale: 1,
      dwellFrac: 0,
      baseDelayMin: 0,
      delayPhase: idx * 2.1,
      altitudeBaseM: p.altM,
      isPatrol: true,
      isFlight: false,
      isArrival: false,
      lastTimelineMin: -1,
      lastNextIdx: -1,
      lastDir: 1,
    });
  });

  // ---- 9. Precompute Lookups, Counts, Search Index ----
  const vehicleById = new Map<string, LiveVehicle>();
  const vehiclesArray: LiveVehicle[] = [];
  const counts: Record<TransitMode, number> = {
    train: 0,
    bus: 0,
    ferry: 0,
    ship: 0,
    plane: 0,
    road: 0,
    emergency: 0,
  };

  for (const s of simVehicles) {
    vehicleById.set(s.vehicle.id, s.vehicle);
    vehiclesArray.push(s.vehicle);
    counts[s.vehicle.mode]++;
  }

  let trafficJamsKm = 6.4;
  const tmpPos = { lon: 0, lat: 0, headingDeg: 0 };

  const step = (elapsedSec: number) => {
    const nowMs = Date.now();
    const istNowMin = getIstTotalMinutes(nowMs);
    let delayedBusWeight = 0;

    for (let i = 0; i < simVehicles.length; i++) {
      const s = simVehicles[i];
      const v = s.vehicle;
      const route = s.route;
      const totalM = Math.max(50, route.totalLenM);

      // Gentle occasional delay drift over minutes (zero jitter per frame)
      if (s.baseDelayMin > 0) {
        const drift = Math.round(Math.sin(elapsedSec * 0.004 + s.delayPhase) * 0.9);
        v.delayMin = Math.max(0, s.baseDelayMin + drift);
      }

      const cruiseMps = Math.max(0.5, (route.def.cruiseKmh * s.speedScale * 1000) / 3600);
      const legDurationSec = totalM / cruiseMps;

      let pathFrac = 0;
      let dir: 1 | -1 = 1;
      let speedFactor = 1;
      let altM = 0;
      let pitchDeg = 0;

      if (route.def.isLoop) {
        const u = (s.basePhase + elapsedSec / Math.max(20, legDurationSec)) % 1;
        pathFrac = u < 0 ? u + 1 : u;
        dir = 1;
        if (s.isPatrol) {
          altM = s.altitudeBaseM + Math.sin(elapsedSec * 0.25 + s.delayPhase) * 16;
          pitchDeg = -2.4;
        }
      } else if (s.isFlight) {
        // Continuous glide-slope loop with rollout deceleration near runway
        const u = (s.basePhase + elapsedSec / Math.max(40, legDurationSec)) % 1;
        pathFrac = u < 0 ? u + 1 : u;
        dir = 1;
        if (s.isArrival) {
          // Descend from cruiseAltM -> 12m runway threshold
          const rem = 1 - pathFrac;
          altM = 12 + Math.pow(rem, 1.35) * s.altitudeBaseM;
          speedFactor = 0.28 + 0.72 * Math.min(1, rem * 1.4);
          pitchDeg = rem < 0.04 ? 1.5 : -3.2;
        } else {
          // Climb from 12m runway -> cruiseAltM
          altM = 12 + Math.pow(pathFrac, 0.92) * s.altitudeBaseM;
          speedFactor = 0.35 + 0.65 * Math.min(1, pathFrac * 2.2);
          pitchDeg = pathFrac < 0.05 ? 4.5 : pathFrac < 0.6 ? 9.5 : 3.2;
        }
      } else {
        // Shuttle back and forth with smooth terminal dwell
        const fullCycleSec = (legDurationSec * 2) / Math.max(0.65, 1 - 2 * s.dwellFrac);
        const u = (s.basePhase + elapsedSec / Math.max(15, fullCycleSec)) % 1;
        const cycleU = u < 0 ? u + 1 : u;
        const res = computeShuttleProgress(cycleU, s.dwellFrac);
        pathFrac = res.pathFrac;
        dir = res.dir;
        speedFactor = applyStopDwellSlowdown(pathFrac, route, res.speedFactor);
      }

      interpolatePath(route, pathFrac, tmpPos);
      v.lon = tmpPos.lon;
      v.lat = tmpPos.lat;
      v.altM = altM;
      v.headingDeg = dir === 1 ? tmpPos.headingDeg : (tmpPos.headingDeg + 180) % 360;
      v.pitchDeg = pitchDeg;
      v.speedKmh = Math.round(route.def.cruiseKmh * s.speedScale * speedFactor);
      v.progress = dir === 1 ? pathFrac : 1 - pathFrac;
      v.direction = dir;

      if (v.mode === 'bus' && v.delayMin > 0) delayedBusWeight += v.delayMin * 0.14;

      if (s.lastDir !== dir) {
        const oldO = v.origin;
        v.origin = v.destination;
        v.destination = oldO;
        s.lastDir = dir;
        s.lastTimelineMin = -1;
      }

      refreshStopTimeline(s, v.progress, istNowMin);
    }

    // Subtle realistic Goa highway jam figure (NH-66 / Panaji / Margao)
    trafficJamsKm = Number(
      Math.max(2.1, Math.min(24.5, 4.6 + delayedBusWeight + Math.sin(elapsedSec * 0.015) * 1.4)).toFixed(1),
    );
  };

  // Run initial step at t=0 so every vehicle starts with real coords, headings & HH:MM stop timelines
  step(0);

  // Build static search entries (vehicles stay dynamic so lat/lon are fresh!)
  const staticEntries: SearchEntry[] = [];
  for (const st of stations) {
    staticEntries.push({
      id: `srch-st-${st.id}`,
      kind: 'station',
      label: st.name,
      sublabel:
        st.kind === 'rail'
          ? `Railway station${st.code ? ` · ${st.code}` : ''}`
          : st.kind === 'bus'
            ? 'KTC Bus Stand'
            : st.kind === 'ferry'
              ? 'Goa RND Ferry Wharf'
              : st.kind === 'airport'
                ? 'Airport'
                : 'Harbour / Jetty',
      mode:
        st.kind === 'rail'
          ? 'train'
          : st.kind === 'bus'
            ? 'bus'
            : st.kind === 'ferry'
              ? 'ferry'
              : st.kind === 'airport'
                ? 'plane'
                : 'ship',
      lat: st.lat,
      lon: st.lon,
      zoom: st.kind === 'airport' ? 14.2 : 15.8,
    });
  }
  for (const sp of ICONIC_SPOTS) {
    staticEntries.push({
      id: `srch-place-${hashString(sp.name)}`,
      kind: 'place',
      label: sp.name,
      sublabel: sp.sub,
      lat: sp.lat,
      lon: sp.lon,
      zoom: sp.zoom,
    });
  }

  const getSearchEntries = (): SearchEntry[] => {
    const out: SearchEntry[] = [];
    for (let i = 0; i < vehiclesArray.length; i++) {
      const v = vehiclesArray[i];
      // Exclude bulk anonymous road cars from cluttering search unless taxi
      if (v.mode === 'road' && v.variant !== 'taxi') continue;
      out.push({
        id: `srch-v-${v.id}`,
        kind: 'vehicle',
        label: v.code,
        sublabel: `${v.routeName} → ${v.destination}`,
        mode: v.mode,
        lat: v.lat,
        lon: v.lon,
        vehicleId: v.id,
        zoom: v.mode === 'plane' ? 13.6 : 15.6,
      });
    }
    return out.concat(staticEntries);
  };

  return {
    routes: routes.map((r) => r.def),
    stations,
    rentalHubs: BUILTIN_RENTAL_HUBS,
    alerts: BUILTIN_ALERTS,
    getVehicles: () => vehiclesArray,
    getVehicleById: (id: string) => vehicleById.get(id),
    getRouteById: (id: string) => routeById.get(id)?.def,
    getCounts: () => ({ ...counts }),
    getTrafficJamsKm: () => trafficJamsKm,
    getSearchEntries,
    step,
  };
}
