import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TimeOfDay } from '../types/goa';

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

export interface GoaTownsController {
  group: THREE.Group;
  update: (
    elapsed: number,
    tod: TimeOfDay,
    isVectorMode?: boolean,
    playerWorldX?: number,
    playerWorldZ?: number,
    camZoom?: number,
  ) => void;
  dispose: () => void;
}

/* -------------------------------------------------------------------------- */
/*  Schema & Internal Types                                                   */
/* -------------------------------------------------------------------------- */

type BuildingType =
  | 'villa'
  | 'cottage'
  | 'apartment'
  | 'commercial'
  | 'resort'
  | 'warehouse'
  | 'chapel'
  | 'temple';

type RoofKind = 'hip' | 'gable' | 'flat' | 'shed' | 'spire';

interface TownBuildingRaw {
  ring: Array<[number, number]>;
  h?: number;
  t?: string;
  r?: string;
  c?: number;
  n?: string;
}

interface TownRaw {
  id: string;
  label?: string;
  lat: number;
  lon: number;
  buildings?: TownBuildingRaw[];
}

interface TownsPayload {
  meta?: { source?: string; count?: number };
  towns?: TownRaw[];
}

interface PtXZ {
  x: number;
  z: number;
}

interface FootprintFrame {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  lenU: number;
  lenV: number;
  midU: number;
  midV: number;
}

interface EdgeInfo {
  a: PtXZ;
  b: PtXZ;
  len: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

interface MaterialVisualState {
  mat: THREE.MeshStandardMaterial;
  realMap: THREE.Texture | null;
  realColor: number;
  realRoughness: number;
  realMetalness: number;
  realNormalScale: number;
  vecColor: number;
  vecRoughness: number;
  vecMetalness: number;
  norTex: THREE.Texture | null;
  roughTex: THREE.Texture | null;
  emissiveReal: Record<TimeOfDay, number>;
  emissiveVec: Record<TimeOfDay, number>;
}

interface InstanceTransform {
  x: number;
  y: number;
  z: number;
  rotY: number;
  sx: number;
  sy: number;
  sz: number;
  color: number;
}

/* -------------------------------------------------------------------------- */
/*  Coordinate & Region Constants (matches goaMonuments3D / goaDistricts3D)   */
/* -------------------------------------------------------------------------- */

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const PANAJI_CORE_SKIP = {
  latMin: 15.490,
  latMax: 15.503,
  lonMin: 73.816,
  lonMax: 73.840,
};

// Clear-zone exclusions around bespoke hero landmarks (goaHeroPlaces3D.ts)
// so generic OSM footprints never duplicate or clip into hero monuments/squares.
const HERO_CLEAR_ZONES: Array<{ lat: number; lon: number; radiusM: number }> = [
  { lat: 15.505773, lon: 73.91362, radiusM: 25 }, // Arch of Viceroys
  { lat: 15.505623, lon: 73.915207, radiusM: 60 }, // Church of St. Cajetan + east terrace
  { lat: 15.501839, lon: 73.907651, radiusM: 48 }, // Convent of Santa Monica
  { lat: 15.44485, lon: 73.96635, radiusM: 55 }, // Shri Mangueshi Temple
  { lat: 15.39615, lon: 73.98549, radiusM: 55 }, // Shri Shanta Durga Temple
  { lat: 15.40645, lon: 74.00005, radiusM: 45 }, // Safa Shahouri Mosque
  { lat: 15.50945, lon: 73.83735, radiusM: 85 }, // Goa Legislative Assembly & Secretariat
  { lat: 15.28175, lon: 73.95915, radiusM: 62 }, // Holy Spirit Church & Largo de Igreja
  { lat: 15.2737, lon: 73.9579, radiusM: 45 }, // Margao Municipal Garden
  { lat: 15.58855, lon: 73.8120, radiusM: 52 }, // Mapusa Municipal Market
];

const FOUNDATION_DEPTH_M = 5.5;
const MAX_SLOPE_SPAN_CLAMP_M = 7.0;

const TOWN_LOAD_PAD_M = 5500;
const TOWN_HIDE_PAD_M = 8500;
const TOWN_LOAD_MIN_ZOOM = 11.4;
const TOWN_HIDE_MIN_ZOOM = 10.6;

interface TownRegion {
  id: string;
  index: number;
  centerLat: number;
  centerLon: number;
  centerX: number;
  centerZ: number;
  radiusM: number;
  rawTown: TownRaw;
  builtGroup: THREE.Group | null;
  active: boolean;
  geos: THREE.BufferGeometry[];
}

const ALL_TOWN_IDS = [
  'porvorim-betim',
  'mapusa',
  'calangute-baga',
  'anjuna-vagator',
  'miramar-dona-paula',
  'old-goa',
  'margao-colva',
  'vasco-dabolim',
  'ponda',
  'palolem-canacona',
] as const;

/* -------------------------------------------------------------------------- */
/*  Authentic Real-Life Goan Color Palettes (8 swatches per archetype)        */
/* -------------------------------------------------------------------------- */

const PALETTES: Record<BuildingType, number[]> = {
  villa: [
    0xe0a236, // Fontainhas marigold ochre
    0xcf6a48, // terracotta coral
    0x4174b0, // Portuguese cobalt blue
    0x7ea992, // heritage sage green
    0xefe6d2, // warm chalk cream
    0xce827a, // dusty Goan rose
    0xe5ca6a, // butter yellow
    0xd88856, // burnt salmon
  ],
  cottage: [
    0xf2ede2, // limewash white
    0xefe4cc, // warm cream
    0xeee0a4, // pale lemon
    0xead2c6, // soft blush
    0xd8e7dc, // coastal mint wash
    0xe8decb, // sand chalk
    0xd4e3ec, // pale konkan sky
    0xf0ead9, // warm ivory
  ],
  apartment: [
    0xe2d8c6, // warm sand
    0xe2c6b4, // soft peach stucco
    0xeae5db, // ivory concrete
    0xc4cbd1, // slate grey
    0xd8c2b3, // terracotta cream
    0xcfd3cf, // coastal stone grey
    0xd6ccbf, // warm taupe
    0xe6e4de, // off-white stucco
  ],
  commercial: [
    0xe6d8be, // bazaar cream ochre
    0xdcbaa6, // pale coral
    0xdec88e, // mustard buff
    0xeae6dc, // coastal ivory
    0xc9d6cf, // mint grey
    0xd6c4ae, // warm sandstone
    0xc5d2da, // pale steel blue
    0xd9b49c, // terracotta buff
  ],
  resort: [
    0xf5f2ea, // crisp whitewashed
    0xf0ece1, // sunlit chalk
    0xdd9d7d, // warm terracotta wash
    0xe7dcc8, // coastal sand
    0xebd2c1, // pale resort peach
    0xe3ede8, // seafoam white
    0xefe7d6, // warm cream
    0xe8c4ae, // sunlit coral cream
  ],
  warehouse: [
    0xb6bcc1, // weathered concrete
    0xc4c9cd, // pale steel
    0xd2cbc0, // oxide cream
    0x9ea7af, // industrial slate
    0xc4beb2, // muted putty
    0xd8dad9, // light sheet metal
    0xa8b6c2, // blue grey
    0xc0bab2, // warm grey
  ],
  chapel: [
    0xf7f5ef, // pure limewash white
    0xf5f2ea,
    0xf8f6f2,
    0xf4efe4,
    0xf7f5ef,
    0xf5f2ea,
    0xf8f6f2,
    0xf4efe4,
  ],
  temple: [
    0xf4ead4, // warm cream
    0xe6c88c, // sacred ochre
    0xd77b52, // Goan terracotta
    0xefe3cd, // temple ivory
    0xe8b974, // marigold sandstone
    0xdc885f, // burnt clay
    0xf1e5cb, // pale cream
    0xe4be82, // soft saffron
  ],
};

const TERRACOTTA_VARIANTS = [0xbe5a3b, 0xb14e33, 0xc86442, 0xa8472e, 0xbc5739];
const METAL_ROOF_VARIANTS = [0x5d7284, 0x9aa6af, 0x8f4132, 0x4f6374, 0x76828b];
const AWNING_PALETTE = [0xc4322e, 0x1e6ca0, 0x1e7e56, 0xdf941e, 0xb43c44, 0x267486];
const CHAPEL_TRIM_PALETTE = [0x2d6cb5, 0xa82c2c];
const FOL_GREEN_PALETTE = [0x2f6b36, 0x3b7c3e, 0x285f30, 0x468842, 0x357239];
const RAIN_GREEN_PALETTE = [0x2d6334, 0x3a703a, 0x26562e, 0x40783d, 0x326935];

/* -------------------------------------------------------------------------- */
/*  Coordinate & Math Helpers                                                 */
/* -------------------------------------------------------------------------- */

function makeMercatorLocalizer(anchorLng: number, anchorLat: number) {
  const origin = MercatorCoordinate.fromLngLat([anchorLng, anchorLat], 0);
  const meterUnit = origin.meterInMercatorCoordinateUnits();
  return {
    origin,
    meterUnit,
    toLocal(lon: number, lat: number): PtXZ {
      const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
      return {
        x: (m.x - origin.x) / meterUnit,
        z: -(m.y - origin.y) / meterUnit,
      };
    },
    toLatLon(x: number, z: number): { lat: number; lon: number } {
      const merc = new MercatorCoordinate(origin.x + x * meterUnit, origin.y - z * meterUnit, 0);
      const ll = merc.toLngLat();
      return { lat: ll.lat, lon: ll.lng };
    },
  };
}

function hashSeed(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function inPanajiCore(lat: number, lon: number): boolean {
  return (
    lat >= PANAJI_CORE_SKIP.latMin &&
    lat <= PANAJI_CORE_SKIP.latMax &&
    lon >= PANAJI_CORE_SKIP.lonMin &&
    lon <= PANAJI_CORE_SKIP.lonMax
  );
}

function inHeroClearZone(cLat: number, cLon: number, ring: Array<[number, number]>): boolean {
  for (const z of HERO_CLEAR_ZONES) {
    const cd = Math.hypot((cLat - z.lat) * 110650, (cLon - z.lon) * 107271.9);
    if (cd <= z.radiusM) return true;
    const edgeCutoff = z.radiusM * 0.65;
    for (const [lon, lat] of ring) {
      if (Math.hypot((lat - z.lat) * 110650, (lon - z.lon) * 107271.9) <= edgeCutoff) {
        return true;
      }
    }
  }
  return false;
}

/** Negative signed area => CCW in Shape (x, -z) plane => outward normals after rotateX(-PI/2). */
function signedAreaXZ(pts: PtXZ[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum * 0.5;
}

function polygonCentroid(pts: PtXZ[]): PtXZ {
  let cx = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p.x;
    cz += p.z;
  }
  const inv = 1 / Math.max(1, pts.length);
  return { x: cx * inv, z: cz * inv };
}

function pointInRing(x: number, z: number, pts: PtXZ[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const zi = pts[i].z;
    const xj = pts[j].x;
    const zj = pts[j].z;
    const hit = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function minEdgeDist(px: number, pz: number, pts: PtXZ[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const d = distToSegment(px, pz, a.x, a.z, b.x, b.z);
    if (d < best) best = d;
  }
  return best;
}

function isConvexCCW(pts: PtXZ[]): boolean {
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const c = pts[(i + 2) % n];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const bcx = c.x - b.x;
    const bcz = c.z - b.z;
    // In (x, -z) CCW, cross = abx * (-bcz) - (-abz) * bcx >= 0
    if (abx * -bcz + abz * bcx < -1e-4) return false;
  }
  return true;
}

function computeEdgeInfos(pts: PtXZ[]): EdgeInfo[] {
  const out: EdgeInfo[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    // Outward normal for signedAreaXZ < 0 (CCW in (x, -z)) is (-dz/len, +dx/len)
    out.push({
      a,
      b,
      len,
      tx: dx / len,
      tz: dz / len,
      nx: -dz / len,
      nz: dx / len,
    });
  }
  return out;
}

function computeFootprintFrame(pts: PtXZ[]): FootprintFrame {
  const { x: cx, z: cz } = polygonCentroid(pts);
  let bestLen2 = 0;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > bestLen2) {
      bestLen2 = d2;
      const len = Math.sqrt(d2);
      ux = dx / len;
      uz = dz / len;
    }
  }
  const vx = -uz;
  const vz = ux;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of pts) {
    const rx = p.x - cx;
    const rz = p.z - cz;
    const u = rx * ux + rz * uz;
    const v = rx * vx + rz * vz;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  return {
    cx,
    cz,
    ux,
    uz,
    vx,
    vz,
    minU,
    maxU,
    minV,
    maxV,
    lenU: Math.max(0.5, maxU - minU),
    lenV: Math.max(0.5, maxV - minV),
    midU: (minU + maxU) * 0.5,
    midV: (minV + maxV) * 0.5,
  };
}

/** Miter-clamped outward polygon offset for crisp uniform eaves & plinth reveals. */
function expandPolygon(pts: PtXZ[], offsetM: number): PtXZ[] {
  const n = pts.length;
  if (n < 3 || Math.abs(offsetM) < 1e-4) return pts.map((p) => ({ x: p.x, z: p.z }));
  const normals: PtXZ[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    normals.push({ x: -dz / len, z: dx / len });
  }
  const maxMiter = Math.abs(offsetM) * 1.75;
  const out: PtXZ[] = [];
  for (let i = 0; i < n; i++) {
    const nPrev = normals[(i - 1 + n) % n];
    const nNext = normals[i];
    let bx = nPrev.x + nNext.x;
    let bz = nPrev.z + nNext.z;
    const blen = Math.hypot(bx, bz);
    if (blen < 1e-4) {
      out.push({ x: pts[i].x + nNext.x * offsetM, z: pts[i].z + nNext.z * offsetM });
      continue;
    }
    bx /= blen;
    bz /= blen;
    const dot = Math.max(0.45, bx * nNext.x + bz * nNext.z);
    const miter = Math.min(maxMiter, Math.abs(offsetM) / dot) * Math.sign(offsetM);
    out.push({ x: pts[i].x + bx * miter, z: pts[i].z + bz * miter });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Geometry Builders & Batching Utilities                                    */
/* -------------------------------------------------------------------------- */

function applyBoxUVs(geo: THREE.BufferGeometry, tileM: number): THREE.BufferGeometry {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.1, tileM);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uv[i * 2] = x * inv;
      uv[i * 2 + 1] = z * inv;
    } else if (nx >= nz) {
      uv[i * 2] = z * inv;
      uv[i * 2 + 1] = y * inv;
    } else {
      uv[i * 2] = x * inv;
      uv[i * 2 + 1] = y * inv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function paintVertexColor(geo: THREE.BufferGeometry, hex: number, shade = 1.0): THREE.BufferGeometry {
  const c = new THREE.Color(hex).multiplyScalar(shade);
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function normalizeForMerge(src: THREE.BufferGeometry, withColor: boolean): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  if (withColor && !g.attributes.color) {
    const ones = new Float32Array(g.attributes.position.count * 3);
    ones.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(ones, 3));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(withColor && key === 'color')) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeGeoList(
  geos: THREE.BufferGeometry[],
  withColor = true,
): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const norm = geos.map((g) => normalizeForMerge(g, withColor));
  const merged = mergeGeometries(norm, false);
  for (const g of geos) g.dispose();
  for (const g of norm) g.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  return merged;
}

function buildOrientedBox(
  cx: number,
  cy: number,
  cz: number,
  ux: number,
  uz: number,
  sizeU: number,
  sizeY: number,
  sizeV: number,
  tileM: number,
  hex?: number,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sizeU, sizeY, sizeV);
  applyBoxUVs(g, tileM);
  const rotY = Math.atan2(-uz, ux);
  g.rotateY(rotY);
  g.translate(cx, cy, cz);
  if (hex !== undefined) paintVertexColor(g, hex);
  return g;
}

/** Outward-facing wall ring with edge-length-aligned horizontal UVs (zero diagonal stretch). */
function buildWallRingGeo(
  pts: PtXZ[],
  bottomY: number,
  topY: number,
  tileU: number,
  tileV: number,
  vRefY: number,
  hex: number,
  withTopCap = false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  let cum = 0;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const u0 = cum / tileU;
    const u1 = (cum + len) / tileU;
    cum += len;

    const v0 = (bottomY - vRefY) / tileV;
    const v1 = (topY - vRefY) / tileV;

    pos.push(
      a.x, bottomY, a.z,
      b.x, bottomY, b.z,
      b.x, topY, b.z,
      a.x, bottomY, a.z,
      b.x, topY, b.z,
      a.x, topY, a.z,
    );
    for (let k = 0; k < 6; k++) norm.push(nx, 0, nz);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }

  const wall = new THREE.BufferGeometry();
  wall.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wall.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  wall.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  paintVertexColor(wall, hex);

  if (!withTopCap) return wall;
  const cap = buildFlatSlabGeo(pts, topY, tileU, hex);
  return mergeGeoList([wall, cap], true) ?? wall;
}

/** Upward-facing horizontal polygon slab matching CCW in (x, -z). */
function buildFlatSlabGeo(pts: PtXZ[], y: number, tileM: number, hex: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0].x, -pts[0].z);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i].x, -pts[i].z);
  }
  shape.closePath();
  const slab = new THREE.ShapeGeometry(shape);
  slab.rotateX(-Math.PI / 2);
  slab.translate(0, y, 0);
  applyBoxUVs(slab, tileM);
  paintVertexColor(slab, hex);
  return slab;
}

/** Banded commercial wall so ground retail glass/shutters appear strictly at street level. */
function buildCommercialWallsGeo(
  pts: PtXZ[],
  bottomY: number,
  groundY: number,
  topY: number,
  hex: number,
): THREE.BufferGeometry {
  const retailTopY = Math.min(topY, groundY + 3.85);
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  let cum = 0;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const u0 = cum / 8.4;
    const u1 = (cum + len) / 8.4;
    cum += len;

    // Ground/foundation band -> UV v in [0.0, 0.34] (retail glass & shutters)
    pos.push(
      a.x, bottomY, a.z,
      b.x, bottomY, b.z,
      b.x, retailTopY, b.z,
      a.x, bottomY, a.z,
      b.x, retailTopY, b.z,
      a.x, retailTopY, a.z,
    );
    for (let k = 0; k < 6; k++) norm.push(nx, 0, nz);
    uv.push(u0, 0.0, u1, 0.0, u1, 0.34, u0, 0.0, u1, 0.34, u0, 0.34);

    // Upper floors band -> UV v repeats in upper [0.35, 0.99] window band cleanly
    if (topY - retailTopY > 0.6) {
      const upperH = topY - retailTopY;
      const floorCount = Math.max(1, Math.round(upperH / 3.35));
      const stepH = upperH / floorCount;
      for (let f = 0; f < floorCount; f++) {
        const y0 = retailTopY + f * stepH;
        const y1 = y0 + stepH;
        pos.push(
          a.x, y0, a.z,
          b.x, y0, b.z,
          b.x, y1, b.z,
          a.x, y0, a.z,
          b.x, y1, b.z,
          a.x, y1, a.z,
        );
        for (let k = 0; k < 6; k++) norm.push(nx, 0, nz);
        uv.push(u0, 0.37, u1, 0.37, u1, 0.68, u0, 0.37, u1, 0.68, u0, 0.68);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  paintVertexColor(g, hex);
  return g;
}

/**
 * Adds a crisp hipped Mangalore clay-tile roof + ridge cap beam + dark timber fascia skirt
 * matching arbitrary footprints cleanly (miter-expanded uniform eaves!).
 */
function appendHipRoof(
  pts: PtXZ[],
  eaveY: number,
  ridgeH: number,
  overhangM: number,
  roofHex: number,
  roofGeos: THREE.BufferGeometry[],
  timberGeos: THREE.BufferGeometry[],
): void {
  const outer = expandPolygon(pts, overhangM);
  const frame = computeFootprintFrame(outer);
  const convex = outer.length <= 6 && isConvexCCW(outer);
  const ridgeHalf = Math.max(0.25, (frame.lenU - frame.lenV * 0.88) * 0.5);

  const inner: PtXZ[] = convex
    ? outer.map((p) => {
        const rx = p.x - frame.cx;
        const rz = p.z - frame.cz;
        const du = rx * frame.ux + rz * frame.uz;
        const dv = rx * frame.vx + rz * frame.vz;
        const clampedU = Math.max(frame.midU - ridgeHalf, Math.min(frame.midU + ridgeHalf, du));
        return {
          x: frame.cx + frame.ux * clampedU + frame.vx * dv * 0.04,
          z: frame.cz + frame.uz * clampedU + frame.vz * dv * 0.04,
        };
      })
    : outer.map((p) => ({
        x: frame.cx + (p.x - frame.cx) * 0.14,
        z: frame.cz + (p.z - frame.cz) * 0.14,
      }));

  const pos: number[] = [];
  const uv: number[] = [];
  const n = outer.length;

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const o0 = outer[i];
    const o1 = outer[j];
    const i0 = inner[i];
    const i1 = inner[j];
    const edgeLen = Math.hypot(o1.x - o0.x, o1.z - o0.z);
    const slopeU = edgeLen / 2.5;
    const slopeRun = Math.hypot(
      (o0.x + o1.x) * 0.5 - (i0.x + i1.x) * 0.5,
      (o0.z + o1.z) * 0.5 - (i0.z + i1.z) * 0.5,
    );
    const slopeV = Math.hypot(ridgeH, slopeRun) / 2.1;

    pos.push(
      o0.x, eaveY, o0.z,
      o1.x, eaveY, o1.z,
      i1.x, eaveY + ridgeH, i1.z,
      o0.x, eaveY, o0.z,
      i1.x, eaveY + ridgeH, i1.z,
      i0.x, eaveY + ridgeH, i0.z,
    );
    uv.push(0, 0, slopeU, 0, slopeU, slopeV, 0, 0, slopeU, slopeV, 0, slopeV);
  }

  const roof = new THREE.BufferGeometry();
  roof.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  roof.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  roof.computeVertexNormals();
  paintVertexColor(roof, roofHex);
  roofGeos.push(roof);

  // Raised terracotta ridge cap beam
  const ridgeLen = convex ? ridgeHalf * 2 + 0.35 : Math.max(0.9, frame.lenU * 0.25);
  const ridgeX = frame.cx + frame.ux * frame.midU + frame.vx * frame.midV * (convex ? 0.04 : 0);
  const ridgeZ = frame.cz + frame.uz * frame.midU + frame.vz * frame.midV * (convex ? 0.04 : 0);
  roofGeos.push(
    buildOrientedBox(
      ridgeX,
      eaveY + ridgeH + 0.08,
      ridgeZ,
      frame.ux,
      frame.uz,
      ridgeLen,
      0.24,
      0.34,
      2.0,
      roofHex,
    ),
  );

  // Crisp dark timber fascia rim & subtle eave drip edge beneath overhanging eaves
  const fPos: number[] = [];
  const fNorm: number[] = [];
  const fUv: number[] = [];
  const fH = 0.22;
  for (let i = 0; i < n; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = -dz / len;
    const nz = dx / len;
    fPos.push(
      a.x, eaveY - fH, a.z,
      b.x, eaveY - fH, b.z,
      b.x, eaveY + 0.03, b.z,
      a.x, eaveY - fH, a.z,
      b.x, eaveY + 0.03, b.z,
      a.x, eaveY + 0.03, a.z,
    );
    for (let k = 0; k < 6; k++) fNorm.push(nx, 0, nz);
    fUv.push(0, 0, len / 2.2, 0, len / 2.2, 0.2, 0, 0, len / 2.2, 0.2, 0, 0.2);
  }
  const fascia = new THREE.BufferGeometry();
  fascia.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
  fascia.setAttribute('normal', new THREE.Float32BufferAttribute(fNorm, 3));
  fascia.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
  paintVertexColor(fascia, 0x5c3c24);
  timberGeos.push(fascia);
}

/**
 * Adds a true pitched gable roof with overhanging eaves, ridge cap, fascia rim,
 * AND triangular plaster gable end walls matched cleanly to the footprint frame.
 */
function appendGableRoof(
  pts: PtXZ[],
  frame: FootprintFrame,
  eaveY: number,
  ridgeH: number,
  overhangM: number,
  roofHex: number,
  wallHex: number,
  roofGeos: THREE.BufferGeometry[],
  wallGeos: THREE.BufferGeometry[],
  timberGeos: THREE.BufferGeometry[],
  isMetal = false,
): void {
  const halfU = frame.lenU * 0.5;
  const halfV = frame.lenV * 0.5;
  const ohU = halfU + overhangM;
  const ohV = halfV + overhangM;
  const cx = frame.cx + frame.ux * frame.midU + frame.vx * frame.midV;
  const cz = frame.cz + frame.uz * frame.midU + frame.vz * frame.midV;

  const p = (u: number, v: number, y: number): [number, number, number] => [
    cx + frame.ux * u + frame.vx * v,
    y,
    cz + frame.uz * u + frame.vz * v,
  ];

  // Two roof slopes
  const r0l = p(-ohU, -ohV, eaveY);
  const r1l = p(ohU, -ohV, eaveY);
  const r0r = p(-ohU, ohV, eaveY);
  const r1r = p(ohU, ohV, eaveY);
  const top0 = p(-ohU, 0, eaveY + ridgeH);
  const top1 = p(ohU, 0, eaveY + ridgeH);

  const uTile = (ohU * 2) / (isMetal ? 3.2 : 2.5);
  const slopeLen = Math.hypot(ohV, ridgeH) / (isMetal ? 3.2 : 2.1);

  const roof = new THREE.BufferGeometry();
  const rPos = [
    // -V slope
    ...r1l, ...r0l, ...top0, ...r1l, ...top0, ...top1,
    // +V slope
    ...r0r, ...r1r, ...top1, ...r0r, ...top1, ...top0,
  ];
  const rUv = [
    0, 0, uTile, 0, uTile, slopeLen, 0, 0, uTile, slopeLen, 0, slopeLen,
    0, 0, uTile, 0, uTile, slopeLen, 0, 0, uTile, slopeLen, 0, slopeLen,
  ];
  roof.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  roof.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
  roof.computeVertexNormals();
  paintVertexColor(roof, roofHex);
  roofGeos.push(roof);

  // Ridge cap beam
  roofGeos.push(
    buildOrientedBox(
      cx,
      eaveY + ridgeH + 0.08,
      cz,
      frame.ux,
      frame.uz,
      ohU * 2 + 0.14,
      0.22,
      isMetal ? 0.36 : 0.32,
      2.2,
      roofHex,
    ),
  );

  // Triangular plaster gable end walls (at -halfU and +halfU)
  if (pts.length >= 3) {
    const g0a = p(halfU, -halfV, eaveY);
    const g0b = p(halfU, halfV, eaveY);
    const g0c = p(halfU, 0, eaveY + ridgeH);
    const g1a = p(-halfU, halfV, eaveY);
    const g1b = p(-halfU, -halfV, eaveY);
    const g1c = p(-halfU, 0, eaveY + ridgeH);

    const gable = new THREE.BufferGeometry();
    gable.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([...g0a, ...g0c, ...g0b, ...g1a, ...g1c, ...g1b], 3),
    );
    gable.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute([0, 0.72, 0.5, 0.96, 1, 0.72, 0, 0.72, 0.5, 0.96, 1, 0.72], 2),
    );
    gable.computeVertexNormals();
    paintVertexColor(gable, wallHex);
    wallGeos.push(gable);
  }

  // Timber or steel fascia trim along the eaves
  const fColor = isMetal ? 0x454e56 : 0x5c3c24;
  for (const sv of [-ohV, ohV]) {
    timberGeos.push(
      buildOrientedBox(
        cx + frame.vx * sv,
        eaveY - 0.1,
        cz + frame.vz * sv,
        frame.ux,
        frame.uz,
        ohU * 2,
        0.22,
        0.16,
        2.4,
        fColor,
      ),
    );
  }
}

/** Gentle monopitch shed roof for industrial / port godowns. */
function appendShedRoof(
  frame: FootprintFrame,
  eaveY: number,
  slopeH: number,
  overhangM: number,
  roofHex: number,
  metalRoofGeos: THREE.BufferGeometry[],
  wallGeos: THREE.BufferGeometry[],
  wallHex: number,
): void {
  const ohU = frame.lenU * 0.5 + overhangM;
  const ohV = frame.lenV * 0.5 + overhangM;
  const halfU = frame.lenU * 0.5;
  const halfV = frame.lenV * 0.5;
  const cx = frame.cx + frame.ux * frame.midU + frame.vx * frame.midV;
  const cz = frame.cz + frame.uz * frame.midU + frame.vz * frame.midV;
  const p = (u: number, v: number, y: number): [number, number, number] => [
    cx + frame.ux * u + frame.vx * v,
    y,
    cz + frame.uz * u + frame.vz * v,
  ];
  const a = p(-ohU, -ohV, eaveY + slopeH);
  const b = p(ohU, -ohV, eaveY + slopeH);
  const c = p(ohU, ohV, eaveY);
  const d = p(-ohU, ohV, eaveY);

  const uTile = (ohU * 2) / 3.0;
  const vTile = Math.hypot(ohV * 2, slopeH) / 3.0;

  const roof = new THREE.BufferGeometry();
  roof.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...d, ...c, ...a, ...c, ...b], 3));
  roof.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, vTile, uTile, vTile, 0, 0, uTile, vTile, uTile, 0], 2));
  roof.computeVertexNormals();
  paintVertexColor(roof, roofHex);
  metalRoofGeos.push(roof);

  // Fill triangular wedges on side walls & rear high lip
  const sA = p(-halfU, -halfV, eaveY);
  const sB = p(-halfU, -halfV, eaveY + slopeH);
  const sC = p(-halfU, halfV, eaveY);
  const tA = p(halfU, halfV, eaveY);
  const tB = p(halfU, -halfV, eaveY + slopeH);
  const tC = p(halfU, -halfV, eaveY);
  const wedge = new THREE.BufferGeometry();
  wedge.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([...sA, ...sC, ...sB, ...tA, ...tC, ...tB], 3),
  );
  wedge.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0.8, 0.4, 0.8, 0, 0.96, 0, 0.8, 0.4, 0.8, 0.4, 0.96], 2));
  wedge.computeVertexNormals();
  paintVertexColor(wedge, wallHex);
  wallGeos.push(wedge);

  // High rear strip
  const rA = p(-halfU, -halfV, eaveY);
  const rB = p(halfU, -halfV, eaveY);
  const rC = p(halfU, -halfV, eaveY + slopeH);
  const rD = p(-halfU, -halfV, eaveY + slopeH);
  const rear = new THREE.BufferGeometry();
  rear.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([...rB, ...rA, ...rD, ...rB, ...rD, ...rC], 3),
  );
  rear.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0.8, 1, 0.8, 1, 0.95, 0, 0.8, 1, 0.95, 0, 0.95], 2));
  rear.computeVertexNormals();
  paintVertexColor(rear, wallHex);
  wallGeos.push(rear);
}

/** Flat concrete slab + perimeter parapet wall (+ optional penthouse stair bulkhead). */
function appendFlatRoofWithParapet(
  pts: PtXZ[],
  frame: FootprintFrame,
  roofY: number,
  seed: number,
  addBulkhead: boolean,
  slabHex: number,
  parapetHex: number,
  concreteGeos: THREE.BufferGeometry[],
): void {
  concreteGeos.push(buildFlatSlabGeo(pts, roofY, 6.0, slabHex));
  const ph = 0.95;
  const pt = 0.34;
  const edges = computeEdgeInfos(pts);
  for (const e of edges) {
    if (e.len < 0.7) continue;
    const mx = (e.a.x + e.b.x) * 0.5 - e.nx * pt * 0.42;
    const mz = (e.a.z + e.b.z) * 0.5 - e.nz * pt * 0.42;
    concreteGeos.push(buildOrientedBox(mx, roofY + ph * 0.5, mz, e.tx, e.tz, e.len + pt * 0.4, ph, pt, 4.0, parapetHex));
  }

  if (addBulkhead && frame.lenU > 5.5 && frame.lenV > 4.5) {
    const bx = frame.cx + frame.ux * (frame.midU + (hashSeed(seed * 2.7) - 0.5) * frame.lenU * 0.25);
    const bz = frame.cz + frame.uz * (frame.midU + (hashSeed(seed * 2.7) - 0.5) * frame.lenU * 0.25);
    if (pointInRing(bx, bz, pts) && minEdgeDist(bx, bz, pts) > 1.65) {
      const bw = Math.min(3.4, Math.max(2.1, frame.lenU * 0.2));
      const bd = Math.min(3.0, Math.max(1.9, frame.lenV * 0.22));
      const bh = 2.35;
      concreteGeos.push(buildOrientedBox(bx, roofY + bh * 0.5, bz, frame.ux, frame.uz, bw, bh, bd, 4.0, parapetHex));
      // Slight bulkhead roof drip lip
      concreteGeos.push(buildOrientedBox(bx, roofY + bh + 0.08, bz, frame.ux, frame.uz, bw + 0.35, 0.16, bd + 0.35, 4.0, 0xb8bec4));
    }
  }
}

/** Authentic Goan front verandah / balcão porch canopy + columns + laterite steps. */
function appendBalcaoPorch(
  edges: EdgeInfo[],
  baseBottom: number,
  groundY: number,
  isVilla: boolean,
  roofHex: number,
  lateriteGeos: THREE.BufferGeometry[],
  roofGeos: THREE.BufferGeometry[],
  trimGeos: THREE.BufferGeometry[],
  timberGeos: THREE.BufferGeometry[],
): void {
  if (edges.length === 0) return;
  let best = edges[0];
  for (const e of edges) {
    if (e.len > best.len) best = e;
  }
  const minLen = isVilla ? 4.4 : 3.0;
  if (best.len < minLen) return;

  const porchW = isVilla ? Math.min(best.len * 0.56, 5.4) : Math.min(best.len * 0.48, 3.0);
  const porchD = isVilla ? 1.85 : 1.25;
  const deckTopY = groundY + (isVilla ? 0.68 : 0.45);
  const eaveH = isVilla ? 3.55 : 2.95;

  const mx = (best.a.x + best.b.x) * 0.5;
  const mz = (best.a.z + best.b.z) * 0.5;
  const px = mx + best.nx * (porchD * 0.5);
  const pz = mz + best.nz * (porchD * 0.5);

  // Laterite porch plinth anchored deeply below ground
  const plinthH = deckTopY - baseBottom;
  lateriteGeos.push(buildOrientedBox(px, baseBottom + plinthH * 0.5, pz, best.tx, best.tz, porchW, plinthH, porchD, 3.2, 0x9b4f39));

  // Front entry step
  const stepX = mx + best.nx * (porchD + 0.34);
  const stepZ = mz + best.nz * (porchD + 0.34);
  lateriteGeos.push(
    buildOrientedBox(stepX, baseBottom + (groundY + 0.24 - baseBottom) * 0.5, stepZ, best.tx, best.tz, porchW * 0.46, groundY + 0.24 - baseBottom, 0.72, 3.0, 0x8e4733),
  );

  // Flanking columns + cozy balcão seat benches on villas
  const colOff = porchW * 0.41;
  const colTop = groundY + eaveH - 0.14;
  const colH = Math.max(1.2, colTop - deckTopY);
  for (const side of [-1, 1]) {
    const cx = mx + best.tx * colOff * side + best.nx * (porchD - 0.2);
    const cz = mz + best.tz * colOff * side + best.nz * (porchD - 0.2);
    const col = new THREE.CylinderGeometry(isVilla ? 0.13 : 0.1, isVilla ? 0.15 : 0.11, colH, 8);
    col.translate(cx, deckTopY + colH * 0.5, cz);
    applyBoxUVs(col, 2.0);
    paintVertexColor(col, 0xf6f3eb);
    trimGeos.push(col);

    if (isVilla) {
      // Classic Goan balcão stone seating bench wing
      const bx = mx + best.tx * (porchW * 0.29) * side + best.nx * (porchD - 0.28);
      const bz = mz + best.tz * (porchW * 0.29) * side + best.nz * (porchD - 0.28);
      trimGeos.push(buildOrientedBox(bx, deckTopY + 0.28, bz, best.tx, best.tz, porchW * 0.3, 0.56, 0.38, 2.0, 0xf1ece0));
    }
  }

  // Sloped terracotta porch roof canopy leaning down away from facade
  const hiY = groundY + eaveH + (isVilla ? 0.75 : 0.58);
  const loY = groundY + eaveH - 0.08;
  const hw = porchW * 0.5 + 0.32;
  const outerD = porchD + 0.36;
  const pt = (u: number, n: number, y: number): [number, number, number] => [
    mx + best.tx * u + best.nx * n,
    y,
    mz + best.tz * u + best.nz * n,
  ];
  const a = pt(-hw, -0.05, hiY);
  const b = pt(hw, -0.05, hiY);
  const c = pt(hw, outerD, loY);
  const d = pt(-hw, outerD, loY);
  const canopy = new THREE.BufferGeometry();
  canopy.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...d, ...c, ...a, ...c, ...b], 3));
  canopy.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, hw / 1.4, 1, 0, 0, hw / 1.4, 1, hw / 1.4, 0], 2));
  canopy.computeVertexNormals();
  paintVertexColor(canopy, roofHex);
  roofGeos.push(canopy);

  // Dark timber front eave beam
  timberGeos.push(
    buildOrientedBox(
      mx + best.nx * outerD,
      loY - 0.08,
      mz + best.nz * outerD,
      best.tx,
      best.tz,
      hw * 2,
      0.16,
      0.14,
      2.2,
      0x5c3c24,
    ),
  );
}

/** Colorful projecting bazaar awning canopy on commercial shophouses. */
function appendShopAwning(
  edges: EdgeInfo[],
  groundY: number,
  seed: number,
  awningGeos: THREE.BufferGeometry[],
): void {
  if (edges.length === 0) return;
  let best = edges[0];
  for (const e of edges) {
    if (e.len > best.len) best = e;
  }
  if (best.len < 4.2) return;

  const awW = Math.min(best.len * 0.86, 12.0);
  const awD = 1.45;
  const hiY = groundY + 3.55;
  const loY = groundY + 2.82;
  const mx = (best.a.x + best.b.x) * 0.5;
  const mz = (best.a.z + best.b.z) * 0.5;
  const hw = awW * 0.5;
  const hex = AWNING_PALETTE[Math.floor(hashSeed(seed * 7.3) * AWNING_PALETTE.length)];

  const pt = (u: number, n: number, y: number): [number, number, number] => [
    mx + best.tx * u + best.nx * n,
    y,
    mz + best.tz * u + best.nz * n,
  ];
  const a = pt(-hw, -0.02, hiY);
  const b = pt(hw, -0.02, hiY);
  const c = pt(hw, awD, loY);
  const d = pt(-hw, awD, loY);
  const e = pt(-hw, awD, loY - 0.34);
  const f = pt(hw, awD, loY - 0.34);

  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [...a, ...d, ...c, ...a, ...c, ...b, ...d, ...e, ...f, ...d, ...f, ...c],
      3,
    ),
  );
  const tiles = awW / 1.8;
  g.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 0, 1, tiles, 1, 0, 0, tiles, 1, tiles, 0, 0, 0.72, 0, 1, tiles, 1, 0, 0.72, tiles, 1, tiles, 0.72], 2),
  );
  g.computeVertexNormals();
  paintVertexColor(g, hex);
  awningGeos.push(g);
}

/** Goan village whitewashed stepped baroque chapel gable + cross + trim strips. */
function appendChapelBaroqueFront(
  frame: FootprintFrame,
  groundY: number,
  eaveY: number,
  ridgeH: number,
  trimHex: number,
  chapelWallGeos: THREE.BufferGeometry[],
  trimGeos: THREE.BufferGeometry[],
  lampGlowGeos: THREE.BufferGeometry[],
): void {
  const halfU = frame.lenU * 0.5;
  const facadeW = Math.min(frame.lenV, 11.5);
  const hw = facadeW * 0.5;
  const gableBaseY = eaveY - 0.25;
  const gablePeakH = Math.max(4.4, ridgeH + 2.8);

  // Iconic stepped/volute Goan baroque pediment silhouette
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(hw, 1.35);
  s.quadraticCurveTo(hw * 0.85, 1.85, hw * 0.62, 2.05);
  s.lineTo(hw * 0.58, gablePeakH * 0.55);
  s.quadraticCurveTo(hw * 0.34, gablePeakH * 0.72, hw * 0.22, gablePeakH * 0.84);
  s.lineTo(0, gablePeakH);
  s.lineTo(-hw * 0.22, gablePeakH * 0.84);
  s.quadraticCurveTo(-hw * 0.34, gablePeakH * 0.72, -hw * 0.58, gablePeakH * 0.55);
  s.lineTo(-hw * 0.62, 2.05);
  s.quadraticCurveTo(-hw * 0.85, 1.85, -hw, 1.35);
  s.closePath();

  const gableGeo = new THREE.ExtrudeGeometry(s, { depth: 0.72, bevelEnabled: false, curveSegments: 8 });
  gableGeo.translate(0, 0, -0.36);
  applyBoxUVs(gableGeo, 4.0);
  // Local shape is in XY; rotate so +X aligns with frame.v and face normal +Z aligns with +u
  const rotY = Math.atan2(frame.ux, frame.uz);
  gableGeo.rotateY(rotY);
  const fx = frame.cx + frame.ux * (frame.midU + halfU - 0.1);
  const fz = frame.cz + frame.uz * (frame.midU + halfU - 0.1);
  gableGeo.translate(fx, gableBaseY, fz);
  paintVertexColor(gableGeo, 0xf8f6f1);
  chapelWallGeos.push(gableGeo);

  const p = (du: number, dv: number, y: number): [number, number, number] => [
    fx + frame.ux * du + frame.vx * dv,
    y,
    fz + frame.uz * du + frame.vz * dv,
  ];

  // Cerulean blue or crimson horizontal cornice bands + pilasters across the whitewashed facade
  const trimBandH = 0.34;
  for (const ty of [eaveY, gableBaseY + 2.05]) {
    const bandW = ty > eaveY + 0.5 ? facadeW * 0.62 : facadeW + 0.32;
    const [bx, by, bz] = p(0.32, 0, ty);
    trimGeos.push(buildOrientedBox(bx, by, bz, frame.vx, frame.vz, bandW, trimBandH, 0.24, 2.0, trimHex));
  }
  const bodyH = Math.max(2.0, eaveY - groundY);
  for (const sv of [-hw + 0.28, -hw * 0.34, hw * 0.34, hw - 0.28]) {
    const [px, py, pz] = p(0.32, sv, groundY + bodyH * 0.5);
    trimGeos.push(buildOrientedBox(px, py, pz, frame.vx, frame.vz, 0.28, bodyH, 0.22, 2.0, trimHex));
  }

  // Twin miniature corner bell-turret pinnacles
  for (const sv of [-hw * 0.92, hw * 0.92]) {
    const [tx, ty, tz] = p(0.05, sv, gableBaseY + 2.05);
    const pin = new THREE.CylinderGeometry(0.14, 0.28, 1.35, 6);
    pin.translate(tx, ty, tz);
    applyBoxUVs(pin, 2.0);
    paintVertexColor(pin, trimHex);
    trimGeos.push(pin);
  }

  // Subtle glowing rose window / oculus medallion above the arched portal
  const [rx, ry, rz] = p(0.41, 0, Math.min(eaveY + 1.35, gableBaseY + 1.65));
  const rose = new THREE.CylinderGeometry(0.56, 0.56, 0.14, 12);
  rose.rotateX(Math.PI / 2);
  rose.rotateY(rotY);
  rose.translate(rx, ry, rz);
  paintVertexColor(rose, 0xffd27e);
  lampGlowGeos.push(rose);

  // Delicate gold/white cross crowning the stepped baroque apex
  const crossBaseY = gableBaseY + gablePeakH;
  const [cx, cy, cz] = p(0.08, 0, crossBaseY + 1.15);
  trimGeos.push(buildOrientedBox(cx, cy, cz, frame.vx, frame.vz, 0.14, 2.3, 0.14, 1.0, 0xe8bd52));
  trimGeos.push(buildOrientedBox(cx, crossBaseY + 1.55, cz, frame.vx, frame.vz, 1.25, 0.14, 0.14, 1.0, 0xe8bd52));
}

/** Authentic Goan temple tiered octagonal dome shikhara + iconic deepstambh lamp tower. */
function appendTempleShikharaAndDeepstambh(
  frame: FootprintFrame,
  baseBottom: number,
  groundY: number,
  eaveY: number,
  area: number,
  isPonda: boolean,
  wallHex: number,
  templeWallGeos: THREE.BufferGeometry[],
  roofGeos: THREE.BufferGeometry[],
  lateriteGeos: THREE.BufferGeometry[],
  trimGeos: THREE.BufferGeometry[],
  lampGlowGeos: THREE.BufferGeometry[],
): void {
  // Shikhara centered over rear sanctuary half
  const su = frame.midU - frame.lenU * 0.18;
  const sx = frame.cx + frame.ux * su + frame.vx * frame.midV;
  const sz = frame.cz + frame.uz * su + frame.vz * frame.midV;
  const baseR = Math.max(1.8, Math.min(4.6, Math.min(frame.lenU, frame.lenV) * 0.34));

  // Tier 1 octagonal sanctuary drum
  const t1H = 2.6;
  const d1 = new THREE.CylinderGeometry(baseR * 0.88, baseR, t1H, 8);
  d1.translate(sx, eaveY + t1H * 0.5, sz);
  applyBoxUVs(d1, 3.0);
  paintVertexColor(d1, wallHex);
  templeWallGeos.push(d1);

  const r1 = new THREE.CylinderGeometry(baseR * 1.04, baseR * 0.96, 0.42, 8);
  r1.translate(sx, eaveY + t1H, sz);
  applyBoxUVs(r1, 2.2);
  paintVertexColor(r1, 0xbc5638);
  roofGeos.push(r1);

  // Tier 2 tapered octagonal drum
  const t2Y = eaveY + t1H + 0.2;
  const t2H = 2.1;
  const d2 = new THREE.CylinderGeometry(baseR * 0.68, baseR * 0.78, t2H, 8);
  d2.translate(sx, t2Y + t2H * 0.5, sz);
  applyBoxUVs(d2, 2.8);
  paintVertexColor(d2, 0xf6f0e4);
  trimGeos.push(d2);

  const r2 = new THREE.CylinderGeometry(baseR * 0.86, baseR * 0.74, 0.38, 8);
  r2.translate(sx, t2Y + t2H, sz);
  applyBoxUVs(r2, 2.0);
  paintVertexColor(r2, 0xbc5638);
  roofGeos.push(r2);

  // Classic Goan white-and-terracotta tulip/bell dome (Lathe profile)
  const domeY = t2Y + t2H + 0.15;
  const domeH = baseR * 1.35;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.01, domeH),
    new THREE.Vector2(baseR * 0.14, domeH * 0.88),
    new THREE.Vector2(baseR * 0.46, domeH * 0.65),
    new THREE.Vector2(baseR * 0.64, domeH * 0.36),
    new THREE.Vector2(baseR * 0.58, domeH * 0.1),
    new THREE.Vector2(baseR * 0.65, 0),
  ];
  const dome = new THREE.LatheGeometry(pts, 10);
  dome.translate(sx, domeY, sz);
  applyBoxUVs(dome, 2.5);
  paintVertexColor(dome, 0xf7f2e8);
  trimGeos.push(dome);

  // Golden kalasha finial spire
  const fin = new THREE.ConeGeometry(baseR * 0.16, 1.85, 8);
  fin.translate(sx, domeY + domeH + 0.85, sz);
  paintVertexColor(fin, 0xe8ba46);
  trimGeos.push(fin);

  // Iconic tall white-and-terracotta octagonal Goan deepstambh (lamp tower) beside larger/Ponda temples!
  if (area >= 120 || isPonda) {
    const du = frame.midU + frame.lenU * 0.5 + 4.4;
    const dv = frame.midV + frame.lenV * 0.24;
    const dx = frame.cx + frame.ux * du + frame.vx * dv;
    const dz = frame.cz + frame.uz * du + frame.vz * dv;
    const plinthTop = groundY + 1.5;
    const plinthH = plinthTop - baseBottom;
    const pBase = new THREE.CylinderGeometry(1.55, 1.78, plinthH, 8);
    pBase.translate(dx, baseBottom + plinthH * 0.5, dz);
    applyBoxUVs(pBase, 2.5);
    paintVertexColor(pBase, 0x9b4f39);
    lateriteGeos.push(pBase);

    const tiers = isPonda ? 6 : 5;
    let curY = plinthTop;
    let curR = 1.25;
    for (let t = 0; t < tiers; t++) {
      const th = isPonda ? 1.85 : 1.55;
      const nextR = curR * 0.89;
      const shaft = new THREE.CylinderGeometry(nextR, curR, th, 8);
      shaft.translate(dx, curY + th * 0.5, dz);
      applyBoxUVs(shaft, 2.0);
      paintVertexColor(shaft, 0xf7f4ed);
      trimGeos.push(shaft);

      // Terracotta projecting lamp-bracket cornice ring
      const ring = new THREE.CylinderGeometry(nextR + 0.34, nextR + 0.12, 0.26, 8);
      ring.translate(dx, curY + th, dz);
      applyBoxUVs(ring, 1.8);
      paintVertexColor(ring, 0xb85234);
      roofGeos.push(ring);

      // Tiny warm evening oil-lamp ring
      const glow = new THREE.CylinderGeometry(nextR + 0.26, nextR + 0.26, 0.08, 8);
      glow.translate(dx, curY + th + 0.15, dz);
      paintVertexColor(glow, 0xffbe55);
      lampGlowGeos.push(glow);

      curY += th + 0.16;
      curR = nextR;
    }

    // Miniature dome crown & brass finial
    const crown = new THREE.SphereGeometry(curR * 0.95, 8, 6);
    crown.scale(1, 1.15, 1);
    crown.translate(dx, curY + curR * 0.72, dz);
    paintVertexColor(crown, 0xf7f2e8);
    trimGeos.push(crown);

    const cap = new THREE.ConeGeometry(0.18, 1.15, 6);
    cap.translate(dx, curY + curR * 1.65 + 0.45, dz);
    paintVertexColor(cap, 0xe8ba46);
    trimGeos.push(cap);
  }
}

/* -------------------------------------------------------------------------- */
/*  High-Resolution Procedural Canvas Textures (Zero wood_*.jpg 403s!)        */
/* -------------------------------------------------------------------------- */

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finalizeTex(
  canvas: HTMLCanvasElement,
  isColor = true,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintPlasterNoise(ctx: CanvasRenderingContext2D, w: number, h: number, baseHex: string, seed: number): void {
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 3200; i++) {
    const x = hashSeed(seed + i * 1.13) * w;
    const y = hashSeed(seed + i * 2.71) * h;
    const a = 0.03 + hashSeed(seed + i * 4.3) * 0.06;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${a})` : `rgba(70,62,52,${a})`;
    ctx.fillRect(x, y, 4 + (i % 7), 2 + (i % 10));
  }
}

/** Villa facade: neutral limewash plaster tinted by vertexColors + arched oyster-shell shutters + warm lit emissive. */
function makeVillaFacadeTexs(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(512, 512);
  const [ec, ectx] = makeCanvas(512, 512);
  paintPlasterNoise(ctx, 512, 512, '#eeebe3', 101);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 512, 512);

  // Horizontal heritage cornice bands
  for (const fy of [0, 248, 258, 496]) {
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillRect(0, fy, 512, 9);
    ctx.fillStyle = 'rgba(60,52,44,0.24)';
    ctx.fillRect(0, fy + 9, 512, 5);
  }
  const cols = [64, 192, 320, 448];
  const rows = [28, 282];
  const lit = [
    [true, false, true, false],
    [false, true, false, true],
  ];
  rows.forEach((ry, ri) => {
    cols.forEach((cx, ci) => {
      const w = 48;
      const h = 132;
      const x = cx - w * 0.5;
      const y = ry + 34;
      const ar = w * 0.5;
      // White carved architrave
      ctx.fillStyle = '#f8f5ee';
      ctx.beginPath();
      ctx.arc(cx, y + ar, ar + 8, Math.PI, 0, false);
      ctx.lineTo(x + w + 8, y + h + 8);
      ctx.lineTo(x - 8, y + h + 8);
      ctx.closePath();
      ctx.fill();
      // Deep dark interior opening
      ctx.fillStyle = '#1f2630';
      ctx.beginPath();
      ctx.arc(cx, y + ar, ar, Math.PI, 0, false);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();
      // Subtle glass sheen
      ctx.fillStyle = 'rgba(135,168,195,0.22)';
      ctx.fillRect(x + 4, y + ar, w - 8, h - ar - 4);
      // Folded louvered shutters
      ctx.fillStyle = (ci + ri) % 2 === 0 ? '#2b4a42' : '#2c4154';
      ctx.fillRect(x - 19, y + ar - 2, 16, h - ar + 4);
      ctx.fillRect(x + w + 3, y + ar - 2, 16, h - ar + 4);
      ctx.strokeStyle = 'rgba(16,18,20,0.45)';
      ctx.lineWidth = 2;
      for (let sy = y + ar + 6; sy < y + h; sy += 8) {
        ctx.beginPath();
        ctx.moveTo(x - 18, sy);
        ctx.lineTo(x - 4, sy);
        ctx.moveTo(x + w + 4, sy);
        ctx.lineTo(x + w + 18, sy);
        ctx.stroke();
      }
      // Window mullions
      ctx.fillStyle = '#ede9df';
      ctx.fillRect(cx - 2, y + 4, 4, h - 4);
      ctx.fillRect(x, y + ar + 36, w, 4);
      ctx.fillRect(x, y + ar + 74, w, 4);

      if (lit[ri][ci]) {
        const g = ectx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, '#ffd88f');
        g.addColorStop(0.55, '#ffb14a');
        g.addColorStop(1, '#c46c20');
        ectx.fillStyle = g;
        ectx.beginPath();
        ectx.arc(cx, y + ar, ar - 2, Math.PI, 0, false);
        ectx.lineTo(x + w - 3, y + h - 3);
        ectx.lineTo(x + 3, y + h - 3);
        ectx.closePath();
        ectx.fill();
      }
    });
  });

  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Cottage facade: simpler Goan village whitewash with compact shuttered windows. */
function makeCottageFacadeTexs(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(512, 256);
  const [ec, ectx] = makeCanvas(512, 256);
  paintPlasterNoise(ctx, 512, 256, '#f2efe8', 202);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 512, 256);

  // Subtle eaves shadow at top
  const eaveGrad = ctx.createLinearGradient(0, 0, 0, 38);
  eaveGrad.addColorStop(0, 'rgba(38,30,22,0.28)');
  eaveGrad.addColorStop(1, 'rgba(38,30,22,0)');
  ctx.fillStyle = eaveGrad;
  ctx.fillRect(0, 0, 512, 38);

  const bays = [86, 256, 426];
  bays.forEach((cx, i) => {
    const isDoor = i === 1;
    const w = isDoor ? 58 : 48;
    const h = isDoor ? 148 : 88;
    const x = cx - w * 0.5;
    const y = isDoor ? 104 : 88;
    ctx.fillStyle = '#f8f6f2';
    ctx.fillRect(x - 7, y - 7, w + 14, h + 14);
    ctx.fillStyle = isDoor ? '#4f3322' : '#1e2a33';
    ctx.fillRect(x, y, w, h);
    if (!isDoor) {
      ctx.fillStyle = '#2d6358';
      ctx.fillRect(x - 16, y, 13, h);
      ctx.fillRect(x + w + 3, y, 13, h);
      ctx.fillStyle = '#ece8de';
      ctx.fillRect(cx - 2, y, 4, h);
      ctx.fillRect(x, y + h * 0.5 - 2, w, 4);
      if (i === 0) {
        ectx.fillStyle = '#ffb856';
        ectx.fillRect(x + 3, y + 3, w - 6, h - 6);
      }
    } else {
      ctx.fillStyle = '#332016';
      ctx.fillRect(x + 8, y + 12, w - 16, 48);
      ctx.fillRect(x + 8, y + 72, w - 16, 58);
      ectx.fillStyle = '#ffcb74';
      ectx.fillRect(x + 12, y + 16, w - 24, 24);
    }
  });

  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Modern Goan G+3..G+7 apartment facade: crisp horizontal balcony window bands + railings. */
function makeApartmentFacadeTexs(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(512, 512);
  const [ec, ectx] = makeCanvas(512, 512);
  paintPlasterNoise(ctx, 512, 512, '#ebe8e2', 303);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 512, 512);

  // 4 floors inside 512px (~12.8m tile => 3.2m per floor)
  const floorH = 128;
  for (let f = 0; f < 4; f++) {
    const fy = f * floorH;
    // Floor slab drip shadow & white concrete band
    ctx.fillStyle = '#f6f4ef';
    ctx.fillRect(0, fy, 512, 14);
    ctx.fillStyle = 'rgba(42,46,52,0.22)';
    ctx.fillRect(0, fy + 14, 512, 6);

    for (let b = 0; b < 3; b++) {
      const bx = b * 170 + 18;
      const bw = 134;
      const wy = fy + 26;
      const wh = 68;
      // Recessed balcony darkness
      ctx.fillStyle = '#252d36';
      ctx.fillRect(bx, wy, bw, wh);
      // Tinted sliding glass panes
      ctx.fillStyle = 'rgba(130,170,198,0.28)';
      ctx.fillRect(bx + 8, wy + 6, bw * 0.44, wh - 8);
      ctx.fillRect(bx + bw * 0.52, wy + 6, bw * 0.42, wh - 8);
      // Balcony concrete knee-wall & glass/steel railing
      ctx.fillStyle = '#e2dfd7';
      ctx.fillRect(bx - 4, wy + wh - 12, bw + 8, 24);
      ctx.fillStyle = '#333b44';
      ctx.fillRect(bx - 2, wy + wh - 18, bw + 4, 4);
      for (let rx = bx + 6; rx < bx + bw; rx += 16) {
        ctx.fillRect(rx, wy + wh - 18, 2, 18);
      }

      // Scattered warm lit apartments at sunset/night
      if (hashSeed(f * 19.3 + b * 31.7 + 7) > 0.52) {
        const g = ectx.createLinearGradient(0, wy, 0, wy + wh - 10);
        g.addColorStop(0, '#ffd994');
        g.addColorStop(1, '#e89d3e');
        ectx.fillStyle = g;
        ectx.fillRect(bx + 10, wy + 8, bw - 20, wh - 22);
      }
    }
  }

  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Commercial bazaar shophouse: bottom 34% retail glass & shutters, upper bands neat windows. */
function makeCommercialFacadeTexs(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(512, 512);
  const [ec, ectx] = makeCanvas(512, 512);
  paintPlasterNoise(ctx, 512, 512, '#ece8e0', 404);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 512, 512);

  // Upper floor bands (y = 0..338 => UV v = 0.34..1.0)
  for (let f = 0; f < 2; f++) {
    const fy = f * 168;
    ctx.fillStyle = '#f5f2ec';
    ctx.fillRect(0, fy, 512, 12);
    ctx.fillStyle = 'rgba(40,42,48,0.18)';
    ctx.fillRect(0, fy + 12, 512, 6);
    for (let b = 0; b < 4; b++) {
      const bx = 26 + b * 124;
      const bw = 78;
      const by = fy + 40;
      const bh = 90;
      ctx.fillStyle = '#f7f5f0';
      ctx.fillRect(bx - 6, by - 6, bw + 12, bh + 12);
      ctx.fillStyle = '#202b36';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = 'rgba(130,165,190,0.28)';
      ctx.fillRect(bx + 4, by + 4, bw - 8, bh - 8);
      ctx.fillStyle = '#eae6dc';
      ctx.fillRect(bx + bw * 0.5 - 2, by, 4, bh);
      if (hashSeed(f * 13 + b * 23) > 0.45) {
        ectx.fillStyle = '#ffcf78';
        ectx.fillRect(bx + 5, by + 5, bw - 10, bh - 10);
      }
    }
  }

  // Ground retail strip (y = 340..512 => UV v = 0..0.34)
  ctx.fillStyle = '#383d42';
  ctx.fillRect(0, 336, 512, 176);
  for (let s = 0; s < 3; s++) {
    const sx = 14 + s * 166;
    const sw = 150;
    // Signboard strip
    ctx.fillStyle = s === 0 ? '#9c2d2a' : s === 1 ? '#1e5b8c' : '#1e6e4a';
    ctx.fillRect(sx, 344, sw, 26);
    ctx.fillStyle = 'rgba(255,248,230,0.85)';
    ctx.fillRect(sx + 16, 353, sw - 32, 8);
    // Warm shopfront glass bay
    ctx.fillStyle = s === 2 ? '#59636c' : '#26323c';
    ctx.fillRect(sx + 4, 378, sw - 8, 128);
    if (s !== 2) {
      ectx.fillStyle = '#ffdf9a';
      ectx.fillRect(sx + 8, 382, sw - 16, 118);
      // Shop counter hint
      ctx.fillStyle = 'rgba(220,185,120,0.32)';
      ctx.fillRect(sx + 8, 382, sw - 16, 118);
    } else {
      // Closed corrugated metal roll-up shutter
      ctx.fillStyle = 'rgba(20,24,28,0.45)';
      for (let ry = 384; ry < 504; ry += 10) {
        ctx.fillRect(sx + 4, ry, sw - 8, 3);
      }
    }
  }

  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Coastal resort facade: crisp plaster with wide sliding glass terrace openings & teak rail hints. */
function makeResortFacadeTexs(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(512, 512);
  const [ec, ectx] = makeCanvas(512, 512);
  paintPlasterNoise(ctx, 512, 512, '#f5f2eb', 505);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 512, 512);

  for (let f = 0; f < 3; f++) {
    const fy = Math.floor((f * 512) / 3);
    const fh = 170;
    ctx.fillStyle = '#fbf9f4';
    ctx.fillRect(0, fy, 512, 16);
    ctx.fillStyle = 'rgba(35,38,40,0.16)';
    ctx.fillRect(0, fy + 16, 512, 8);
    for (let b = 0; b < 2; b++) {
      const bx = 30 + b * 246;
      const bw = 206;
      const wy = fy + 34;
      const wh = fh - 50;
      ctx.fillStyle = '#1b2b34';
      ctx.fillRect(bx, wy, bw, wh);
      ctx.fillStyle = 'rgba(115,180,196,0.32)';
      ctx.fillRect(bx + 6, wy + 6, bw - 12, wh - 12);
      // Warm timber balcony slats
      ctx.fillStyle = '#6c482d';
      ctx.fillRect(bx - 6, wy + wh - 32, bw + 12, 6);
      ctx.fillRect(bx - 6, wy + wh - 8, bw + 12, 8);
      for (let rx = bx + 4; rx < bx + bw; rx += 14) {
        ctx.fillRect(rx, wy + wh - 30, 3, 24);
      }
      if (hashSeed(f * 29 + b * 17) > 0.35) {
        const g = ectx.createLinearGradient(0, wy, 0, wy + wh);
        g.addColorStop(0, '#ffe3a8');
        g.addColorStop(1, '#f0a642');
        ectx.fillStyle = g;
        ectx.fillRect(bx + 10, wy + 10, bw - 20, wh - 38);
      }
    }
  }

  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Industrial / port godown: ribbed corrugated siding + roll-up bay door markings + clerestory vents. */
function makeWarehouseFacadeTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#cfd3d6';
  ctx.fillRect(0, 0, 512, 256);
  for (let x = 0; x < 512; x += 8) {
    ctx.fillStyle = x % 16 === 0 ? 'rgba(255,255,255,0.2)' : 'rgba(30,36,42,0.12)';
    ctx.fillRect(x, 0, 4, 256);
  }
  // Upper ventilation louver strip
  ctx.fillStyle = '#2d3742';
  ctx.fillRect(16, 20, 480, 32);
  ctx.fillStyle = 'rgba(210,224,232,0.25)';
  for (let lx = 24; lx < 488; lx += 24) {
    ctx.fillRect(lx, 24, 14, 24);
  }
  // Two large steel roll-up cargo bay doors
  for (const dx of [64, 304]) {
    ctx.fillStyle = '#485460';
    ctx.fillRect(dx, 92, 144, 164);
    ctx.strokeStyle = 'rgba(20,24,28,0.48)';
    ctx.lineWidth = 3;
    for (let dy = 104; dy < 252; dy += 12) {
      ctx.beginPath();
      ctx.moveTo(dx + 4, dy);
      ctx.lineTo(dx + 140, dy);
      ctx.stroke();
    }
    // Safety yellow bay curb marker
    ctx.fillStyle = '#d9a426';
    ctx.fillRect(dx - 8, 224, 8, 32);
    ctx.fillRect(dx + 144, 224, 8, 32);
  }
  return finalizeTex(c, true);
}

/** Ribbed corrugated steel roof texture for godowns / port warehouses. */
function makeCorrugatedRoofTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#c4cbd0';
  ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 8) {
    const g = ctx.createLinearGradient(x, 0, x + 8, 0);
    g.addColorStop(0, 'rgba(30,36,42,0.34)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(30,36,42,0.34)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 8, 256);
  }
  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = 'rgba(28,32,38,0.22)';
    ctx.fillRect(0, y, 256, 3);
  }
  return finalizeTex(c, true);
}

/** Mangalorean clay roof tiles procedural diffuse (paired with CC0 terracotta_nor/rough). */
function makeTerracottaTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#b45a3d';
  ctx.fillRect(0, 0, 256, 256);
  for (let col = 0; col < 16; col++) {
    const x = col * 16;
    const g = ctx.createLinearGradient(x, 0, x + 16, 0);
    g.addColorStop(0, '#78301d');
    g.addColorStop(0.5, '#d67855');
    g.addColorStop(1, '#702c1b');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 16, 256);
  }
  for (let row = 0; row < 12; row++) {
    ctx.fillStyle = 'rgba(42,14,6,0.38)';
    ctx.fillRect(0, row * 21, 256, 3);
  }
  return finalizeTex(c, true);
}

/** Porous red Goan laterite masonry diffuse (paired with CC0 laterite_nor/rough). */
function makeLateriteTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#924833';
  ctx.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) {
    const off = (r % 2) * 32;
    for (let x = -32; x < 256; x += 64) {
      const rr = 128 + Math.floor(hashSeed(r * 13 + x * 0.7) * 34);
      const gg = 60 + Math.floor(hashSeed(r * 7 + x * 1.1) * 18);
      const bb = 40 + Math.floor(hashSeed(r * 3 + x * 1.7) * 14);
      ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
      ctx.fillRect(x + off + 2, r * 32 + 2, 60, 28);
    }
  }
  for (let i = 0; i < 1200; i++) {
    ctx.fillStyle = 'rgba(44,16,8,0.28)';
    ctx.fillRect(hashSeed(i * 3.1) * 256, hashSeed(i * 5.7) * 256, 3, 2);
  }
  return finalizeTex(c, true);
}

/** Crisp procedural weathered teak timber (avoids /textures/wood_*.jpg). */
function makeTimberTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#8b623f';
  ctx.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) {
    const y = r * 32;
    const tone = 118 + Math.floor(hashSeed(r * 11.3) * 28);
    ctx.fillStyle = `rgb(${tone},${Math.floor(tone * 0.72)},${Math.floor(tone * 0.48)})`;
    ctx.fillRect(0, y + 1, 256, 30);
    for (let g = 0; g < 10; g++) {
      ctx.fillStyle = 'rgba(54,32,16,0.16)';
      ctx.fillRect(0, y + 4 + g * 3, 256, 1);
    }
    ctx.fillStyle = 'rgba(32,18,8,0.45)';
    ctx.fillRect(0, y, 256, 2);
  }
  return finalizeTex(c, true);
}

/** Striped canvas awning diffuse (neutral white/tintable by vertexColors!). */
function makeAwningStripeTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = '#f8f6f0';
  ctx.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 32) {
    ctx.fillStyle = '#b4b4b4';
    ctx.fillRect(x, 0, 16, 128);
  }
  // Subtle lower seam band
  ctx.fillStyle = 'rgba(20,20,20,0.16)';
  ctx.fillRect(0, 114, 128, 14);
  return finalizeTex(c, true);
}

/** Pure chapel limewash facade with tall arched side windows. */
function makeChapelFacadeTex(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(256, 256);
  const [ec, ectx] = makeCanvas(256, 256);
  paintPlasterNoise(ctx, 256, 256, '#faf8f3', 606);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 256, 256);
  for (const cx of [64, 192]) {
    const ar = 22;
    const x = cx - ar;
    const y = 66;
    ctx.fillStyle = '#202935';
    ctx.beginPath();
    ctx.arc(cx, y + ar, ar, Math.PI, 0, false);
    ctx.lineTo(x + ar * 2, y + 120);
    ctx.lineTo(x, y + 120);
    ctx.closePath();
    ctx.fill();
    ectx.fillStyle = '#ffc972';
    ectx.beginPath();
    ectx.arc(cx, y + ar, ar - 3, Math.PI, 0, false);
    ectx.lineTo(x + ar * 2 - 3, y + 116);
    ectx.lineTo(x + 3, y + 116);
    ectx.closePath();
    ectx.fill();
  }
  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Goan temple colonnade wall texture with horizontal frieze mouldings. */
function makeTempleFacadeTex(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(256, 256);
  const [ec, ectx] = makeCanvas(256, 256);
  paintPlasterNoise(ctx, 256, 256, '#f4ede0', 707);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, 256, 256);
  // Decorative carved band across upper frieze
  ctx.fillStyle = 'rgba(182,82,48,0.45)';
  ctx.fillRect(0, 12, 256, 18);
  ctx.fillStyle = 'rgba(248,242,228,0.85)';
  ctx.fillRect(0, 32, 256, 8);
  for (const cx of [48, 128, 208]) {
    ctx.fillStyle = '#33221a';
    ctx.beginPath();
    ctx.arc(cx, 120, 20, Math.PI, 0, false);
    ctx.lineTo(cx + 20, 214);
    ctx.lineTo(cx - 20, 214);
    ctx.closePath();
    ctx.fill();
    ectx.fillStyle = '#ffbe55';
    ectx.fillRect(cx - 12, 130, 24, 62);
  }
  return { map: finalizeTex(c, true), emissive: finalizeTex(ec, true) };
}

/** Soft concrete diffuse fallback (paired with CC0 concrete_nor/rough). */
function makeConcreteTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  paintPlasterNoise(ctx, 256, 256, '#c8ccd0', 808);
  return finalizeTex(c, true);
}

/* -------------------------------------------------------------------------- */
/*  Instanced Asset Prototypes (Sintex Tanks, Solar Heaters, AC, Trees)       */
/* -------------------------------------------------------------------------- */

function buildSintexTankGeo(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.62, 0.62, 1.38, 10);
  body.translate(0, 0.69, 0);
  const rib1 = new THREE.CylinderGeometry(0.65, 0.65, 0.1, 10);
  rib1.translate(0, 0.42, 0);
  const rib2 = new THREE.CylinderGeometry(0.65, 0.65, 0.1, 10);
  rib2.translate(0, 0.94, 0);
  const lid = new THREE.CylinderGeometry(0.28, 0.34, 0.16, 8);
  lid.translate(0, 1.44, 0);
  return mergeGeoList([body, rib1, rib2, lid], false)!;
}

function buildSolarHeaterGeo(): THREE.BufferGeometry {
  // Deep blue angled collector panel + silver frame + cylindrical white insulated drum header
  const panel = new THREE.BoxGeometry(1.65, 0.08, 1.95);
  panel.rotateX(0.36);
  panel.translate(0, 0.56, 0);
  paintVertexColor(panel, 0x1b4c8e);

  const frame = new THREE.BoxGeometry(1.78, 0.05, 2.06);
  frame.rotateX(0.36);
  frame.translate(0, 0.53, 0);
  paintVertexColor(frame, 0xc8cfd6);

  const drum = new THREE.CylinderGeometry(0.24, 0.24, 1.75, 8);
  drum.rotateZ(Math.PI / 2);
  drum.translate(0, 1.02, -0.78);
  paintVertexColor(drum, 0xe8ecf0);

  const legL = new THREE.BoxGeometry(0.08, 0.95, 0.08);
  legL.translate(-0.7, 0.47, -0.76);
  paintVertexColor(legL, 0x7a828a);
  const legR = new THREE.BoxGeometry(0.08, 0.95, 0.08);
  legR.translate(0.7, 0.47, -0.76);
  paintVertexColor(legR, 0x7a828a);

  return mergeGeoList([panel, frame, drum, legL, legR], true)!;
}

function buildAcUnitGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(0.82, 0.54, 0.36);
  paintVertexColor(box, 0xe2dfd8);
  const fan = new THREE.CylinderGeometry(0.18, 0.18, 0.05, 8);
  fan.rotateX(Math.PI / 2);
  fan.translate(-0.14, 0, 0.18);
  paintVertexColor(fan, 0x3b424a);
  return mergeGeoList([box, fan], true)!;
}

function buildPalmTrunkGeo(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.5, 0),
    new THREE.Vector3(0.18, 2.2, 0.1),
    new THREE.Vector3(0.55, 5.2, 0.22),
    new THREE.Vector3(0.82, 8.2, 0.28),
  ]);
  const geo = new THREE.TubeGeometry(curve, 7, 0.22, 6, false);
  // Subtle taper from base to crown
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 8.2));
    const scale = 1.0 - t * 0.42;
    const cx = 0.82 * Math.pow(t, 1.3);
    const cz = 0.28 * Math.pow(t, 1.3);
    pos.setX(i, cx + (pos.getX(i) - cx) * scale);
    pos.setZ(i, cz + (pos.getZ(i) - cz) * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildPalmFrondCrownGeo(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const count = 7;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2;
    const len = 3.1 + (i % 2) * 0.45;
    const droop = i % 2 === 0 ? -0.9 : -1.35;
    const g = new THREE.BufferGeometry();
    const pos: number[] = [];
    const segs = 4;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const r0 = t0 * len;
      const r1 = t1 * len;
      const y0 = Math.sin(t0 * Math.PI * 0.72) * 1.15 + t0 * t0 * droop;
      const y1 = Math.sin(t1 * Math.PI * 0.72) * 1.15 + t1 * t1 * droop;
      const w0 = Math.sin(t0 * Math.PI) * 0.56 + 0.08;
      const w1 = Math.sin(t1 * Math.PI) * 0.56 + 0.04;
      pos.push(
        r0, y0, -w0, r1, y1, -w1, r1, y1, w1,
        r0, y0, -w0, r1, y1, w1, r0, y0, w0,
      );
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.rotateY(ang);
    g.translate(0.82, 8.15, 0.28);
    g.computeVertexNormals();
    fronds.push(g);
  }
  return mergeGeoList(fronds, false)!;
}

function buildRainTreeTrunkGeo(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.28, 0.44, 4.4, 6);
  trunk.translate(0, 1.7, 0);
  return trunk;
}

function buildRainTreeCrownGeo(): THREE.BufferGeometry {
  const main = new THREE.DodecahedronGeometry(3.2, 0);
  main.scale(1.28, 0.56, 1.18);
  main.translate(0, 4.5, 0);
  const lobe1 = new THREE.DodecahedronGeometry(2.1, 0);
  lobe1.scale(1.2, 0.6, 1.1);
  lobe1.translate(1.9, 4.2, 1.1);
  const lobe2 = new THREE.DodecahedronGeometry(2.0, 0);
  lobe2.scale(1.15, 0.58, 1.05);
  lobe2.translate(-1.8, 4.1, -0.9);
  return mergeGeoList([main, lobe1, lobe2], false)!;
}

/* -------------------------------------------------------------------------- */
/*  Compact Authentic Procedural Fallback Towns (All 10 Regions)              */
/* -------------------------------------------------------------------------- */

function makeRectRing(
  cxLon: number,
  cxLat: number,
  wM: number,
  dM: number,
  rotRad: number,
): Array<[number, number]> {
  const mPerDegLat = 110660;
  const mPerDegLon = 107240;
  const ca = Math.cos(rotRad);
  const sa = Math.sin(rotRad);
  const hw = wM * 0.5;
  const hd = dM * 0.5;
  const corners: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  const ring = corners.map(([lx, lz]): [number, number] => {
    const rx = lx * ca - lz * sa;
    const rz = lx * sa + lz * ca;
    return [cxLon + rx / mPerDegLon, cxLat + rz / mPerDegLat];
  });
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

interface FallbackTownSpec {
  id: string;
  label: string;
  lat: number;
  lon: number;
  rotDeg: number;
  cols: number;
  rows: number;
  spacingM: number;
  mix: BuildingType[];
  heroTemple?: boolean;
  heroChapel?: boolean;
}

const FALLBACK_SPECS: FallbackTownSpec[] = [
  {
    id: 'porvorim-betim',
    label: 'Porvorim & Betim',
    lat: 15.5205,
    lon: 73.8290,
    rotDeg: 18,
    cols: 6,
    rows: 5,
    spacingM: 32,
    mix: ['apartment', 'commercial', 'villa', 'apartment', 'cottage', 'commercial'],
    heroChapel: true,
  },
  {
    id: 'mapusa',
    label: 'Mapusa',
    lat: 15.5918,
    lon: 73.8105,
    rotDeg: 8,
    cols: 6,
    rows: 5,
    spacingM: 28,
    mix: ['commercial', 'apartment', 'commercial', 'villa', 'cottage'],
    heroChapel: true,
  },
  {
    id: 'calangute-baga',
    label: 'Calangute & Baga',
    lat: 15.5435,
    lon: 73.7605,
    rotDeg: -14,
    cols: 6,
    rows: 5,
    spacingM: 34,
    mix: ['resort', 'villa', 'commercial', 'resort', 'cottage'],
    heroChapel: true,
  },
  {
    id: 'anjuna-vagator',
    label: 'Anjuna & Vagator',
    lat: 15.5815,
    lon: 73.7495,
    rotDeg: 22,
    cols: 5,
    rows: 4,
    spacingM: 36,
    mix: ['villa', 'resort', 'cottage', 'villa'],
    heroChapel: true,
  },
  {
    id: 'miramar-dona-paula',
    label: 'Miramar & Dona Paula',
    lat: 15.4685,
    lon: 73.8125,
    rotDeg: -10,
    cols: 6,
    rows: 4,
    spacingM: 34,
    mix: ['apartment', 'villa', 'resort', 'cottage', 'apartment'],
  },
  {
    id: 'old-goa',
    label: 'Old Goa',
    lat: 15.5028,
    lon: 73.9135,
    rotDeg: 5,
    cols: 5,
    rows: 4,
    spacingM: 32,
    mix: ['villa', 'cottage', 'villa', 'cottage'],
    heroChapel: true,
  },
  {
    id: 'margao-colva',
    label: 'Margao & Colva',
    lat: 15.2745,
    lon: 73.9585,
    rotDeg: 14,
    cols: 6,
    rows: 5,
    spacingM: 30,
    mix: ['apartment', 'commercial', 'apartment', 'commercial', 'villa', 'resort'],
    heroChapel: true,
  },
  {
    id: 'vasco-dabolim',
    label: 'Vasco & Dabolim',
    lat: 15.3985,
    lon: 73.8140,
    rotDeg: -6,
    cols: 6,
    rows: 5,
    spacingM: 34,
    mix: ['warehouse', 'apartment', 'commercial', 'warehouse', 'cottage'],
  },
  {
    id: 'ponda',
    label: 'Ponda',
    lat: 15.4055,
    lon: 74.0110,
    rotDeg: 12,
    cols: 5,
    rows: 5,
    spacingM: 32,
    mix: ['cottage', 'apartment', 'commercial', 'villa', 'cottage'],
    heroTemple: true,
  },
  {
    id: 'palolem-canacona',
    label: 'Palolem & Canacona',
    lat: 15.0085,
    lon: 74.0275,
    rotDeg: -22,
    cols: 5,
    rows: 4,
    spacingM: 32,
    mix: ['resort', 'cottage', 'villa', 'commercial', 'cottage'],
    heroChapel: true,
  },
];

function buildFallbackTowns(existingIds: Set<string>): TownRaw[] {
  const out: TownRaw[] = [];
  for (let ti = 0; ti < FALLBACK_SPECS.length; ti++) {
    const spec = FALLBACK_SPECS[ti];
    if (existingIds.has(spec.id)) continue;
    const buildings: TownBuildingRaw[] = [];
    const rotRad = (spec.rotDeg * Math.PI) / 180;
    const mPerDegLat = 110660;
    const mPerDegLon = 107240;

    for (let r = 0; r < spec.rows; r++) {
      for (let c = 0; c < spec.cols; c++) {
        const s = ti * 131 + r * 29 + c * 7 + 1;
        const jx = (hashSeed(s * 1.9) - 0.5) * 6.5;
        const jz = (hashSeed(s * 3.1) - 0.5) * 6.5;
        const dx = (c - (spec.cols - 1) * 0.5) * spec.spacingM + jx;
        const dz = (r - (spec.rows - 1) * 0.5) * spec.spacingM + jz;
        const lon = spec.lon + dx / mPerDegLon;
        const lat = spec.lat + dz / mPerDegLat;
        if (inPanajiCore(lat, lon)) continue;

        let t: BuildingType = spec.mix[(r * spec.cols + c + ti) % spec.mix.length];
        if (spec.heroTemple && r === Math.floor(spec.rows / 2) && c === Math.floor(spec.cols / 2)) {
          t = 'temple';
        } else if (spec.heroChapel && r === 0 && c === Math.floor(spec.cols / 2)) {
          t = 'chapel';
        }

        const wM =
          t === 'warehouse'
            ? 24 + hashSeed(s * 2.1) * 14
            : t === 'apartment'
              ? 16 + hashSeed(s * 2.3) * 10
              : t === 'resort'
                ? 15 + hashSeed(s * 2.7) * 9
                : t === 'temple'
                  ? 18
                  : t === 'chapel'
                    ? 16
                    : t === 'commercial'
                      ? 14 + hashSeed(s * 2.9) * 8
                      : t === 'villa'
                        ? 11 + hashSeed(s * 3.3) * 6
                        : 8.5 + hashSeed(s * 3.7) * 4.5;
        const dM =
          t === 'warehouse'
            ? 12 + hashSeed(s * 4.1) * 6
            : t === 'chapel'
              ? 9.5
              : t === 'temple'
                ? 12.5
                : t === 'apartment'
                  ? 11 + hashSeed(s * 4.3) * 5
                  : t === 'cottage'
                    ? 7.2 + hashSeed(s * 4.5) * 3.2
                    : 8.8 + hashSeed(s * 4.7) * 5;
        const h =
          t === 'apartment'
            ? 12.8 + hashSeed(s * 5.3) * 9.6
            : t === 'commercial'
              ? 7.4 + hashSeed(s * 5.9) * 6.2
              : t === 'resort'
                ? 6.4 + hashSeed(s * 6.1) * 6.0
                : t === 'warehouse'
                  ? 6.0 + hashSeed(s * 6.3) * 3.2
                  : t === 'chapel'
                    ? 7.2
                    : t === 'temple'
                      ? 6.2
                      : t === 'villa'
                        ? 6.2 + hashSeed(s * 6.7) * 2.8
                        : 3.9 + hashSeed(s * 7.1) * 1.6;
        const rKind: RoofKind =
          t === 'apartment'
            ? 'flat'
            : t === 'commercial'
              ? 'flat'
              : t === 'warehouse'
                ? 'shed'
                : t === 'temple'
                  ? 'spire'
                  : t === 'chapel' || t === 'cottage'
                    ? 'gable'
                    : t === 'resort'
                      ? hashSeed(s * 8.3) > 0.45
                        ? 'flat'
                        : 'hip'
                      : 'hip';

        buildings.push({
          ring: makeRectRing(lon, lat, wM, dM, rotRad + (hashSeed(s * 9.1) - 0.5) * 0.14),
          h,
          t,
          r: rKind,
          c: Math.floor(hashSeed(s * 10.7) * 8),
        });
      }
    }

    // Extra iconic Betim hillside cluster paired under porvorim-betim
    if (spec.id === 'porvorim-betim') {
      for (let i = 0; i < 6; i++) {
        const lon = 73.8315 + (i % 3) * 0.00045;
        const lat = 15.5072 + Math.floor(i / 3) * 0.00038;
        buildings.push({
          ring: makeRectRing(lon, lat, 13, 9.5, 0.25),
          h: 6.4 + (i % 2) * 1.8,
          t: i % 2 === 0 ? 'villa' : 'cottage',
          r: i % 2 === 0 ? 'hip' : 'gable',
          c: i % 8,
        });
      }
    }

    out.push({ id: spec.id, label: spec.label, lat: spec.lat, lon: spec.lon, buildings });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Archetype Normalization & PBR Loader Helper                               */
/* -------------------------------------------------------------------------- */

function normalizeType(rawT: string | undefined, townId: string, h: number, area: number): BuildingType {
  switch (rawT) {
    case 'villa':
    case 'cottage':
    case 'apartment':
    case 'commercial':
    case 'resort':
    case 'warehouse':
    case 'chapel':
    case 'temple':
      return rawT;
    default:
      if (h >= 12) return 'apartment';
      if (area >= 480 && townId === 'vasco-dabolim') return 'warehouse';
      if (area >= 260 && (townId === 'calangute-baga' || townId === 'palolem-canacona')) return 'resort';
      if (townId === 'mapusa' || townId === 'margao-colva') return h >= 8 ? 'commercial' : 'villa';
      return area <= 130 && h <= 6 ? 'cottage' : 'villa';
  }
}

function normalizeRoof(rawR: string | undefined, t: BuildingType, seed: number): RoofKind {
  switch (rawR) {
    case 'hip':
    case 'gable':
    case 'flat':
    case 'shed':
    case 'spire':
      return rawR;
    default:
      if (t === 'apartment' || t === 'commercial') return 'flat';
      if (t === 'warehouse') return seed > 0.5 ? 'shed' : 'gable';
      if (t === 'temple') return 'spire';
      if (t === 'chapel' || t === 'cottage') return 'gable';
      if (t === 'resort') return seed > 0.48 ? 'flat' : 'hip';
      return 'hip';
  }
}

function createInstancedMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: InstanceTransform[],
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  mesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(0, it.rotY, 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    color.setHex(it.color);
    mesh.setColorAt(i, color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

/* -------------------------------------------------------------------------- */
/*  Main Exported Loader                                                      */
/* -------------------------------------------------------------------------- */

export async function loadGoaTowns3D(
  getElevationM: (lat: number, lon: number) => number,
  sampleBridgeDeckHeight?: (lat: number, lon: number) => number | null,
): Promise<GoaTownsController> {
  const group = new THREE.Group();
  group.name = 'goa-towns-3d';

  const loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];
  const matStates: MaterialVisualState[] = [];

  let disposed = false;
  let lastTod: TimeOfDay | null = null;
  let lastVectorMode: boolean | null = null;
  let activeVectorMode = false;

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTexs.push(t);
    return t;
  };

  // Load real OSM Goa towns buildings JSON (fallback gracefully if absent/empty)
  let towns: TownRaw[] = [];
  try {
    const res = await fetch('/data/goa-buildings-towns.json');
    if (res.ok) {
      const payload = (await res.json()) as TownsPayload;
      if (Array.isArray(payload.towns)) {
        towns = payload.towns.filter((tw) => Array.isArray(tw.buildings) && tw.buildings.length > 0);
      }
    }
  } catch {
    /* graceful procedural fallback below */
  }

  const loadedIds = new Set(towns.map((t) => t.id));
  if (loadedIds.size < ALL_TOWN_IDS.length) {
    towns = [...towns, ...buildFallbackTowns(loadedIds)];
  }

  // Build lightweight region descriptors only — zero geometry created on boot!
  const regions: TownRegion[] = towns.map((town, index) => {
    const rawBuildings = town.buildings ?? [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let sumLat = 0;
    let sumLon = 0;
    let count = 0;

    for (const raw of rawBuildings) {
      if (!Array.isArray(raw.ring) || raw.ring.length < 3) continue;
      for (const [lon, lat] of raw.ring) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        const lp = loc.toLocal(lon, lat);
        if (lp.x < minX) minX = lp.x;
        if (lp.x > maxX) maxX = lp.x;
        if (lp.z < minZ) minZ = lp.z;
        if (lp.z > maxZ) maxZ = lp.z;
        sumLat += lat;
        sumLon += lon;
        count++;
      }
    }

    let centerX: number;
    let centerZ: number;
    let centerLat: number;
    let centerLon: number;
    let radiusM: number;

    if (count > 0 && Number.isFinite(minX) && Number.isFinite(maxX)) {
      centerX = (minX + maxX) * 0.5;
      centerZ = (minZ + maxZ) * 0.5;
      const ll = loc.toLatLon(centerX, centerZ);
      centerLat = Number.isFinite(ll.lat) ? ll.lat : sumLat / count;
      centerLon = Number.isFinite(ll.lon) ? ll.lon : sumLon / count;
      radiusM = Math.max(400, Math.min(9000, Math.hypot(maxX - minX, maxZ - minZ) * 0.5 + 150));
    } else {
      const lp = loc.toLocal(town.lon, town.lat);
      centerX = lp.x;
      centerZ = lp.z;
      centerLat = town.lat;
      centerLon = town.lon;
      radiusM = 800;
    }

    return {
      id: town.id,
      index,
      centerLat,
      centerLon,
      centerX,
      centerZ,
      radiusM,
      rawTown: town,
      builtGroup: null,
      active: false,
      geos: [],
    };
  });

  const overlapsBridge = (lat: number, lon: number, pts: PtXZ[]): boolean => {
    if (!sampleBridgeDeckHeight) return false;
    if (sampleBridgeDeckHeight(lat, lon) !== null) return true;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 4))) {
      const ll = loc.toLatLon(pts[i].x, pts[i].z);
      if (sampleBridgeDeckHeight(ll.lat, ll.lon) !== null) return true;
    }
    return false;
  };

  /* ------------------------------------------------------------------------ */
  /*  Materials, Procedural Maps & Lazy CC0 PBR (NO wood_*.jpg!)              */
  /* ------------------------------------------------------------------------ */

  const loader = new THREE.TextureLoader();

  const loadNorRough = (
    prefix: 'plaster' | 'terracotta' | 'laterite' | 'concrete',
    states: MaterialVisualState[],
    repeatX = 1,
    repeatY = 1,
  ) => {
    const configure = (t: THREE.Texture) => {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeatX, repeatY);
      t.anisotropy = 4;
      t.colorSpace = THREE.NoColorSpace;
      trackTex(t);
    };
    loader.load(
      `/textures/${prefix}_nor.jpg`,
      (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        configure(t);
        for (const st of states) {
          st.norTex = t;
          if (!activeVectorMode) {
            st.mat.normalMap = t;
            st.mat.normalScale.set(st.realNormalScale, st.realNormalScale);
            st.mat.needsUpdate = true;
          }
        }
      },
      undefined,
      () => {
        /* keep clean procedural fallback */
      },
    );
    loader.load(
      `/textures/${prefix}_rough.jpg`,
      (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        configure(t);
        for (const st of states) {
          st.roughTex = t;
          if (!activeVectorMode) {
            st.mat.roughnessMap = t;
            st.mat.needsUpdate = true;
          }
        }
      },
      undefined,
      () => {
        /* keep clean procedural fallback */
      },
    );
  };

  const makeManagedMat = (opts: {
    realMap: THREE.Texture | null;
    emissiveMap?: THREE.Texture | null;
    vertexColors?: boolean;
    realColor?: number;
    realRoughness?: number;
    realMetalness?: number;
    realNormalScale?: number;
    vecColor?: number;
    vecRoughness?: number;
    vecMetalness?: number;
    side?: THREE.Side;
    emissiveColor?: number;
    emissiveReal?: Record<TimeOfDay, number>;
    emissiveVec?: Record<TimeOfDay, number>;
  }): MaterialVisualState => {
    const zero: Record<TimeOfDay, number> = { noon: 0, dawn: 0, sunset: 0, night: 0 };
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        map: opts.realMap,
        emissiveMap: opts.emissiveMap ?? null,
        emissive: new THREE.Color(opts.emissiveColor ?? 0xffb85c),
        emissiveIntensity: 0,
        color: opts.realColor ?? 0xffffff,
        vertexColors: opts.vertexColors ?? true,
        roughness: opts.realRoughness ?? 0.86,
        metalness: opts.realMetalness ?? 0.04,
        side: opts.side ?? THREE.FrontSide,
      }),
    );
    const state: MaterialVisualState = {
      mat,
      realMap: opts.realMap,
      realColor: opts.realColor ?? 0xffffff,
      realRoughness: opts.realRoughness ?? 0.86,
      realMetalness: opts.realMetalness ?? 0.04,
      realNormalScale: opts.realNormalScale ?? 0.65,
      vecColor: opts.vecColor ?? 0xf0ede6,
      vecRoughness: opts.vecRoughness ?? 0.9,
      vecMetalness: opts.vecMetalness ?? 0.02,
      norTex: null,
      roughTex: null,
      emissiveReal: opts.emissiveReal ?? zero,
      emissiveVec: opts.emissiveVec ?? zero,
    };
    matStates.push(state);
    return state;
  };

  const windowGlowReal: Record<TimeOfDay, number> = { noon: 0.0, dawn: 0.25, sunset: 0.85, night: 1.35 };
  const windowGlowVec: Record<TimeOfDay, number> = { noon: 0.0, dawn: 0.14, sunset: 0.48, night: 0.78 };
  const shopGlowReal: Record<TimeOfDay, number> = { noon: 0.0, dawn: 0.32, sunset: 1.05, night: 1.6 };
  const shopGlowVec: Record<TimeOfDay, number> = { noon: 0.0, dawn: 0.18, sunset: 0.56, night: 0.88 };

  const villaTex = makeVillaFacadeTexs();
  const cottageTex = makeCottageFacadeTexs();
  const aptTex = makeApartmentFacadeTexs();
  const commTex = makeCommercialFacadeTexs();
  const resortTex = makeResortFacadeTexs();
  const warehouseTex = makeWarehouseFacadeTex();
  const corrugatedTex = makeCorrugatedRoofTex();
  const terracottaTex = makeTerracottaTex();
  const lateriteTex = makeLateriteTex();
  const timberTex = makeTimberTex();
  const awningTex = makeAwningStripeTex();
  const chapelTex = makeChapelFacadeTex();
  const templeTex = makeTempleFacadeTex();
  const concreteTex = makeConcreteTex();
  trackTex(villaTex.map);
  trackTex(villaTex.emissive);
  trackTex(cottageTex.map);
  trackTex(cottageTex.emissive);
  trackTex(aptTex.map);
  trackTex(aptTex.emissive);
  trackTex(commTex.map);
  trackTex(commTex.emissive);
  trackTex(resortTex.map);
  trackTex(resortTex.emissive);
  trackTex(warehouseTex);
  trackTex(corrugatedTex);
  trackTex(terracottaTex);
  trackTex(lateriteTex);
  trackTex(timberTex);
  trackTex(awningTex);
  trackTex(chapelTex.map);
  trackTex(chapelTex.emissive);
  trackTex(templeTex.map);
  trackTex(templeTex.emissive);
  trackTex(concreteTex);

  const villaState = makeManagedMat({
    realMap: villaTex.map,
    emissiveMap: villaTex.emissive,
    realRoughness: 0.82,
    realNormalScale: 0.45,
    vecColor: 0xf4f0e8,
    emissiveReal: windowGlowReal,
    emissiveVec: windowGlowVec,
    side: THREE.DoubleSide,
  });
  const cottageState = makeManagedMat({
    realMap: cottageTex.map,
    emissiveMap: cottageTex.emissive,
    realRoughness: 0.86,
    realNormalScale: 0.42,
    vecColor: 0xf6f3ec,
    emissiveReal: windowGlowReal,
    emissiveVec: windowGlowVec,
    side: THREE.DoubleSide,
  });
  const aptState = makeManagedMat({
    realMap: aptTex.map,
    emissiveMap: aptTex.emissive,
    realRoughness: 0.8,
    realNormalScale: 0.35,
    vecColor: 0xefede8,
    emissiveReal: windowGlowReal,
    emissiveVec: windowGlowVec,
    side: THREE.DoubleSide,
  });
  const commState = makeManagedMat({
    realMap: commTex.map,
    emissiveMap: commTex.emissive,
    realRoughness: 0.78,
    realNormalScale: 0.35,
    vecColor: 0xf0ece3,
    emissiveReal: shopGlowReal,
    emissiveVec: shopGlowVec,
    side: THREE.DoubleSide,
  });
  const resortState = makeManagedMat({
    realMap: resortTex.map,
    emissiveMap: resortTex.emissive,
    realRoughness: 0.76,
    realNormalScale: 0.35,
    vecColor: 0xf7f5f0,
    emissiveReal: windowGlowReal,
    emissiveVec: windowGlowVec,
    side: THREE.DoubleSide,
  });
  const warehouseState = makeManagedMat({
    realMap: warehouseTex,
    realRoughness: 0.66,
    realMetalness: 0.18,
    realNormalScale: 0.3,
    vecColor: 0xdce1e5,
    vecRoughness: 0.88,
    vecMetalness: 0.05,
    side: THREE.DoubleSide,
  });
  const chapelState = makeManagedMat({
    realMap: chapelTex.map,
    emissiveMap: chapelTex.emissive,
    realRoughness: 0.82,
    realNormalScale: 0.35,
    vecColor: 0xfbf9f5,
    emissiveReal: windowGlowReal,
    emissiveVec: windowGlowVec,
    side: THREE.DoubleSide,
  });
  const templeState = makeManagedMat({
    realMap: templeTex.map,
    emissiveMap: templeTex.emissive,
    realRoughness: 0.8,
    realNormalScale: 0.42,
    vecColor: 0xf4ece0,
    emissiveReal: shopGlowReal,
    emissiveVec: shopGlowVec,
    side: THREE.DoubleSide,
  });
  const lateriteState = makeManagedMat({
    realMap: lateriteTex,
    realRoughness: 0.92,
    realNormalScale: 0.85,
    vecColor: 0xd8a898,
    side: THREE.DoubleSide,
  });
  const terracottaState = makeManagedMat({
    realMap: terracottaTex,
    realRoughness: 0.84,
    realNormalScale: 0.88,
    vecColor: 0xcf8066,
    side: THREE.DoubleSide,
  });
  const concreteState = makeManagedMat({
    realMap: concreteTex,
    realRoughness: 0.9,
    realNormalScale: 0.55,
    vecColor: 0xe2e4e6,
    side: THREE.DoubleSide,
  });
  const trimState = makeManagedMat({
    realMap: null,
    realRoughness: 0.65,
    realMetalness: 0.14,
    vecColor: 0xf7f5f0,
    vecRoughness: 0.86,
    vecMetalness: 0.06,
    side: THREE.DoubleSide,
  });
  const timberState = makeManagedMat({
    realMap: timberTex,
    realRoughness: 0.82,
    realMetalness: 0.04,
    vecColor: 0x9c7b60,
    side: THREE.DoubleSide,
  });
  const awningState = makeManagedMat({
    realMap: awningTex,
    realRoughness: 0.82,
    realMetalness: 0.02,
    vecColor: 0xffffff,
    side: THREE.DoubleSide,
  });
  const metalRoofState = makeManagedMat({
    realMap: corrugatedTex,
    realRoughness: 0.46,
    realMetalness: 0.42,
    vecColor: 0xccd4db,
    vecRoughness: 0.82,
    vecMetalness: 0.12,
    side: THREE.DoubleSide,
  });
  const poolMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.16,
      metalness: 0.15,
      emissive: new THREE.Color(0x0c5b6e),
      emissiveIntensity: 0.14,
    }),
  );
  const lampGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffd680,
      vertexColors: true,
      roughness: 0.4,
      emissive: new THREE.Color(0xffaa38),
      emissiveIntensity: 0.15,
    }),
  );
  const sintexMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.46,
      metalness: 0.1,
    }),
  );
  const solarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.24,
      metalness: 0.55,
    }),
  );
  const acMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.65,
      metalness: 0.18,
    }),
  );
  const barkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.02,
    }),
  );
  const foliageMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );

  // Defer shared CC0 normal & roughness map fetches until the first town builds
  let pbrRequested = false;
  const ensurePbrLoaded = () => {
    if (pbrRequested || disposed) return;
    pbrRequested = true;
    loadNorRough('plaster', [villaState, cottageState, aptState, commState, resortState, chapelState, templeState], 1.5, 1.5);
    loadNorRough('terracotta', [terracottaState], 1, 1);
    loadNorRough('laterite', [lateriteState], 1, 1);
    loadNorRough('concrete', [concreteState], 1, 1);
  };

  // Lazily created shared instanced base geometries (reused across all built towns!)
  let sharedSintexGeo: THREE.BufferGeometry | null = null;
  let sharedSolarGeo: THREE.BufferGeometry | null = null;
  let sharedAcGeo: THREE.BufferGeometry | null = null;
  let sharedPalmTrunkGeo: THREE.BufferGeometry | null = null;
  let sharedPalmFrondGeo: THREE.BufferGeometry | null = null;
  let sharedRainTrunkGeo: THREE.BufferGeometry | null = null;
  let sharedRainCrownGeo: THREE.BufferGeometry | null = null;

  const ensureSharedInstGeos = () => {
    if (sharedSintexGeo) return;
    sharedSintexGeo = trackGeo(buildSintexTankGeo());
    sharedSolarGeo = trackGeo(buildSolarHeaterGeo());
    sharedAcGeo = trackGeo(buildAcUnitGeo());
    sharedPalmTrunkGeo = trackGeo(buildPalmTrunkGeo());
    sharedPalmFrondGeo = trackGeo(buildPalmFrondCrownGeo());
    sharedRainTrunkGeo = trackGeo(buildRainTreeTrunkGeo());
    sharedRainCrownGeo = trackGeo(buildRainTreeCrownGeo());
  };

  /* ------------------------------------------------------------------------ */
  /*  Per-Town Lazy Builder                                                   */
  /* ------------------------------------------------------------------------ */

  const buildTownRegion = (region: TownRegion): THREE.Group => {
    ensurePbrLoaded();
    ensureSharedInstGeos();

    const town = region.rawTown;
    const townGroup = new THREE.Group();
    townGroup.name = `town-${town.id}`;

    const villaWallGeos: THREE.BufferGeometry[] = [];
    const cottageWallGeos: THREE.BufferGeometry[] = [];
    const aptWallGeos: THREE.BufferGeometry[] = [];
    const commWallGeos: THREE.BufferGeometry[] = [];
    const resortWallGeos: THREE.BufferGeometry[] = [];
    const warehouseWallGeos: THREE.BufferGeometry[] = [];
    const chapelWallGeos: THREE.BufferGeometry[] = [];
    const templeWallGeos: THREE.BufferGeometry[] = [];
    const lateriteGeos: THREE.BufferGeometry[] = [];
    const terracottaGeos: THREE.BufferGeometry[] = [];
    const concreteFlatGeos: THREE.BufferGeometry[] = [];
    const trimAccentGeos: THREE.BufferGeometry[] = [];
    const timberGeos: THREE.BufferGeometry[] = [];
    const awningGeos: THREE.BufferGeometry[] = [];
    const metalRoofGeos: THREE.BufferGeometry[] = [];
    const poolGeos: THREE.BufferGeometry[] = [];
    const lampGlowGeos: THREE.BufferGeometry[] = [];

    const sintexItems: InstanceTransform[] = [];
    const solarItems: InstanceTransform[] = [];
    const acItems: InstanceTransform[] = [];
    const palmTrunkItems: InstanceTransform[] = [];
    const palmFrondItems: InstanceTransform[] = [];
    const rainTrunkItems: InstanceTransform[] = [];
    const rainCrownItems: InstanceTransform[] = [];

    const rawBuildings = town.buildings ?? [];
    const townCenters: Array<{ x: number; z: number; r: number }> = [];
    const acceptedForTrees: Array<{ cx: number; cz: number; frame: FootprintFrame; t: BuildingType; seed: number }> = [];

    let bldgIndex = region.index * 10000;
    for (const raw of rawBuildings) {
      bldgIndex++;
      if (!Array.isArray(raw.ring) || raw.ring.length < 3) continue;

      const pts: PtXZ[] = [];
      let minY = Infinity;
      let maxY = -Infinity;
      let sumLat = 0;
      let sumLon = 0;

      for (const [lon, lat] of raw.ring) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        const lp = loc.toLocal(lon, lat);
        pts.push(lp);
        sumLat += lat;
        sumLon += lon;
        const ey = Math.max(0.15, getElevationM(lat, lon));
        if (ey < minY) minY = ey;
        if (ey > maxY) maxY = ey;
      }
      if (pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 0.2) {
        pts.pop();
        sumLat -= raw.ring[raw.ring.length - 1][1];
        sumLon -= raw.ring[raw.ring.length - 1][0];
      }
      if (pts.length < 3) continue;

      const cLat = sumLat / pts.length;
      const cLon = sumLon / pts.length;
      if (inPanajiCore(cLat, cLon)) continue;
      if (inHeroClearZone(cLat, cLon, raw.ring)) continue;

      const signed = signedAreaXZ(pts);
      const area = Math.abs(signed);
      if (area < 14 || area > 9500) continue;
      if (signed > 0) pts.reverse();

      const cElev = Math.max(0.15, getElevationM(cLat, cLon));
      if (cElev < minY) minY = cElev;
      if (cElev > maxY) maxY = cElev;

      if (overlapsBridge(cLat, cLon, pts)) continue;

      const frame = computeFootprintFrame(pts);
      const edges = computeEdgeInfos(pts);
      const seed = bldgIndex * 1.618 + frame.cx * 0.013 + frame.cz * 0.017;
      const rawH = typeof raw.h === 'number' && Number.isFinite(raw.h) ? raw.h : 7.0;
      const t = normalizeType(raw.t, town.id, rawH, area);
      const rKind = normalizeRoof(raw.r, t, hashSeed(seed * 3.1));
      const cIdx = Math.max(0, Math.min(7, Math.floor(typeof raw.c === 'number' ? raw.c : hashSeed(seed * 5.3) * 8)));
      const wallHex = PALETTES[t][cIdx];
      const roofHex = TERRACOTTA_VARIANTS[Math.floor(hashSeed(seed * 4.7) * TERRACOTTA_VARIANTS.length)];

      // Anchor EVERY base -5.5m below minY so ZERO houses ever float on steep hillsides!
      const baseBottom = minY - FOUNDATION_DEPTH_M;
      const groundY = minY + Math.min(maxY - minY, MAX_SLOPE_SPAN_CLAMP_M);

      const hClamped =
        t === 'cottage'
          ? Math.max(3.8, Math.min(5.8, rawH))
          : t === 'villa'
            ? Math.max(5.0, Math.min(9.5, rawH))
            : t === 'apartment'
              ? Math.max(11.0, Math.min(26.5, rawH))
              : t === 'commercial'
                ? Math.max(6.8, Math.min(15.5, rawH))
                : t === 'resort'
                  ? Math.max(5.2, Math.min(15.0, rawH))
                  : t === 'warehouse'
                    ? Math.max(5.0, Math.min(9.8, rawH))
                    : t === 'chapel'
                      ? Math.max(6.2, Math.min(9.5, rawH))
                      : Math.max(5.2, Math.min(8.6, rawH));

      const eaveY = groundY + hClamped;
      const span = Math.min(frame.lenU, frame.lenV);
      const ridgeH = Math.max(1.4, Math.min(4.2, span * 0.34));
      const areaRatio = area / Math.max(1, frame.lenU * frame.lenV);

      townCenters.push({ x: frame.cx, z: frame.cz, r: Math.hypot(frame.lenU, frame.lenV) * 0.5 + 1.8 });

      if (t === 'villa' || t === 'cottage' || t === 'resort') {
        acceptedForTrees.push({ cx: frame.cx, cz: frame.cz, frame, t, seed });
      }

      if (t === 'villa') {
        const plinthTop = groundY + 1.05;
        lateriteGeos.push(buildWallRingGeo(expandPolygon(pts, 0.18), baseBottom, plinthTop, 3.2, 3.2, groundY, 0x9c503a, false));
        villaWallGeos.push(buildWallRingGeo(pts, plinthTop - 0.05, eaveY, 7.6, 7.2, plinthTop, wallHex, false));
        appendHipRoof(pts, eaveY, ridgeH, 0.9, roofHex, terracottaGeos, timberGeos);
        appendBalcaoPorch(edges, baseBottom, groundY, true, roofHex, lateriteGeos, terracottaGeos, trimAccentGeos, timberGeos);
      } else if (t === 'cottage') {
        const dadoTop = groundY + 1.25;
        lateriteGeos.push(buildWallRingGeo(expandPolygon(pts, 0.14), baseBottom, dadoTop, 2.8, 2.8, groundY, 0x984c36, false));
        cottageWallGeos.push(buildWallRingGeo(pts, dadoTop - 0.05, eaveY, 6.2, 3.9, dadoTop, wallHex, false));
        if (rKind === 'gable' && areaRatio >= 0.72) {
          appendGableRoof(pts, frame, eaveY, Math.min(3.1, Math.max(1.3, span * 0.38)), 0.72, roofHex, wallHex, terracottaGeos, cottageWallGeos, timberGeos, false);
        } else {
          appendHipRoof(pts, eaveY, Math.min(3.0, ridgeH), 0.72, roofHex, terracottaGeos, timberGeos);
        }
        appendBalcaoPorch(edges, baseBottom, groundY, false, roofHex, lateriteGeos, terracottaGeos, trimAccentGeos, timberGeos);
      } else if (t === 'apartment') {
        aptWallGeos.push(buildWallRingGeo(pts, baseBottom, eaveY, 9.6, 12.8, groundY, wallHex, false));
        appendFlatRoofWithParapet(pts, frame, eaveY, seed, hashSeed(seed * 3.9) > 0.32, 0xb2b6bc, 0xe4e0d8, concreteFlatGeos);

        const tankCount = area > 260 ? 2 : 1;
        for (let k = 0; k < tankCount; k++) {
          const offU = frame.midU + (k === 0 ? -0.22 : 0.24) * frame.lenU;
          const offV = frame.midV + (hashSeed(seed * (4.1 + k)) - 0.5) * frame.lenV * 0.36;
          const tx = frame.cx + frame.ux * offU + frame.vx * offV;
          const tz = frame.cz + frame.uz * offU + frame.vz * offV;
          if (pointInRing(tx, tz, pts) && minEdgeDist(tx, tz, pts) > 1.25) {
            sintexItems.push({
              x: tx,
              y: eaveY,
              z: tz,
              rotY: hashSeed(seed + k) * Math.PI * 2,
              sx: 0.9 + hashSeed(seed * 2.1 + k) * 0.35,
              sy: 0.9 + hashSeed(seed * 2.3 + k) * 0.25,
              sz: 0.9 + hashSeed(seed * 2.1 + k) * 0.35,
              color: 0x1d2024,
            });
          }
        }
        if (area >= 120 && hashSeed(seed * 5.7) > 0.26) {
          const offU = frame.midU + (hashSeed(seed * 6.3) - 0.5) * frame.lenU * 0.28;
          const offV = frame.midV - 0.2 * frame.lenV;
          const sx = frame.cx + frame.ux * offU + frame.vx * offV;
          const sz = frame.cz + frame.uz * offU + frame.vz * offV;
          if (pointInRing(sx, sz, pts) && minEdgeDist(sx, sz, pts) > 1.55) {
            solarItems.push({
              x: sx,
              y: eaveY,
              z: sz,
              rotY: 0,
              sx: 1.0,
              sy: 1.0,
              sz: 1.0,
              color: 0xffffff,
            });
          }
        }

        if (edges.length > 0 && hashSeed(seed * 7.7) > 0.35) {
          const e = edges[Math.floor(hashSeed(seed * 8.1) * edges.length)];
          if (e.len > 4.5) {
            const acCount = hClamped > 15 ? 2 : 1;
            for (let a = 0; a < acCount; a++) {
              const fy = groundY + 4.8 + a * 6.2;
              if (fy + 1.0 > eaveY) continue;
              const uOff = (a - 0.5 * (acCount - 1)) * 2.4;
              acItems.push({
                x: (e.a.x + e.b.x) * 0.5 + e.tx * uOff + e.nx * 0.2,
                y: fy,
                z: (e.a.z + e.b.z) * 0.5 + e.tz * uOff + e.nz * 0.2,
                rotY: Math.atan2(e.nx, e.nz),
                sx: 1,
                sy: 1,
                sz: 1,
                color: 0xffffff,
              });
            }
          }
        }
      } else if (t === 'commercial') {
        commWallGeos.push(buildCommercialWallsGeo(pts, baseBottom, groundY, eaveY, wallHex));
        appendFlatRoofWithParapet(pts, frame, eaveY, seed, false, 0xb0b4b9, 0xe8e2d4, concreteFlatGeos);
        appendShopAwning(edges, groundY, seed, awningGeos);

        if (edges.length > 0 && hashSeed(seed * 9.3) > 0.45) {
          const e = edges[0];
          if (e.len > 4.0) {
            acItems.push({
              x: (e.a.x + e.b.x) * 0.5 + e.nx * 0.2,
              y: groundY + 4.6,
              z: (e.a.z + e.b.z) * 0.5 + e.nz * 0.2,
              rotY: Math.atan2(e.nx, e.nz),
              sx: 0.95,
              sy: 0.95,
              sz: 0.95,
              color: 0xffffff,
            });
          }
        }
      } else if (t === 'resort') {
        resortWallGeos.push(buildWallRingGeo(pts, baseBottom, eaveY, 8.8, 9.6, groundY, wallHex, false));
        if (rKind === 'flat' || area >= 220) {
          appendFlatRoofWithParapet(pts, frame, eaveY, seed, false, 0xcabca6, 0xf5f1e7, concreteFlatGeos);
          if (frame.lenU >= 7.5 && frame.lenV >= 6.0) {
            const pLen = Math.min(7.5, frame.lenU * 0.52);
            const pWid = Math.min(5.2, frame.lenV * 0.44);
            const px = frame.cx + frame.ux * (frame.midU - frame.lenU * 0.14) + frame.vx * frame.midV;
            const pz = frame.cz + frame.uz * (frame.midU - frame.lenU * 0.14) + frame.vz * frame.midV;
            if (pointInRing(px, pz, pts) && minEdgeDist(px, pz, pts) > 2.2) {
              for (const su of [-0.46, 0.46]) {
                for (const sv of [-0.46, 0.46]) {
                  timberGeos.push(
                    buildOrientedBox(
                      px + frame.ux * su * pLen + frame.vx * sv * pWid,
                      eaveY + 1.4,
                      pz + frame.uz * su * pLen + frame.vz * sv * pWid,
                      frame.ux,
                      frame.uz,
                      0.2,
                      2.8,
                      0.2,
                      2.0,
                      0x6b472c,
                    ),
                  );
                }
              }
              for (let s = -2; s <= 2; s++) {
                timberGeos.push(
                  buildOrientedBox(
                    px + frame.ux * (s * pLen * 0.2),
                    eaveY + 2.82,
                    pz + frame.uz * (s * pLen * 0.2),
                    frame.ux,
                    frame.uz,
                    0.22,
                    0.16,
                    pWid + 0.35,
                    2.0,
                    0x7d5536,
                  ),
                );
              }
            }
          }
          if (area >= 180) {
            const poolU = frame.midU + frame.lenU * 0.18;
            const poolX = frame.cx + frame.ux * poolU + frame.vx * frame.midV;
            const poolZ = frame.cz + frame.uz * poolU + frame.vz * frame.midV;
            const pl = Math.min(6.4, frame.lenU * 0.32);
            const pw = Math.min(3.8, frame.lenV * 0.34);
            if (pointInRing(poolX, poolZ, pts) && minEdgeDist(poolX, poolZ, pts) > 2.2) {
              timberGeos.push(buildOrientedBox(poolX, eaveY + 0.08, poolZ, frame.ux, frame.uz, pl + 1.1, 0.14, pw + 1.1, 2.2, 0xa87d54));
              poolGeos.push(buildOrientedBox(poolX, eaveY + 0.16, poolZ, frame.ux, frame.uz, pl, 0.06, pw, 4.0, 0x24aec2));
            }
          }
        } else {
          appendHipRoof(pts, eaveY, Math.min(3.6, ridgeH), 0.85, roofHex, terracottaGeos, timberGeos);
        }
      } else if (t === 'warehouse') {
        const metalHex = METAL_ROOF_VARIANTS[Math.floor(hashSeed(seed * 6.9) * METAL_ROOF_VARIANTS.length)];
        warehouseWallGeos.push(buildWallRingGeo(pts, baseBottom, eaveY, 12.0, hClamped, groundY, wallHex, false));
        if (rKind === 'shed' || areaRatio < 0.72) {
          appendShedRoof(frame, eaveY, Math.min(2.6, Math.max(1.1, frame.lenV * 0.14)), 0.55, metalHex, metalRoofGeos, warehouseWallGeos, wallHex);
        } else {
          appendGableRoof(pts, frame, eaveY, Math.min(2.9, Math.max(1.2, span * 0.22)), 0.55, metalHex, wallHex, metalRoofGeos, warehouseWallGeos, timberGeos, true);
        }
      } else if (t === 'chapel') {
        const trimHex = CHAPEL_TRIM_PALETTE[Math.floor(hashSeed(seed * 11.1) * CHAPEL_TRIM_PALETTE.length)];
        const plinthTop = groundY + 0.75;
        lateriteGeos.push(buildWallRingGeo(expandPolygon(pts, 0.2), baseBottom, plinthTop, 3.0, 3.0, groundY, 0x9b4f39, false));
        chapelWallGeos.push(buildWallRingGeo(pts, plinthTop - 0.05, eaveY, 7.2, hClamped, plinthTop, wallHex, false));
        const chapRidgeH = Math.min(3.8, Math.max(2.0, span * 0.36));
        appendGableRoof(pts, frame, eaveY, chapRidgeH, 0.7, roofHex, 0xf8f6f1, terracottaGeos, chapelWallGeos, timberGeos, false);
        appendChapelBaroqueFront(frame, groundY, eaveY, chapRidgeH, trimHex, chapelWallGeos, trimAccentGeos, lampGlowGeos);
      } else {
        const plinthTop = groundY + 0.9;
        lateriteGeos.push(buildWallRingGeo(expandPolygon(pts, 0.24), baseBottom, plinthTop, 3.2, 3.2, groundY, 0x984c36, false));
        templeWallGeos.push(buildWallRingGeo(pts, plinthTop - 0.05, eaveY, 7.4, hClamped, plinthTop, wallHex, false));
        appendHipRoof(pts, eaveY, Math.min(3.2, Math.max(1.6, span * 0.3)), 0.72, roofHex, terracottaGeos, timberGeos);
        appendTempleShikharaAndDeepstambh(
          frame,
          baseBottom,
          groundY,
          eaveY,
          area,
          town.id === 'ponda',
          wallHex,
          templeWallGeos,
          terracottaGeos,
          lateriteGeos,
          trimAccentGeos,
          lampGlowGeos,
        );
      }
    }

    for (const src of acceptedForTrees) {
      if (hashSeed(src.seed * 13.3) > (src.t === 'resort' ? 0.68 : 0.42)) continue;
      const tries = src.t === 'resort' ? 2 : 1;
      for (let ti = 0; ti < tries; ti++) {
        const ang = hashSeed(src.seed * 17.1 + ti * 5.9) * Math.PI * 2;
        const dist = Math.hypot(src.frame.lenU, src.frame.lenV) * 0.5 + 3.2 + hashSeed(src.seed * 19.7 + ti) * 4.2;
        const tx = src.cx + Math.cos(ang) * dist;
        const tz = src.cz + Math.sin(ang) * dist;
        if (townCenters.some((b) => Math.hypot(tx - b.x, tz - b.z) < b.r)) continue;
        const ll = loc.toLatLon(tx, tz);
        if (inPanajiCore(ll.lat, ll.lon)) continue;
        if (sampleBridgeDeckHeight && sampleBridgeDeckHeight(ll.lat, ll.lon) !== null) continue;
        const ty = Math.max(0.15, getElevationM(ll.lat, ll.lon));
        const rot = hashSeed(src.seed * 23.3 + ti) * Math.PI * 2;
        const sc = 0.78 + hashSeed(src.seed * 29.1 + ti) * 0.48;

        if (src.t === 'resort' || hashSeed(src.seed * 31.7 + ti) > 0.36) {
          palmTrunkItems.push({ x: tx, y: ty, z: tz, rotY: rot, sx: sc, sy: sc, sz: sc, color: 0x7d654d });
          palmFrondItems.push({
            x: tx,
            y: ty,
            z: tz,
            rotY: rot,
            sx: sc,
            sy: sc,
            sz: sc,
            color: FOL_GREEN_PALETTE[Math.floor(hashSeed(src.seed * 37.9 + ti) * FOL_GREEN_PALETTE.length)],
          });
        } else {
          rainTrunkItems.push({ x: tx, y: ty, z: tz, rotY: rot, sx: sc, sy: sc, sz: sc, color: 0x5c4636 });
          rainCrownItems.push({
            x: tx,
            y: ty,
            z: tz,
            rotY: rot,
            sx: sc,
            sy: sc,
            sz: sc,
            color: RAIN_GREEN_PALETTE[Math.floor(hashSeed(src.seed * 41.3 + ti) * RAIN_GREEN_PALETTE.length)],
          });
        }
      }
    }

    const mountMerged = (name: string, list: THREE.BufferGeometry[], mat: THREE.Material) => {
      const merged = mergeGeoList(list, true);
      if (!merged) return;
      trackGeo(merged);
      region.geos.push(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = name;
      mesh.frustumCulled = false;
      townGroup.add(mesh);
    };

    mountMerged(`town-${town.id}-villa-walls`, villaWallGeos, villaState.mat);
    mountMerged(`town-${town.id}-cottage-walls`, cottageWallGeos, cottageState.mat);
    mountMerged(`town-${town.id}-apt-walls`, aptWallGeos, aptState.mat);
    mountMerged(`town-${town.id}-comm-walls`, commWallGeos, commState.mat);
    mountMerged(`town-${town.id}-resort-walls`, resortWallGeos, resortState.mat);
    mountMerged(`town-${town.id}-warehouse-walls`, warehouseWallGeos, warehouseState.mat);
    mountMerged(`town-${town.id}-chapel-walls`, chapelWallGeos, chapelState.mat);
    mountMerged(`town-${town.id}-temple-walls`, templeWallGeos, templeState.mat);
    mountMerged(`town-${town.id}-laterite-plinths`, lateriteGeos, lateriteState.mat);
    mountMerged(`town-${town.id}-terracotta-roofs`, terracottaGeos, terracottaState.mat);
    mountMerged(`town-${town.id}-flat-concrete`, concreteFlatGeos, concreteState.mat);
    mountMerged(`town-${town.id}-trim-accents`, trimAccentGeos, trimState.mat);
    mountMerged(`town-${town.id}-timber-accents`, timberGeos, timberState.mat);
    mountMerged(`town-${town.id}-shop-awnings`, awningGeos, awningState.mat);
    mountMerged(`town-${town.id}-metal-roofs`, metalRoofGeos, metalRoofState.mat);
    mountMerged(`town-${town.id}-resort-pools`, poolGeos, poolMat);
    mountMerged(`town-${town.id}-lamp-glow`, lampGlowGeos, lampGlowMat);

    if (sintexItems.length > 0 && sharedSintexGeo) {
      const m = createInstancedMesh(sharedSintexGeo, sintexMat, sintexItems);
      m.name = `town-${town.id}-sintex-tanks`;
      townGroup.add(m);
    }
    if (solarItems.length > 0 && sharedSolarGeo) {
      const m = createInstancedMesh(sharedSolarGeo, solarMat, solarItems);
      m.name = `town-${town.id}-solar-heaters`;
      townGroup.add(m);
    }
    if (acItems.length > 0 && sharedAcGeo) {
      const m = createInstancedMesh(sharedAcGeo, acMat, acItems);
      m.name = `town-${town.id}-ac-units`;
      townGroup.add(m);
    }
    if (palmTrunkItems.length > 0 && sharedPalmTrunkGeo && sharedPalmFrondGeo) {
      const tm = createInstancedMesh(sharedPalmTrunkGeo, barkMat, palmTrunkItems);
      const fm = createInstancedMesh(sharedPalmFrondGeo, foliageMat, palmFrondItems);
      tm.name = `town-${town.id}-palm-trunks`;
      fm.name = `town-${town.id}-palm-fronds`;
      townGroup.add(tm, fm);
    }
    if (rainTrunkItems.length > 0 && sharedRainTrunkGeo && sharedRainCrownGeo) {
      const tm = createInstancedMesh(sharedRainTrunkGeo, barkMat, rainTrunkItems);
      const cm = createInstancedMesh(sharedRainCrownGeo, foliageMat, rainCrownItems);
      tm.name = `town-${town.id}-rain-trunks`;
      cm.name = `town-${town.id}-rain-crowns`;
      townGroup.add(tm, cm);
    }

    region.builtGroup = townGroup;
    group.add(townGroup);
    return townGroup;
  };

  /* ------------------------------------------------------------------------ */
  /*  Update (Realistic vs OVNL Vector Styling + Time-of-Day Glow)            */
  /* ------------------------------------------------------------------------ */

  const applyVisualState = (tod: TimeOfDay, vectorMode: boolean) => {
    const modeChanged = vectorMode !== lastVectorMode;
    activeVectorMode = vectorMode;

    for (const st of matStates) {
      if (modeChanged) {
        if (vectorMode) {
          st.mat.map = null;
          st.mat.normalMap = null;
          st.mat.roughnessMap = null;
          st.mat.color.setHex(st.vecColor);
          st.mat.roughness = st.vecRoughness;
          st.mat.metalness = st.vecMetalness;
        } else {
          st.mat.map = st.realMap;
          st.mat.normalMap = st.norTex;
          st.mat.roughnessMap = st.roughTex;
          if (st.norTex) st.mat.normalScale.set(st.realNormalScale, st.realNormalScale);
          st.mat.color.setHex(st.realColor);
          st.mat.roughness = st.realRoughness;
          st.mat.metalness = st.realMetalness;
        }
        st.mat.needsUpdate = true;
      }
      st.mat.emissiveIntensity = vectorMode ? st.emissiveVec[tod] : st.emissiveReal[tod];
    }

    if (modeChanged) {
      poolMat.roughness = vectorMode ? 0.65 : 0.16;
      poolMat.metalness = vectorMode ? 0.05 : 0.15;
      solarMat.roughness = vectorMode ? 0.8 : 0.24;
      solarMat.metalness = vectorMode ? 0.1 : 0.55;
      sintexMat.roughness = vectorMode ? 0.86 : 0.46;
      foliageMat.roughness = vectorMode ? 0.92 : 0.84;
    }

    poolMat.emissiveIntensity =
      tod === 'night' ? (vectorMode ? 0.25 : 0.42) : tod === 'sunset' ? 0.24 : 0.12;
    lampGlowMat.emissiveIntensity =
      tod === 'night'
        ? vectorMode
          ? 1.15
          : 1.9
        : tod === 'sunset'
          ? vectorMode
            ? 0.85
            : 1.35
          : tod === 'dawn'
            ? 0.45
            : 0.05;

    lastTod = tod;
    lastVectorMode = vectorMode;
  };

  applyVisualState('sunset', false);

  return {
    group,
    update(
      elapsed: number,
      tod: TimeOfDay,
      isVectorMode = false,
      playerWorldX?: number,
      playerWorldZ?: number,
      camZoom?: number,
    ) {
      if (disposed) return;

      // Hide town phototextures cleanly in Vector mode so they never Z-fight with buildings-3d-vector
      if (isVectorMode) {
        group.visible = false;
        if (tod !== lastTod || isVectorMode !== lastVectorMode) {
          applyVisualState(tod, true);
        }
        return;
      }

      group.visible = true;

      if (tod !== lastTod || isVectorMode !== lastVectorMode) {
        applyVisualState(tod, false);
      }

      const camX =
        typeof playerWorldX === 'number' && Number.isFinite(playerWorldX) ? playerWorldX : 0;
      const camZ =
        typeof playerWorldZ === 'number' && Number.isFinite(playerWorldZ) ? playerWorldZ : 0;
      const hasZoom = typeof camZoom === 'number' && Number.isFinite(camZoom);

      let nearestToBuild: TownRegion | null = null;
      let nearestDist = Infinity;
      let anyActive = false;

      for (const r of regions) {
        const dist = Math.hypot(camX - r.centerX, camZ - r.centerZ);
        const canLoad =
          dist <= r.radiusM + TOWN_LOAD_PAD_M && (!hasZoom || camZoom >= TOWN_LOAD_MIN_ZOOM);
        const shouldHide =
          dist > r.radiusM + TOWN_HIDE_PAD_M || (hasZoom && camZoom < TOWN_HIDE_MIN_ZOOM);

        if (r.builtGroup) {
          if (r.active && shouldHide) {
            r.active = false;
          } else if (!r.active && canLoad) {
            r.active = true;
          }
          r.builtGroup.visible = r.active;
          if (r.active) anyActive = true;
        } else if (canLoad && dist < nearestDist) {
          nearestDist = dist;
          nearestToBuild = r;
        }
      }

      // Build at most 1 town per frame (nearest eligible town first!) to prevent boot/zoom stalls
      if (nearestToBuild) {
        const built = buildTownRegion(nearestToBuild);
        nearestToBuild.active = true;
        built.visible = true;
        anyActive = true;
      }

      // Skip lamp shimmer updates when no town is visible
      if (anyActive && (tod === 'night' || tod === 'sunset')) {
        const base = tod === 'night' ? 1.9 : 1.35;
        lampGlowMat.emissiveIntensity = base + Math.sin(elapsed * 2.6) * 0.08;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const seenGeo = new Set<THREE.BufferGeometry>();
      for (const g of ownedGeos) {
        if (!seenGeo.has(g)) {
          seenGeo.add(g);
          g.dispose();
        }
      }
      for (const m of ownedMats) m.dispose();
      for (const t of ownedTexs) t.dispose();
      ownedGeos.length = 0;
      ownedMats.length = 0;
      ownedTexs.length = 0;
      for (const r of regions) {
        r.geos.length = 0;
        r.builtGroup = null;
        r.active = false;
      }
      group.clear();
    },
  };
}
