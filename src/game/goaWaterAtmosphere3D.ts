import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import type { TimeOfDay } from '../types/goa';

export interface WaterAtmosphereController {
  group: THREE.Group;
  update: (
    elapsed: number,
    tod: TimeOfDay,
    playerWorldX: number,
    playerWorldZ: number,
    camZoom?: number,
  ) => void;
  dispose: () => void;
}

interface RawWaterPoly {
  n?: string;
  kind?: string;
  ring: Array<[number, number]>;
  holes?: Array<Array<[number, number]>>;
}

interface RawWaterPolysFile {
  polygons?: RawWaterPoly[];
}

interface RawRiverPath {
  n: string;
  p: number[];
}

interface GoaMetaSubset {
  origin: {
    lat: number;
    lon: number;
    mPerDegLat: number;
    mPerDegLon: number;
  };
}

interface TodAtmospherePalette {
  deepWater: THREE.Color;
  estuaryWater: THREE.Color;
  shallowTint: THREE.Color;
  skyZenith: THREE.Color;
  skyHorizon: THREE.Color;
  sunDir: THREE.Vector3; // unit vector toward sun/moon for water specular glitter
  celestialDir: THREE.Vector3; // unit vector toward visible sun/moon disc
  sunColor: THREE.Color;
  glitterColor: THREE.Color;
  glitterStrength: number;
  haloColor: THREE.Color;
  haloStrength: number;
  discColor: THREE.Color;
  discRadius: number;
  discStrength: number;
  isMoon: boolean;
  starOpacity: number;
  cloudLight: THREE.Color;
  cloudRim: THREE.Color;
  cloudShadow: THREE.Color;
  cloudOpacity: number;
  hazeColor: THREE.Color;
  hazeOpacity: number;
  birdTopColor: THREE.Color;
  birdBottomColor: THREE.Color;
  birdTipColor: THREE.Color;
  waveAmp: number;
  alphaBias: number;
}

// Shared anchor matching goaMonuments3D.ts and goaLandmarks3D.ts
// Coordinate frame: +X = East, +Y = Up, +Z = North
const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const DEFAULT_META_ORIGIN: GoaMetaSubset['origin'] = {
  lat: 15.4989,
  lon: 73.8278,
  mPerDegLat: 110650.0,
  mPerDegLon: 107271.91317075327,
};

function makeMercatorLocalizer(anchorLng: number, anchorLat: number) {
  const origin = MercatorCoordinate.fromLngLat([anchorLng, anchorLat], 0);
  const meterUnit = origin.meterInMercatorCoordinateUnits();
  return {
    origin,
    meterUnit,
    toLocal(lon: number, lat: number): { x: number; z: number } {
      const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
      return {
        x: (m.x - origin.x) / meterUnit,
        z: -(m.y - origin.y) / meterUnit,
      };
    },
  };
}

function normVec3(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z).normalize();
}

const TOD_PALETTES: Record<TimeOfDay, TodAtmospherePalette> = {
  sunset: {
    deepWater: new THREE.Color('#144157'),
    estuaryWater: new THREE.Color('#215952'),
    shallowTint: new THREE.Color('#2e6c5f'),
    skyZenith: new THREE.Color('#1b4a78'),
    skyHorizon: new THREE.Color('#f5a562'),
    // Matches SKY_PRESETS.sunset.sunPos horizontal azimuth (-65, 42) = WNW over Arabian Sea
    sunDir: normVec3(-65, 19, 42),
    celestialDir: normVec3(-65, 13.5, 42),
    sunColor: new THREE.Color('#ffd08a'),
    glitterColor: new THREE.Color('#ffcf87'),
    glitterStrength: 0.56,
    haloColor: new THREE.Color('#f7964a'),
    haloStrength: 0.72,
    discColor: new THREE.Color('#fff0c9'),
    discRadius: 0.048,
    discStrength: 1.15,
    isMoon: false,
    starOpacity: 0.09,
    cloudLight: new THREE.Color('#ffd09f'),
    cloudRim: new THREE.Color('#ffa261'),
    cloudShadow: new THREE.Color('#5a5672'),
    cloudOpacity: 0.44,
    hazeColor: new THREE.Color('#f5a05e'),
    hazeOpacity: 0.34,
    birdTopColor: new THREE.Color('#ffe8cf'),
    birdBottomColor: new THREE.Color('#c89c87'),
    birdTipColor: new THREE.Color('#3b3944'),
    waveAmp: 1.0,
    alphaBias: 0.0,
  },
  noon: {
    deepWater: new THREE.Color('#13587b'),
    estuaryWater: new THREE.Color('#216a62'),
    shallowTint: new THREE.Color('#378b7e'),
    skyZenith: new THREE.Color('#2173bc'),
    skyHorizon: new THREE.Color('#c7e7f7'),
    sunDir: normVec3(-28, 72, 36),
    celestialDir: normVec3(-28, 56, 36),
    sunColor: new THREE.Color('#fffaf0'),
    glitterColor: new THREE.Color('#f6fbff'),
    glitterStrength: 0.48,
    haloColor: new THREE.Color('#dff2ff'),
    haloStrength: 0.38,
    discColor: new THREE.Color('#fffdf5'),
    discRadius: 0.036,
    discStrength: 0.95,
    isMoon: false,
    starOpacity: 0.0,
    cloudLight: new THREE.Color('#ffffff'),
    cloudRim: new THREE.Color('#eef7ff'),
    cloudShadow: new THREE.Color('#8ea9bf'),
    cloudOpacity: 0.38,
    hazeColor: new THREE.Color('#d3ebf8'),
    hazeOpacity: 0.14,
    birdTopColor: new THREE.Color('#f7f8fa'),
    birdBottomColor: new THREE.Color('#b8c3ce'),
    birdTipColor: new THREE.Color('#39414a'),
    waveAmp: 0.88,
    alphaBias: 0.0,
  },
  dawn: {
    deepWater: new THREE.Color('#1c445c'),
    estuaryWater: new THREE.Color('#245a5a'),
    shallowTint: new THREE.Color('#3a736e'),
    skyZenith: new THREE.Color('#2b4770'),
    skyHorizon: new THREE.Color('#f5c2ae'),
    sunDir: normVec3(68, 18, 24),
    celestialDir: normVec3(68, 12.5, 24),
    sunColor: new THREE.Color('#ffd9b8'),
    glitterColor: new THREE.Color('#ffcaa0'),
    glitterStrength: 0.46,
    haloColor: new THREE.Color('#f2b4a0'),
    haloStrength: 0.56,
    discColor: new THREE.Color('#fff0df'),
    discRadius: 0.044,
    discStrength: 1.0,
    isMoon: false,
    starOpacity: 0.18,
    cloudLight: new THREE.Color('#ffe0cf'),
    cloudRim: new THREE.Color('#f3b0a2'),
    cloudShadow: new THREE.Color('#646684'),
    cloudOpacity: 0.42,
    hazeColor: new THREE.Color('#efc1b0'),
    hazeOpacity: 0.28,
    birdTopColor: new THREE.Color('#f9e7df'),
    birdBottomColor: new THREE.Color('#aa9aa8'),
    birdTipColor: new THREE.Color('#383946'),
    waveAmp: 0.78,
    alphaBias: 0.0,
  },
  night: {
    deepWater: new THREE.Color('#04111f'),
    estuaryWater: new THREE.Color('#061a24'),
    shallowTint: new THREE.Color('#0c2931'),
    skyZenith: new THREE.Color('#050f1d'),
    skyHorizon: new THREE.Color('#132a46'),
    sunDir: normVec3(-40, 26, 46),
    celestialDir: normVec3(-40, 18, 46),
    sunColor: new THREE.Color('#a9cbff'),
    glitterColor: new THREE.Color('#9ec4f5'),
    glitterStrength: 0.92,
    haloColor: new THREE.Color('#4a72a8'),
    haloStrength: 0.36,
    discColor: new THREE.Color('#e4eeff'),
    discRadius: 0.036,
    discStrength: 0.92,
    isMoon: true,
    starOpacity: 0.95,
    cloudLight: new THREE.Color('#425978'),
    cloudRim: new THREE.Color('#6887b0'),
    cloudShadow: new THREE.Color('#0d1a2c'),
    cloudOpacity: 0.24,
    hazeColor: new THREE.Color('#132a46'),
    hazeOpacity: 0.16,
    birdTopColor: new THREE.Color('#6f829a'),
    birdBottomColor: new THREE.Color('#2d3a4b'),
    birdTipColor: new THREE.Color('#161c24'),
    waveAmp: 0.72,
    alphaBias: 0.04,
  },
};

// Preallocated scratch vectors to avoid per-frame allocations inside onBeforeRender
const _tmpEyeH = new THREE.Vector4();
const _tmpNear = new THREE.Vector4();
const _tmpRight = new THREE.Vector4();
const _tmpUp = new THREE.Vector4();
const _tmpCamRight = new THREE.Vector3();
const _tmpCamUp = new THREE.Vector3();
const _tmpWorldUp = new THREE.Vector3(0, 1, 0);

/**
 * Extracts exact camera eye position and screen-aligned right/up/forward vectors
 * in landmarks3D local meter space from MapLibre's combined projectionMatrixInverse
 * (necessary because threeCamera.matrixWorld is identity inside CustomLayerInterface).
 */
function extractCameraState(
  camera: THREE.Camera,
  fallbackX: number,
  fallbackZ: number,
  outEye: THREE.Vector3,
  outRight: THREE.Vector3,
  outUp: THREE.Vector3,
  outFwd: THREE.Vector3,
): void {
  const invP = camera.projectionMatrixInverse;
  _tmpEyeH.set(0, 0, 1, 0).applyMatrix4(invP);
  if (
    Math.abs(_tmpEyeH.w) > 1e-7 &&
    Number.isFinite(_tmpEyeH.x / _tmpEyeH.w) &&
    Number.isFinite(_tmpEyeH.y / _tmpEyeH.w) &&
    Number.isFinite(_tmpEyeH.z / _tmpEyeH.w)
  ) {
    const ex = _tmpEyeH.x / _tmpEyeH.w;
    const ey = _tmpEyeH.y / _tmpEyeH.w;
    const ez = _tmpEyeH.z / _tmpEyeH.w;
    if (Math.hypot(ex, ey, ez) < 120000) {
      outEye.set(ex, Math.max(ey, 1.5), ez);
    } else {
      outEye.set(fallbackX, 45, fallbackZ);
    }
  } else {
    outEye.set(fallbackX, 45, fallbackZ);
  }

  _tmpNear.set(0, 0, -1, 1).applyMatrix4(invP);
  _tmpRight.set(1, 0, -1, 1).applyMatrix4(invP);
  _tmpUp.set(0, 1, -1, 1).applyMatrix4(invP);

  if (
    Math.abs(_tmpNear.w) > 1e-7 &&
    Math.abs(_tmpRight.w) > 1e-7 &&
    Math.abs(_tmpUp.w) > 1e-7
  ) {
    const nx = _tmpNear.x / _tmpNear.w;
    const ny = _tmpNear.y / _tmpNear.w;
    const nz = _tmpNear.z / _tmpNear.w;

    outRight.set(
      _tmpRight.x / _tmpRight.w - nx,
      _tmpRight.y / _tmpRight.w - ny,
      _tmpRight.z / _tmpRight.w - nz,
    );
    outUp.set(
      _tmpUp.x / _tmpUp.w - nx,
      _tmpUp.y / _tmpUp.w - ny,
      _tmpUp.z / _tmpUp.w - nz,
    );
    if (outRight.lengthSq() > 1e-8 && outUp.lengthSq() > 1e-8) {
      outRight.normalize();
      outUp.normalize();
      outFwd.set(nx - outEye.x, ny - outEye.y, nz - outEye.z);
      if (outFwd.lengthSq() > 1e-8) outFwd.normalize();
      else outFwd.crossVectors(outUp, outRight).normalize();
      return;
    }
  }

  outRight.set(1, 0, 0);
  outUp.copy(_tmpWorldUp);
  outFwd.set(0, 0, 1);
}

// =============================================================================
// 1. WATER GEOMETRY BUILDERS (OSM polygons + river ribbon / ocean fallback)
// =============================================================================

interface WaterMeshBuffers {
  positions: number[];
  waterTypes: number[]; // 0 = river/estuary emerald-teal, 1 = Arabian Sea deep blue-teal
  shoreFactors: number[]; // 0 = shoreline bank, 1 = open deep water
  indices: number[];
}

function createEmptyBuffers(): WaterMeshBuffers {
  return { positions: [], waterTypes: [], shoreFactors: [], indices: [] };
}

function dedupeRing(ring: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < ring.length; i++) {
    const pt = ring[i];
    if (!pt || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 1e-6) continue;
    }
    out.push([pt[0], pt[1]]);
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) {
      out.pop();
    }
  }
  return out;
}

function ringSignedArea(pts: THREE.Vector2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function classifyWaterType(kind: string | undefined, name: string | undefined, avgLon: number): number {
  const k = (kind ?? '').toLowerCase();
  const n = (name ?? '').toLowerCase();
  if (k === 'ocean' || k === 'sea' || k === 'coast' || k === 'coastline') return 1.0;
  if (k === 'bay' || n.includes('arabian') || n.includes('mormugao bay')) return 0.88;
  // Transition estuary waters organically toward deeper Arabian Sea blue west of Panaji
  if (avgLon < 73.79) return 0.72;
  if (avgLon < 73.835) return 0.36;
  return 0.08;
}

function appendPolygonToBuffers(
  buf: WaterMeshBuffers,
  poly: RawWaterPoly,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  waterY: number,
): boolean {
  const cleaned = dedupeRing(poly.ring);
  if (cleaned.length < 3) return false;

  let avgLon = 0;
  const contour: THREE.Vector2[] = [];
  for (const [lon, lat] of cleaned) {
    avgLon += lon;
    const p = loc.toLocal(lon, lat);
    contour.push(new THREE.Vector2(p.x, p.z));
  }
  avgLon /= cleaned.length;

  const area = Math.abs(ringSignedArea(contour));
  if (area < 40) return false;

  // Ensure CCW winding for ShapeUtils triangulation
  if (ringSignedArea(contour) < 0) contour.reverse();

  const holes: THREE.Vector2[][] = [];
  if (poly.holes && poly.holes.length > 0) {
    for (const hRaw of poly.holes) {
      const hClean = dedupeRing(hRaw);
      if (hClean.length < 3) continue;
      const hPts = hClean.map(([lon, lat]) => {
        const p = loc.toLocal(lon, lat);
        return new THREE.Vector2(p.x, p.z);
      });
      if (Math.abs(ringSignedArea(hPts)) < 25) continue;
      if (ringSignedArea(hPts) > 0) hPts.reverse();
      holes.push(hPts);
    }
  }

  let faces: number[][];
  try {
    faces = THREE.ShapeUtils.triangulateShape(contour, holes);
  } catch {
    return false;
  }
  if (!faces.length) return false;

  const wType = classifyWaterType(poly.kind, poly.n, avgLon);
  const baseIdx = buf.positions.length / 3;
  const allPts: THREE.Vector2[] = contour.slice();
  for (const h of holes) {
    for (const pt of h) allPts.push(pt);
  }

  // Open water polygons carry near-full shore factor so crisp shorelines stay intact
  // without leaving dark interior triangles between opposite banks.
  const shoreF = wType >= 0.8 ? 0.92 : 0.86;
  for (const pt of allPts) {
    buf.positions.push(pt.x, waterY, pt.y);
    buf.waterTypes.push(wType);
    buf.shoreFactors.push(shoreF);
  }
  for (const f of faces) {
    if (f.length !== 3) continue;
    buf.indices.push(baseIdx + f[0], baseIdx + f[1], baseIdx + f[2]);
  }
  return true;
}

/**
 * Generates a shoreline-aware Arabian Sea apron from lat 14.88..15.80 out to lon 73.60.
 * When DEM elevation lookup is available, hugs the eastern coast right down to sea level
 * so beaches and headlands are never covered by flat ocean quads.
 */
function appendArabianSeaApron(
  buf: WaterMeshBuffers,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  getElevationM: ((lat: number, lon: number) => number) | undefined,
  waterY: number,
): void {
  const latStart = 14.88;
  const latEnd = 15.80;
  const latSteps = 115;
  const westLon = 73.58;
  const dLat = (latEnd - latStart) / latSteps;

  const shoreLons: number[] = [];
  for (let i = 0; i <= latSteps; i++) {
    const lat = latStart + i * dLat;
    let shoreLon = 73.79;
    if (getElevationM) {
      // Scan west-to-east with coarser + refined step to hug Goa's real coast cleanly
      // while cutting startup DEM samples roughly in half
      let found = 74.12;
      for (let lon = 73.64; lon <= 74.12; lon += 0.008) {
        if (getElevationM(lat, lon) > 1.6) {
          found = lon;
          break;
        }
      }
      let refined = found;
      for (let lon = Math.max(73.64, found - 0.008); lon <= found; lon += 0.0012) {
        if (getElevationM(lat, lon) > 1.6) {
          refined = lon;
          break;
        }
      }
      // Keep slightly seaward near coarse DEM shorelines so beaches stay golden & dry
      shoreLon = Math.max(73.64, refined - 0.0012);
    } else {
      // Clean approximation of Goa's north-south coastal curve (Terekhol -> Aguada -> Mormugao -> Palolem)
      const t = (lat - latStart) / (latEnd - latStart);
      shoreLon = 74.06 - t * 0.40;
      if (lat > 15.40 && lat < 15.46) shoreLon += 0.06; // Mormugao Bay pocket
    }
    shoreLons.push(shoreLon);
  }

  // Smooth coastline slightly to eliminate DEM staircase notches
  const smoothShore: number[] = shoreLons.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = Math.max(0, Math.min(latSteps, i + k));
      sum += shoreLons[idx];
      count++;
    }
    return sum / count;
  });

  // 4 longitudinal bands: deep ocean -> outer shelf -> surf approach -> shoreline edge
  const fracCols = [0.0, 0.45, 0.84, 0.96, 1.0];
  const shoreVals = [1.0, 1.0, 0.88, 0.36, 0.0];
  const typeVals = [1.0, 1.0, 0.96, 0.88, 0.78];
  const cols = fracCols.length;
  const baseIdx = buf.positions.length / 3;

  for (let i = 0; i <= latSteps; i++) {
    const lat = latStart + i * dLat;
    const eastLon = smoothShore[i];
    for (let c = 0; c < cols; c++) {
      const lon = westLon + (eastLon - westLon) * fracCols[c];
      const p = loc.toLocal(lon, lat);
      buf.positions.push(p.x, waterY, p.z);
      buf.waterTypes.push(typeVals[c]);
      buf.shoreFactors.push(shoreVals[c]);
    }
  }

  for (let i = 0; i < latSteps; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = baseIdx + i * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      buf.indices.push(a, b, d, b, e, d);
    }
  }
}

function getRiverHalfWidthM(name: string, lon: number): number {
  const n = (name || '').toLowerCase();
  if (n.includes('mandovi')) {
    if (lon < 73.815) return 520;
    if (lon < 73.845) return 310;
    if (lon < 73.885) return 220;
    if (lon < 73.94) return 155;
    if (lon < 74.00) return 95;
    return 52;
  }
  if (n.includes('zuari')) {
    if (lon < 73.86) return 920;
    if (lon < 73.915) return 440;
    if (lon < 73.96) return 240;
    if (lon < 74.02) return 120;
    return 55;
  }
  if (n.includes('chapora')) return lon < 73.78 ? 175 : lon < 73.84 ? 95 : 42;
  if (n.includes('terekhol')) return lon < 73.72 ? 150 : 65;
  if (n.includes('sal')) return lon < 73.955 ? 85 : 38;
  if (n.includes('talpona') || n.includes('galgibaga')) return lon < 74.05 ? 78 : 34;
  if (n.includes('baga')) return lon < 73.76 ? 38 : 20;
  if (n.includes('nerul')) return 36;
  if (n.includes('mapusa') || n.includes('naroa') || n.includes('cudnem') || n.includes('valvanti')) return 34;
  if (n.includes('mhadei') || n.includes('khandepar') || n.includes('kushavati')) return 30;
  return 24;
}

/**
 * Smooth ribbon triangulation for a polyline with bank-edge feathering (aShoreFactor 0 -> 1 -> 0).
 */
function appendRiverRibbon(
  buf: WaterMeshBuffers,
  pointsLonLat: Array<[number, number]>,
  name: string,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  getElevationM: ((lat: number, lon: number) => number) | undefined,
  waterY: number,
): void {
  if (pointsLonLat.length < 2) return;

  // Subdivide long segments lightly and convert to local coordinates
  const pts: Array<{ x: number; z: number; lon: number; lat: number; hw: number }> = [];
  for (let i = 0; i < pointsLonLat.length; i++) {
    const [lon, lat] = pointsLonLat[i];
    if (getElevationM && !name.toLowerCase().includes('mandovi') && !name.toLowerCase().includes('zuari')) {
      const elev = getElevationM(lat, lon);
      if (elev > 26 && !name) continue;
    }
    const p = loc.toLocal(lon, lat);
    const hw = getRiverHalfWidthM(name, lon);
    if (pts.length === 0 || Math.hypot(p.x - pts[pts.length - 1].x, p.z - pts[pts.length - 1].z) > 8) {
      pts.push({ x: p.x, z: p.z, lon, lat, hw });
    }
  }
  if (pts.length < 2) return;

  // 4-strip cross-section: left edge (0) -> left mid (0.95) -> right mid (0.95) -> right edge (0)
  const baseIdx = buf.positions.length / 3;
  const cols = 4;

  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const nx = -tz;
    const nz = tx;

    const p = pts[i];
    const innerFrac = 0.68;
    const wType = classifyWaterType('river', name, p.lon);
    const offsets = [-p.hw, -p.hw * innerFrac, p.hw * innerFrac, p.hw];
    const shores = [0.0, 0.94, 0.94, 0.0];

    for (let c = 0; c < cols; c++) {
      buf.positions.push(p.x + nx * offsets[c], waterY, p.z + nz * offsets[c]);
      buf.waterTypes.push(wType);
      buf.shoreFactors.push(shores[c]);
    }
  }

  for (let i = 0; i < pts.length - 1; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = baseIdx + i * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      buf.indices.push(a, b, d, b, e, d);
    }
  }
}

function buildWaterGeometryFromBuffers(buf: WaterMeshBuffers): THREE.BufferGeometry | null {
  if (buf.indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('aWaterType', new THREE.Float32BufferAttribute(buf.waterTypes, 1));
  geo.setAttribute('aShoreFactor', new THREE.Float32BufferAttribute(buf.shoreFactors, 1));
  geo.setIndex(buf.indices);
  geo.computeBoundingSphere();
  return geo;
}

// =============================================================================
// 2. PROCEDURAL TEXTURES (Clouds + Moon)
// =============================================================================

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates wispy multi-lobe tropical cumulus CanvasTextures with an organic sunlit
 * top crown and flattened convective base so clouds never look like round ovals.
 */
function createCloudTexture(variant: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }

  ctx.clearRect(0, 0, w, h);
  const rng = createSeededRng(4109 + variant * 1337);

  // Store soft alpha field + top-lit shade factor so lighting responds cleanly to TOD
  const img = ctx.createImageData(w, h);
  const d = img.data;

  // Build organic cloud lobes matching coastal cumulus silhouettes
  const lobes: Array<{ cx: number; cy: number; rx: number; ry: number; amp: number }> = [];
  const baseCount = 11 + (variant % 3) * 2;
  for (let i = 0; i < baseCount; i++) {
    const u = i / Math.max(1, baseCount - 1);
    const arch = Math.sin(u * Math.PI);
    const cx = 0.14 + u * 0.72 + (rng() - 0.5) * 0.08;
    const cy = 0.62 - arch * (0.16 + rng() * 0.16) + (rng() - 0.5) * 0.08;
    const rx = 0.09 + arch * 0.09 + rng() * 0.05;
    const ry = 0.11 + arch * 0.14 + rng() * 0.05;
    lobes.push({ cx, cy, rx, ry, amp: 0.65 + rng() * 0.45 });
  }
  // Extra billowing top turrets
  for (let i = 0; i < 4; i++) {
    const cx = 0.30 + rng() * 0.40;
    const cy = 0.34 + rng() * 0.16;
    const r = 0.08 + rng() * 0.06;
    lobes.push({ cx, cy, rx: r * 1.15, ry: r, amp: 0.55 + rng() * 0.35 });
  }

  const p1 = rng() * 6.28;
  const p2 = rng() * 6.28;
  const p3 = rng() * 6.28;

  for (let y = 0; y < h; y++) {
    const ny = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const nx = x / (w - 1);
      let field = 0;
      for (let i = 0; i < lobes.length; i++) {
        const l = lobes[i];
        const dx = (nx - l.cx) / l.rx;
        const dy = (ny - l.cy) / l.ry;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < 1.0) {
          const f = 1.0 - dist2;
          field += f * f * l.amp;
        }
      }

      // Cheap harmonic fbm wisp breakup so silhouette feels fluffy, never geometric
      const wisp =
        Math.sin(nx * 19.0 + p1) * Math.cos(ny * 14.0 + p2) * 0.14 +
        Math.sin(nx * 37.0 - ny * 29.0 + p3) * 0.08 +
        Math.cos(nx * 61.0 + ny * 47.0 + p1) * 0.04;

      // Flatten bottom slightly like humid tropical marine cumulus base
      const flatBase = Math.min(1.0, Math.max(0.0, (0.80 - ny) / 0.17));
      // Guarantee strict zero alpha at image border
      const edgeX = Math.min(1.0, Math.min(nx, 1.0 - nx) / 0.10);
      const edgeY = Math.min(1.0, Math.min(ny, 1.0 - ny) / 0.10);
      const border = Math.min(edgeX, edgeY);

      const density = (field + wisp * Math.min(1.0, field * 1.4)) * flatBase * border;
      const alpha = Math.max(0, Math.min(1, (density - 0.18) / 0.72));

      // Encode R = vertical light height (1 top crown -> 0 shaded base), G = density softness, B = rim mask
      const crownShade = Math.max(0, Math.min(1, 1.0 - (ny - 0.20) / 0.58 + (density < 0.55 ? 0.16 : -0.06)));
      const rim = Math.max(0, Math.min(1, (1.0 - alpha) * 1.6 * crownShade + (1.0 - Math.min(1, field * 0.9)) * 0.45));

      const idx = (y * w + x) * 4;
      d[idx] = Math.round(crownShade * 255);
      d[idx + 1] = Math.round(Math.min(1, density) * 255);
      d[idx + 2] = Math.round(rim * 255);
      d[idx + 3] = Math.round(alpha * alpha * (3 - 2 * alpha) * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createMoonTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const rng = createSeededRng(7717);
  const img = ctx.createImageData(size, size);
  const d = img.data;

  // Subtle lunar maria patches
  const maria = Array.from({ length: 12 }, () => ({
    x: 0.25 + rng() * 0.5,
    y: 0.25 + rng() * 0.5,
    r: 0.08 + rng() * 0.16,
    dark: 0.12 + rng() * 0.16,
  }));

  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r2 = nx * nx + ny * ny;
      const idx = (y * size + x) * 4;
      if (r2 > 1.0) {
        d[idx] = 0;
        d[idx + 1] = 0;
        d[idx + 2] = 0;
        d[idx + 3] = 0;
        continue;
      }
      const nz = Math.sqrt(Math.max(0.0, 1.0 - r2));
      // Soft limb darkening
      let lum = 0.78 + 0.22 * nz;
      const ux = x / (size - 1);
      const uy = y / (size - 1);
      for (let i = 0; i < maria.length; i++) {
        const m = maria[i];
        const md = Math.hypot(ux - m.x, uy - m.y) / m.r;
        if (md < 1.0) lum -= m.dark * (1.0 - md * md);
      }
      lum = Math.max(0.45, Math.min(1.0, lum));
      const edge = Math.min(1.0, (1.0 - Math.sqrt(r2)) / 0.08);
      d[idx] = Math.round(lum * 238);
      d[idx + 1] = Math.round(lum * 244);
      d[idx + 2] = Math.round(lum * 255);
      d[idx + 3] = Math.round(edge * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// =============================================================================
// 3. WATER SHADER (4-octave Gerstner/analytical-normal + Fresnel + Glitter)
// =============================================================================

const WATER_VERT = /* glsl */ `
attribute float aWaterType;
attribute float aShoreFactor;

varying vec3 vWorldPos;
varying float vWaterType;
varying float vShoreFactor;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWaterType = aWaterType;
  vShoreFactor = aShoreFactor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uEyePos;
uniform vec3 uDeepWater;
uniform vec3 uEstuaryWater;
uniform vec3 uShallowTint;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSunDir;
uniform vec3 uGlitterColor;
uniform float uGlitterStrength;
uniform float uWaveAmp;
uniform float uAlphaBias;

varying vec3 vWorldPos;
varying float vWaterType;
varying float vShoreFactor;

// Analytical wave derivative octave (no dFdx/dFdy -> silky smooth on SwiftShader & WebGL2)
vec2 waveGrad(vec2 p, vec2 dir, float freq, float speed, float amp, float time, float phase) {
  float theta = dot(p, dir) * freq + time * speed + phase;
  float s = sin(theta);
  float c = cos(theta);
  // Slightly peaked trochoidal crest shaping for real coastal sea chop
  float slope = (c + 0.34 * cos(2.0 * theta - 0.35)) * freq * amp;
  // Subtle cross-modulation keeps swells organic, never striped sine sheets
  float crest = 0.85 + 0.15 * s;
  return dir * (slope * crest);
}

void main() {
  // Wrap coordinates safely around a large period to preserve float precision 30km from Panaji
  vec2 p = mod(vWorldPos.xz, 3141.59265);

  vec3 toEye = uEyePos - vWorldPos;
  float viewDist = max(length(toEye), 0.5);
  vec3 V = toEye / viewDist;

  // Attenuate fine capillary ripples smoothly with distance to eliminate horizon shimmer aliasing
  float midFade = 1.0 - smoothstep(450.0, 4200.0, viewDist);
  float fineFade = 1.0 - smoothstep(140.0, 1400.0, viewDist);
  float t = uTime;

  // 4 primary directional swell/chop octaves + 2 fine Arabian Sea capillary ripples
  vec2 grad = vec2(0.0);
  float ampScale = uWaveAmp * mix(0.68, 1.15, vWaterType);

  // 1. Prevailing SW Arabian Sea coastal swell rolling ENE into Goa beaches
  grad += waveGrad(p, normalize(vec2(0.86, 0.51)), 0.045, 1.15, 0.42 * ampScale, t, 0.0);
  // 2. Refracted estuary / headland cross-swell
  grad += waveGrad(p, normalize(vec2(0.32, -0.95)), 0.088, 1.62, 0.24 * ampScale, t, 1.7);
  // 3. Sea-breeze diagonal chop
  grad += waveGrad(p, normalize(vec2(-0.68, 0.73)), 0.175, 2.25, 0.14 * ampScale * (0.35 + 0.65 * midFade), t, 3.1);
  // 4. Short estuary wavelet cross-interference
  grad += waveGrad(p, normalize(vec2(0.94, -0.34)), 0.34, 2.85, 0.085 * ampScale * (0.25 + 0.75 * midFade), t, 4.9);

  // 5-6. Fine sun-sparkle capillary shimmer
  grad += waveGrad(p, normalize(vec2(-0.24, -0.97)), 0.78, 3.7, 0.042 * ampScale * fineFade, t, 0.9);
  grad += waveGrad(p, normalize(vec2(0.61, 0.79)), 1.32, 4.4, 0.025 * ampScale * fineFade, t, 2.3);

  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));

  // Physical water Schlick Fresnel (F0 = 0.02, IOR = 1.333) using safe integer multiplication
  float NdotV = clamp(dot(N, V), 0.001, 1.0);
  float omt = 1.0 - NdotV;
  float omt2 = omt * omt;
  float fresnel = 0.02 + 0.98 * (omt2 * omt2 * omt);
  fresnel = clamp(fresnel * 1.15, 0.02, 0.94);

  // Sky reflection blending horizon -> zenith smoothly with grazing angle
  vec3 R = reflect(-V, N);
  float rUp = clamp(R.y, 0.0, 1.0);
  vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, sqrt(rUp));

  // Estuary emerald-teal vs deep Arabian Sea blue-teal, subtly shallower near shore
  vec3 waterBody = mix(uEstuaryWater, uDeepWater, clamp(vWaterType, 0.0, 1.0));
  float shoreZone = 1.0 - smoothstep(0.06, 0.48, vShoreFactor);
  waterBody = mix(waterBody, uShallowTint, shoreZone * 0.45);
  // Subtle shoreline ripple darkening right next to wet banks (gentle to avoid murky fringes over satellite imagery)
  float bankDark = mix(0.88, 1.0, smoothstep(0.0, 0.24, vShoreFactor));
  waterBody *= bankDark;

  // Dual-lobe sun/moon specular glitter path (delicate broken shimmer, never a solid yellow slab!)
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);
  float NdotH = max(dot(N, H), 0.0);
  float NdotL = max(dot(N, L), 0.0);
  float sparkleBreak = 0.55 + 0.45 * sin(dot(p, vec2(0.42, 0.78)) + t * 2.1);
  float specBroad = pow(max(NdotH, 0.0001), 42.0) * 0.16;
  float specTight = pow(max(NdotH, 0.0001), 220.0) * 0.65 * sparkleBreak;
  float glitterMask = smoothstep(0.0, 0.16, NdotL);
  float glitter = clamp((specBroad + specTight) * glitterMask * uGlitterStrength, 0.0, 0.52);

  // Gentle shoreline foam curl strictly along shallow coastal edge (Arabian Sea & banks)
  float foamWave = sin(dot(p, vec2(0.11, 0.03)) + t * 1.45) * 0.5 + 0.5;
  float foamMask = (1.0 - smoothstep(0.02, 0.20, vShoreFactor)) *
    smoothstep(0.32, 0.85, foamWave + length(grad) * 0.45) *
    mix(0.20, 0.44, vWaterType);

  vec3 col = mix(waterBody, skyRefl, fresnel * 0.58);
  col += uGlitterColor * glitter;
  col = mix(col, mix(uSkyHorizon, vec3(0.95, 0.97, 0.98), 0.55), foamMask);

  // Subtle aerial perspective toward MapLibre horizon beyond ~2.2km
  float fogF = smoothstep(1800.0, 11500.0, viewDist) * 0.45;
  col = mix(col, uSkyHorizon, fogF);

  // Seamless translucent Fresnel alpha (0.20-0.42, max 0.52) so satellite water depth stays crisp and never murky
  float baseAlpha = mix(0.20, 0.42, clamp(fresnel * 1.2 + uAlphaBias, 0.0, 1.0));
  baseAlpha = clamp(baseAlpha + glitter * 0.14 + foamMask * 0.09, 0.18, 0.52);
  float edgeFeather = smoothstep(0.0, 0.18, vShoreFactor);
  gl_FragColor = vec4(col, baseAlpha * edgeFeather);
}
`;

// =============================================================================
// 4. CELESTIAL (SUN/MOON + MIE HALO, HORIZON GLOW, STARS) SHADERS
// =============================================================================

const CELESTIAL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CELESTIAL_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uDiscColor;
uniform vec3 uHaloColor;
uniform float uHaloStrength;
uniform float uDiscStrength;
uniform float uDiscRadius;
uniform float uIsMoon;
uniform sampler2D uMoonMap;

varying vec2 vUv;

void main() {
  vec2 centered = (vUv - 0.5) * 2.0;
  float r = length(centered);
  if (r > 1.0) discard;

  // Soft exponential Mie forward-scatter halo with zero visible quad boundary
  float outerFade = pow(max(1.0 - r, 0.0001), 2.35);
  float wideGlow = exp(-r * 3.1) * outerFade * uHaloStrength * 0.65;
  float tightCorona = exp(-r * 10.5) * outerFade * uHaloStrength * 1.05;

  float discEdge = 1.0 - smoothstep(uDiscRadius * 0.82, uDiscRadius * 1.18, r);
  vec3 discCol = uDiscColor * uDiscStrength;

  float moonAlpha = 0.0;
  if (uIsMoon > 0.5) {
    vec2 mUv = centered / max(uDiscRadius * 2.0, 0.001) + 0.5;
    if (mUv.x >= 0.0 && mUv.x <= 1.0 && mUv.y >= 0.0 && mUv.y <= 1.0) {
      vec4 mSample = texture2D(uMoonMap, mUv);
      discCol = mSample.rgb * uDiscColor * uDiscStrength;
      moonAlpha = mSample.a;
    } else {
      discEdge = 0.0;
    }
  }

  vec3 col = uHaloColor * (wideGlow + tightCorona) + discCol * (uIsMoon > 0.5 ? moonAlpha : discEdge);
  float alpha = clamp(wideGlow + tightCorona + (uIsMoon > 0.5 ? moonAlpha : discEdge), 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;

uniform float uTime;

varying float vTwinkle;
varying vec3 vColor;

void main() {
  vColor = aColor;
  float tw = 0.72 + 0.28 * sin(uTime * 1.35 + aPhase) * cos(uTime * 0.63 + aPhase * 1.7);
  vTwinkle = tw;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * tw, 1.2, 4.2);
  gl_Position = projectionMatrix * mv;
}
`;

const STAR_FRAG = /* glsl */ `
precision highp float;
uniform float uOpacity;
varying float vTwinkle;
varying vec3 vColor;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float core = exp(-d * d * 5.2);
  gl_FragColor = vec4(vColor, core * vTwinkle * uOpacity);
}
`;

const HAZE_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalDir;
void main() {
  vUv = uv;
  vLocalDir = normalize(vec3(position.x, 0.0, position.z));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const HAZE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uHazeColor;
uniform vec3 uSunAzimuth;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalDir;

void main() {
  // Smooth vertical bell curve (zero top & bottom hard edges!)
  float vBell = sin(vUv.y * 3.14159265);
  vBell = vBell * vBell;
  // Directional Mie scatter peak around sun/moon compass azimuth
  float align = max(dot(normalize(vLocalDir.xz), normalize(uSunAzimuth.xz)), 0.0);
  float glow = 0.14 + 0.86 * (align * align * align);
  float alpha = vBell * glow * uOpacity;
  gl_FragColor = vec4(uHazeColor, alpha);
}
`;

// =============================================================================
// 5. INSTANCED DRIFTING TROPICAL CUMULUS CLOUDS (TRUE CAMERA BILLBOARD)
// =============================================================================

const CLOUD_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aSize;
attribute float aSeed;

uniform float uTime;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uAnchorXZ;

varying vec2 vUv;
varying float vSeed;

void main() {
  vUv = uv;
  vSeed = aSeed;

  // Gentle Arabian Sea breeze drifting clouds slowly ENE while wrapping cleanly around viewer
  vec2 breeze = vec2(9.5, 4.2) * uTime;
  vec2 span = vec2(6800.0, 6800.0);
  vec2 rel = aCenter.xz + breeze - uAnchorXZ.xz;
  rel = mod(rel + span * 0.5, span) - span * 0.5;
  vec3 worldCenter = vec3(uAnchorXZ.x + rel.x, aCenter.y, uAnchorXZ.z + rel.y);

  vec3 pos = worldCenter + uCamRight * (position.x * aSize.x) + uCamUp * (position.y * aSize.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uCloudMap;
uniform vec3 uCloudLight;
uniform vec3 uCloudRim;
uniform vec3 uCloudShadow;
uniform float uOpacity;

varying vec2 vUv;
varying float vSeed;

void main() {
  vec4 tex = texture2D(uCloudMap, vUv);
  if (tex.a < 0.015) discard;

  float crown = tex.r;
  float rim = tex.b;
  vec3 col = mix(uCloudShadow, uCloudLight, smoothstep(0.10, 0.88, crown));
  col = mix(col, uCloudRim, rim * 0.42);
  // Subtle per-puff luminance variation so neighboring clouds stay organic
  col *= 0.94 + 0.12 * fract(vSeed * 17.31);

  // Soft edge feather so cloud distance fade never snaps
  float alpha = tex.a * uOpacity * (0.82 + 0.24 * fract(vSeed * 9.73));
  gl_FragColor = vec4(col, alpha);
}
`;

// =============================================================================
// 6. INSTANCED FLOCKING COASTAL GULLS / TERNS (1 DRAW CALL, FLAPPING WINGS!)
// =============================================================================

const GULL_VERT = /* glsl */ `
attribute vec3 aColor;
attribute vec3 aOrbitCenter;
attribute vec4 aOrbitParams; // x: rx, y: rz, z: omega, w: phase
attribute float aScale;
attribute float aFlapFreq;

uniform float uTime;

varying vec3 vColor;
varying vec3 vNormalW;

void main() {
  vColor = aColor;

  float rx = aOrbitParams.x;
  float rz = aOrbitParams.y;
  float omega = aOrbitParams.z;
  float phase = aOrbitParams.w;
  float ang = uTime * omega + phase;

  // Sweeping thermal circle position + gentle vertical thermal bob
  float ca = cos(ang);
  float sa = sin(ang);
  vec3 center = vec3(
    aOrbitCenter.x + ca * rx,
    aOrbitCenter.y + sin(uTime * 0.42 + phase * 2.1) * 5.5,
    aOrbitCenter.z + sa * rz
  );

  // Exact orbital tangent (+Z local = beak/forward)
  vec3 fwd = normalize(vec3(-sa * rx * omega, 0.0, ca * rz * omega));
  vec3 upAxis = vec3(0.0, 1.0, 0.0);

  // Graceful bank strictly inward toward thermal center regardless of handedness
  vec3 inward = normalize(vec3(-ca * rz, 0.0, -sa * rx));
  float absBank = min(abs(omega) * 1.55, 0.42);
  vec3 bankedUp = normalize(upAxis + inward * absBank);
  vec3 bankedRight = normalize(cross(fwd, bankedUp));

  // Interleave short gentle flapping bursts with calm coastal glides
  vec3 lp = position;
  float distOut = abs(lp.x);
  if (distOut > 0.12) {
    float glideWindow = smoothstep(0.18, 0.65, sin(uTime * 0.48 + phase * 3.3) * 0.5 + 0.5);
    float flapPhase = uTime * aFlapFreq + phase * 5.0;
    float wingElbow = sin(flapPhase) * 0.42 * glideWindow + 0.09 * (1.0 - glideWindow);
    float tipLag = sin(flapPhase - 0.85) * 0.34 * glideWindow;
    float innerSpan = clamp((distOut - 0.12) / 0.58, 0.0, 1.0);
    float outerSpan = clamp((distOut - 0.62) / 0.68, 0.0, 1.0);
    lp.y += wingElbow * innerSpan + tipLag * outerSpan;
  }

  lp *= aScale;
  vec3 worldPos = center + bankedRight * lp.x + bankedUp * lp.y + fwd * lp.z;
  vec3 nLocal = normalize(normal);
  vNormalW = normalize(bankedRight * nLocal.x + bankedUp * nLocal.y + fwd * nLocal.z);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const GULL_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uTopTint;
uniform vec3 uBotTint;

varying vec3 vColor;
varying vec3 vNormalW;

void main() {
  vec3 N = normalize(vNormalW);
  float hemi = N.y * 0.5 + 0.5;
  float ndl = max(dot(N, normalize(uSunDir)), 0.0);
  vec3 ambient = mix(uBotTint, uTopTint, hemi);
  vec3 col = vColor * (ambient * 0.72 + uSunColor * ndl * 0.48);
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Builds a sleek sculpted seagull/tern geometry with swept cranked wings, tapered
 * body, tail fan, and vertex colors (pearl-white belly, cool grey mantle, charcoal wingtips).
 */
function buildGullGeometry(
  topColor: THREE.Color,
  bottomColor: THREE.Color,
  tipColor: THREE.Color,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    ca: THREE.Color,
    cb: THREE.Color,
    cc: THREE.Color,
  ) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };

  // Fuselage (nose at +Z, tail at -Z)
  const nose: [number, number, number] = [0, 0.02, 0.54];
  const chest: [number, number, number] = [0, -0.09, 0.14];
  const back: [number, number, number] = [0, 0.11, 0.10];
  const sideL: [number, number, number] = [-0.10, 0.0, 0.10];
  const sideR: [number, number, number] = [0.10, 0.0, 0.10];
  const tailC: [number, number, number] = [0, 0.01, -0.44];
  const tailL: [number, number, number] = [-0.14, 0.02, -0.52];
  const tailR: [number, number, number] = [0.14, 0.02, -0.52];

  // Upper body
  pushTri(nose, sideL, back, topColor, topColor, topColor);
  pushTri(nose, back, sideR, topColor, topColor, topColor);
  pushTri(back, sideL, tailC, topColor, topColor, topColor);
  pushTri(back, tailC, sideR, topColor, topColor, topColor);
  // Lower body
  pushTri(nose, chest, sideL, bottomColor, bottomColor, bottomColor);
  pushTri(nose, sideR, chest, bottomColor, bottomColor, bottomColor);
  pushTri(chest, tailC, sideL, bottomColor, bottomColor, bottomColor);
  pushTri(chest, sideR, tailC, bottomColor, bottomColor, bottomColor);
  // Tail fan
  pushTri(tailC, tailL, tailR, topColor, topColor, topColor);

  // Left & Right swept cranked gull wings
  for (const s of [-1, 1]) {
    const shF: [number, number, number] = [s * 0.09, 0.04, 0.22];
    const shB: [number, number, number] = [s * 0.09, 0.02, -0.14];
    const elF: [number, number, number] = [s * 0.62, 0.18, 0.14];
    const elB: [number, number, number] = [s * 0.56, 0.13, -0.18];
    const tip: [number, number, number] = [s * 1.28, -0.02, -0.26];

    if (s > 0) {
      pushTri(shF, shB, elF, topColor, topColor, topColor);
      pushTri(shB, elB, elF, topColor, topColor, topColor);
      pushTri(elF, elB, tip, topColor, topColor, tipColor);
    } else {
      pushTri(shF, elF, shB, topColor, topColor, topColor);
      pushTri(shB, elF, elB, topColor, topColor, topColor);
      pushTri(elF, tip, elB, topColor, tipColor, topColor);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

// =============================================================================
// MAIN LOADER
// =============================================================================

export async function loadGoaWaterAtmosphere3D(
  getElevationM?: (lat: number, lon: number) => number,
): Promise<WaterAtmosphereController> {
  const group = new THREE.Group();
  group.name = 'goa-water-atmosphere-3d';

  const loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const disposablesGeo: THREE.BufferGeometry[] = [];
  const disposablesMat: THREE.Material[] = [];
  const disposablesTex: THREE.Texture[] = [];

  const waterY = 0.18;
  const waterBuf = createEmptyBuffers();

  // Attempt 1: exact OSM water polygons from /data/goa-water-polys.json
  let hasOsmOcean = false;
  let polyCount = 0;
  try {
    const res = await fetch('/data/goa-water-polys.json');
    if (res.ok) {
      const json = (await res.json()) as RawWaterPolysFile | RawWaterPoly[];
      const polys = Array.isArray(json) ? json : (json?.polygons ?? []);
      for (const poly of polys) {
        if (!poly || !Array.isArray(poly.ring)) continue;
        const ok = appendPolygonToBuffers(waterBuf, poly, loc, waterY);
        if (ok) {
          polyCount++;
          const k = (poly.kind ?? '').toLowerCase();
          if (k === 'ocean' || k === 'sea' || k === 'coast') {
            hasOsmOcean = true;
          }
        }
      }
    }
  } catch {
    // Graceful fallback below
  }

  // Fallback: wide smooth triangulated river water ribbons from /data/goa-rivers.json
  if (polyCount === 0) {
    let origin = DEFAULT_META_ORIGIN;
    try {
      const mRes = await fetch('/data/goa-meta.json');
      if (mRes.ok) {
        const mJson = (await mRes.json()) as GoaMetaSubset;
        if (mJson?.origin?.lat && mJson?.origin?.lon) {
          origin = mJson.origin;
        }
      }
    } catch {
      // keep default origin
    }

    const metaToLonLat = (rx: number, rz: number): [number, number] => [
      origin.lon + rx / origin.mPerDegLon,
      origin.lat - rz / origin.mPerDegLat,
    ];

    try {
      const rRes = await fetch('/data/goa-rivers.json');
      if (rRes.ok) {
        const rivers = (await rRes.json()) as RawRiverPath[];
        for (const r of rivers) {
          if (!r?.p || r.p.length < 4) continue;
          const pts: Array<[number, number]> = [];
          for (let i = 0; i < r.p.length; i += 2) {
            pts.push(metaToLonLat(r.p[i], r.p[i + 1]));
          }
          appendRiverRibbon(waterBuf, pts, r.n ?? '', loc, getElevationM, waterY);
        }
      }
    } catch {
      // Still keep coastal Arabian Sea apron + estuaries below
    }

    // Ensure broad Mandovi Panaji-to-Old-Goa & Zuari New-Bridge tidal channels are seamless
    appendRiverRibbon(
      waterBuf,
      [
        [73.765, 15.495],
        [73.792, 15.497],
        [73.816, 15.502],
        [73.83645, 15.5032],
        [73.860, 15.506],
        [73.890, 15.508],
        [73.922, 15.507],
      ],
      'Mandovi',
      loc,
      undefined,
      waterY,
    );
    appendRiverRibbon(
      waterBuf,
      [
        [73.805, 15.427],
        [73.845, 15.424],
        [73.882, 15.418],
        [73.906, 15.412],
        [73.942, 15.405],
        [73.980, 15.398],
        [74.032, 15.374],
        [74.075, 15.352],
      ],
      'Zuari',
      loc,
      undefined,
      waterY,
    );
  }

  // Always cover Goa's western Arabian Sea apron if OSM file didn't include an ocean polygon
  if (!hasOsmOcean) {
    appendArabianSeaApron(waterBuf, loc, getElevationM, waterY);
  }

  // Shared live camera basis populated via onBeforeRender
  const eyePos = new THREE.Vector3(0, 45, -120);
  const camRight = new THREE.Vector3(1, 0, 0);
  const camUp = new THREE.Vector3(0, 1, 0);
  const camFwd = new THREE.Vector3(0, 0, 1);
  let playerAnchorX = 0;
  let playerAnchorZ = 0;

  const initPal = TOD_PALETTES.sunset;

  // --- A. Animated Water Surface Mesh ---
  const waterGeo = buildWaterGeometryFromBuffers(waterBuf);
  const waterMat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    uniforms: {
      uTime: { value: 0 },
      uEyePos: { value: eyePos.clone() },
      uDeepWater: { value: initPal.deepWater.clone() },
      uEstuaryWater: { value: initPal.estuaryWater.clone() },
      uShallowTint: { value: initPal.shallowTint.clone() },
      uSkyZenith: { value: initPal.skyZenith.clone() },
      uSkyHorizon: { value: initPal.skyHorizon.clone() },
      uSunDir: { value: initPal.sunDir.clone() },
      uGlitterColor: { value: initPal.glitterColor.clone() },
      uGlitterStrength: { value: initPal.glitterStrength },
      uWaveAmp: { value: initPal.waveAmp },
      uAlphaBias: { value: initPal.alphaBias },
    },
  });
  disposablesMat.push(waterMat);

  let waterMesh: THREE.Mesh | null = null;
  if (waterGeo) {
    disposablesGeo.push(waterGeo);
    waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.name = 'goa-water-surface';
    waterMesh.frustumCulled = false;
    waterMesh.renderOrder = 1;
    waterMesh.onBeforeRender = (_r, _s, camera) => {
      extractCameraState(camera, playerAnchorX, playerAnchorZ, eyePos, camRight, camUp, camFwd);
      waterMat.uniforms.uEyePos.value.copy(eyePos);
    };
    group.add(waterMesh);
  }

  // --- B. Horizon Mie Glow Skirt ---
  const hazeRadius = 2650;
  const hazeHeight = 640;
  const hazeGeo = new THREE.CylinderGeometry(hazeRadius, hazeRadius, hazeHeight, 48, 1, true);
  disposablesGeo.push(hazeGeo);
  const hazeMat = new THREE.ShaderMaterial({
    vertexShader: HAZE_VERT,
    fragmentShader: HAZE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uHazeColor: { value: initPal.hazeColor.clone() },
      uSunAzimuth: { value: initPal.celestialDir.clone() },
      uOpacity: { value: initPal.hazeOpacity },
    },
  });
  disposablesMat.push(hazeMat);
  const hazeMesh = new THREE.Mesh(hazeGeo, hazeMat);
  hazeMesh.name = 'goa-horizon-haze';
  hazeMesh.frustumCulled = false;
  hazeMesh.renderOrder = 2;
  hazeMesh.onBeforeRender = (_r, _s, camera) => {
    extractCameraState(camera, playerAnchorX, playerAnchorZ, eyePos, camRight, camUp, camFwd);
    hazeMesh.position.set(eyePos.x, hazeHeight * 0.42, eyePos.z);
    hazeMesh.updateMatrixWorld();
  };
  group.add(hazeMesh);

  // --- C. Twinkling Night Starfield ---
  const starCount = 420;
  const starPos = new Float32Array(starCount * 3);
  const starSize = new Float32Array(starCount);
  const starPhase = new Float32Array(starCount);
  const starColor = new Float32Array(starCount * 3);
  const sRng = createSeededRng(91201);
  const starRadius = 2800;
  const starPalette = [
    new THREE.Color('#dfe8ff'),
    new THREE.Color('#ffffff'),
    new THREE.Color('#ffe8c8'),
    new THREE.Color('#bfd6ff'),
  ];
  for (let i = 0; i < starCount; i++) {
    const az = sRng() * Math.PI * 2;
    const elev = 0.08 + Math.pow(sRng(), 0.72) * 1.15; // keep above horizon
    const ce = Math.cos(elev);
    starPos[i * 3] = Math.cos(az) * ce * starRadius;
    starPos[i * 3 + 1] = Math.sin(elev) * starRadius;
    starPos[i * 3 + 2] = Math.sin(az) * ce * starRadius;
    starSize[i] = 1.3 + Math.pow(sRng(), 2.2) * 2.7;
    starPhase[i] = sRng() * Math.PI * 2;
    const c = starPalette[Math.floor(sRng() * starPalette.length)];
    starColor[i * 3] = c.r;
    starColor[i * 3 + 1] = c.g;
    starColor[i * 3 + 2] = c.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(starColor, 3));
  disposablesGeo.push(starGeo);

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: initPal.starOpacity },
    },
  });
  disposablesMat.push(starMat);

  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.name = 'goa-night-stars';
  starPoints.frustumCulled = false;
  starPoints.renderOrder = 3;
  starPoints.onBeforeRender = (_r, _s, camera) => {
    extractCameraState(camera, playerAnchorX, playerAnchorZ, eyePos, camRight, camUp, camFwd);
    starPoints.position.set(eyePos.x, 0, eyePos.z);
    starPoints.updateMatrixWorld();
  };
  group.add(starPoints);

  // --- D. Sun / Moon Disc + Mie Halo ---
  const moonTex = createMoonTexture();
  disposablesTex.push(moonTex);
  const celestialGeo = new THREE.PlaneGeometry(1650, 1650);
  disposablesGeo.push(celestialGeo);

  const celestialMat = new THREE.ShaderMaterial({
    vertexShader: CELESTIAL_VERT,
    fragmentShader: CELESTIAL_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uDiscColor: { value: initPal.discColor.clone() },
      uHaloColor: { value: initPal.haloColor.clone() },
      uHaloStrength: { value: initPal.haloStrength },
      uDiscStrength: { value: initPal.discStrength },
      uDiscRadius: { value: initPal.discRadius },
      uIsMoon: { value: initPal.isMoon ? 1.0 : 0.0 },
      uMoonMap: { value: moonTex },
    },
  });
  disposablesMat.push(celestialMat);

  const celestialDirLive = initPal.celestialDir.clone();
  const celestialDist = 2600;
  const celestialMesh = new THREE.Mesh(celestialGeo, celestialMat);
  celestialMesh.name = 'goa-celestial-disc';
  celestialMesh.frustumCulled = false;
  celestialMesh.renderOrder = 4;
  celestialMesh.onBeforeRender = (_r, _s, camera) => {
    extractCameraState(camera, playerAnchorX, playerAnchorZ, eyePos, camRight, camUp, camFwd);
    celestialMesh.position.set(
      eyePos.x + celestialDirLive.x * celestialDist,
      Math.max(eyePos.y, 12) + celestialDirLive.y * celestialDist,
      eyePos.z + celestialDirLive.z * celestialDist,
    );
    // Orient quad strictly perpendicular to ray from celestial body to camera
    celestialMesh.lookAt(eyePos);
    celestialMesh.updateMatrixWorld();
  };
  group.add(celestialMesh);

  // --- E. Drifting Tropical Cumulus Cloud Puffs (3 CanvasTexture variants, true billboards!) ---
  const cloudVariants = 3;
  const cloudsPerVariant = 13; // 39 soft drifting puffs framing Panaji, Mandovi, Zuari & Ghats
  const cRng = createSeededRng(30841);

  const cloudAnchorPoints: Array<[number, number]> = [
    [73.836, 15.502], // Atal Setu / Panaji
    [73.800, 15.485], // Miramar / Arabian Sea
    [73.792, 15.450], // Dona Paula
    [73.755, 15.558], // Baga / Calangute
    [73.905, 15.414], // New Zuari
    [73.950, 15.500], // Old Goa / Ghats edge
  ];

  const cloudMats: THREE.ShaderMaterial[] = [];
  const cloudMeshes: THREE.Mesh[] = [];
  for (let v = 0; v < cloudVariants; v++) {
    const tex = createCloudTexture(v);
    disposablesTex.push(tex);

    const baseQuad = new THREE.PlaneGeometry(1, 1);
    const instGeo = new THREE.InstancedBufferGeometry();
    instGeo.index = baseQuad.index;
    instGeo.setAttribute('position', baseQuad.getAttribute('position'));
    instGeo.setAttribute('uv', baseQuad.getAttribute('uv'));
    instGeo.instanceCount = cloudsPerVariant;
    baseQuad.dispose();

    const centers = new Float32Array(cloudsPerVariant * 3);
    const sizes = new Float32Array(cloudsPerVariant * 2);
    const seeds = new Float32Array(cloudsPerVariant);

    for (let i = 0; i < cloudsPerVariant; i++) {
      const anchorLl = cloudAnchorPoints[(i + v * 2) % cloudAnchorPoints.length];
      const base = loc.toLocal(anchorLl[0], anchorLl[1]);
      // Spread across a ~6.8km wrap box so sky feels airy and balanced around Panaji & coast
      const spreadX = (cRng() - 0.5) * 6200;
      const spreadZ = (cRng() - 0.5) * 6200;
      centers[i * 3] = base.x * 0.35 + spreadX;
      centers[i * 3 + 1] = 360 + cRng() * 340;
      centers[i * 3 + 2] = base.z * 0.35 + spreadZ;

      const w = 440 + cRng() * 520;
      sizes[i * 2] = w;
      sizes[i * 2 + 1] = w * (0.36 + cRng() * 0.14);
      seeds[i] = cRng();
    }

    instGeo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centers, 3));
    instGeo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 2));
    instGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    disposablesGeo.push(instGeo);

    const cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      uniforms: {
        uTime: { value: 0 },
        uCamRight: { value: _tmpCamRight.clone() },
        uCamUp: { value: _tmpCamUp.clone() },
        uAnchorXZ: { value: new THREE.Vector3(0, 0, 0) },
        uCloudMap: { value: tex },
        uCloudLight: { value: initPal.cloudLight.clone() },
        uCloudRim: { value: initPal.cloudRim.clone() },
        uCloudShadow: { value: initPal.cloudShadow.clone() },
        uOpacity: { value: initPal.cloudOpacity },
      },
    });
    cloudMats.push(cloudMat);
    disposablesMat.push(cloudMat);

    const cloudMesh = new THREE.Mesh(instGeo, cloudMat);
    cloudMesh.name = `goa-clouds-${v}`;
    cloudMesh.frustumCulled = false;
    cloudMesh.renderOrder = 5;
    cloudMesh.onBeforeRender = (_r, _s, camera) => {
      extractCameraState(camera, playerAnchorX, playerAnchorZ, eyePos, camRight, camUp, camFwd);
      cloudMat.uniforms.uCamRight.value.copy(camRight);
      cloudMat.uniforms.uCamUp.value.copy(camUp);
      cloudMat.uniforms.uAnchorXZ.value.set(eyePos.x, 0, eyePos.z);
    };
    cloudMeshes.push(cloudMesh);
    group.add(cloudMesh);
  }

  // --- F. Flocking Coastal Birds (~42 instanced soaring gulls/terns in 1 draw call!) ---
  const birdFlocks: Array<{ lon: number; lat: number; count: number; baseY: number; rx: number; rz: number }> = [
    { lon: 73.8295, lat: 15.5024, count: 10, baseY: 36, rx: 140, rz: 105 }, // Panaji Mandovi waterfront & casino boats
    { lon: 73.8366, lat: 15.5022, count: 8, baseY: 64, rx: 180, rz: 135 },  // Atal Setu pylons
    { lon: 73.8058, lat: 15.4832, count: 7, baseY: 28, rx: 120, rz: 160 },  // Miramar Beach
    { lon: 73.8025, lat: 15.4510, count: 9, baseY: 42, rx: 155, rz: 130 },  // Dona Paula headland & bay
    { lon: 73.7512, lat: 15.5562, count: 8, baseY: 30, rx: 135, rz: 150 },  // Baga Creek / Beach
  ];
  const totalBirds = birdFlocks.reduce((sum, f) => sum + f.count, 0);

  const gullBase = buildGullGeometry(
    new THREE.Color('#f7f9fb'),
    new THREE.Color('#cdd5dd'),
    new THREE.Color('#343b45'),
  );
  const gullInstGeo = new THREE.InstancedBufferGeometry();
  gullInstGeo.setAttribute('position', gullBase.getAttribute('position'));
  gullInstGeo.setAttribute('normal', gullBase.getAttribute('normal'));
  gullInstGeo.setAttribute('aColor', gullBase.getAttribute('aColor'));
  gullInstGeo.instanceCount = totalBirds;
  gullBase.dispose();

  const bCenters = new Float32Array(totalBirds * 3);
  const bParams = new Float32Array(totalBirds * 4);
  const bScales = new Float32Array(totalBirds);
  const bFlaps = new Float32Array(totalBirds);
  const bRng = createSeededRng(55213);

  let bi = 0;
  const flockLocalCenters: Array<{ x: number; z: number }> = [];
  for (const flock of birdFlocks) {
    const fc = loc.toLocal(flock.lon, flock.lat);
    flockLocalCenters.push(fc);
    const dirSign = bRng() > 0.5 ? 1 : -1;
    for (let i = 0; i < flock.count; i++) {
      bCenters[bi * 3] = fc.x + (bRng() - 0.5) * 85;
      bCenters[bi * 3 + 1] = flock.baseY + (bRng() - 0.35) * 28;
      bCenters[bi * 3 + 2] = fc.z + (bRng() - 0.5) * 85;

      bParams[bi * 4] = flock.rx * (0.68 + bRng() * 0.65);
      bParams[bi * 4 + 1] = flock.rz * (0.68 + bRng() * 0.65);
      bParams[bi * 4 + 2] = dirSign * (0.095 + bRng() * 0.085);
      bParams[bi * 4 + 3] = bRng() * Math.PI * 2;

      bScales[bi] = 1.45 + bRng() * 0.75; // slightly expressive wingspan (~3.6-5.5m) so crisp from chase/aerial cams
      bFlaps[bi] = 4.2 + bRng() * 2.4;
      bi++;
    }
  }

  gullInstGeo.setAttribute('aOrbitCenter', new THREE.InstancedBufferAttribute(bCenters, 3));
  gullInstGeo.setAttribute('aOrbitParams', new THREE.InstancedBufferAttribute(bParams, 4));
  gullInstGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(bScales, 1));
  gullInstGeo.setAttribute('aFlapFreq', new THREE.InstancedBufferAttribute(bFlaps, 1));
  disposablesGeo.push(gullInstGeo);

  const gullMat = new THREE.ShaderMaterial({
    vertexShader: GULL_VERT,
    fragmentShader: GULL_FRAG,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: initPal.sunDir.clone() },
      uSunColor: { value: initPal.sunColor.clone() },
      uTopTint: { value: initPal.birdTopColor.clone() },
      uBotTint: { value: initPal.birdBottomColor.clone() },
    },
  });
  disposablesMat.push(gullMat);

  const gullMesh = new THREE.Mesh(gullInstGeo, gullMat);
  gullMesh.name = 'goa-coastal-gulls';
  gullMesh.frustumCulled = false;
  gullMesh.renderOrder = 6;
  group.add(gullMesh);

  // ===========================================================================
  // TOD SYNC + UPDATE + DISPOSE
  // ===========================================================================

  let lastTod: TimeOfDay | null = null;
  const applyTod = (tod: TimeOfDay) => {
    const p = TOD_PALETTES[tod];

    waterMat.uniforms.uDeepWater.value.copy(p.deepWater);
    waterMat.uniforms.uEstuaryWater.value.copy(p.estuaryWater);
    waterMat.uniforms.uShallowTint.value.copy(p.shallowTint);
    waterMat.uniforms.uSkyZenith.value.copy(p.skyZenith);
    waterMat.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
    waterMat.uniforms.uSunDir.value.copy(p.sunDir);
    waterMat.uniforms.uGlitterColor.value.copy(p.glitterColor);
    waterMat.uniforms.uGlitterStrength.value = p.glitterStrength;
    waterMat.uniforms.uWaveAmp.value = p.waveAmp;
    waterMat.uniforms.uAlphaBias.value = p.alphaBias;

    celestialDirLive.copy(p.celestialDir);
    celestialMat.uniforms.uDiscColor.value.copy(p.discColor);
    celestialMat.uniforms.uHaloColor.value.copy(p.haloColor);
    celestialMat.uniforms.uHaloStrength.value = p.haloStrength;
    celestialMat.uniforms.uDiscStrength.value = p.discStrength;
    celestialMat.uniforms.uDiscRadius.value = p.discRadius;
    celestialMat.uniforms.uIsMoon.value = p.isMoon ? 1.0 : 0.0;

    hazeMat.uniforms.uHazeColor.value.copy(p.hazeColor);
    hazeMat.uniforms.uSunAzimuth.value.copy(p.celestialDir);
    hazeMat.uniforms.uOpacity.value = p.hazeOpacity;

    starMat.uniforms.uOpacity.value = p.starOpacity;
    starPoints.visible = p.starOpacity > 0.01 && showOverheadLayers;

    for (const cm of cloudMats) {
      cm.uniforms.uCloudLight.value.copy(p.cloudLight);
      cm.uniforms.uCloudRim.value.copy(p.cloudRim);
      cm.uniforms.uCloudShadow.value.copy(p.cloudShadow);
      cm.uniforms.uOpacity.value = p.cloudOpacity;
    }

    gullMat.uniforms.uSunDir.value.copy(p.sunDir);
    gullMat.uniforms.uSunColor.value.copy(p.sunColor);
    gullMat.uniforms.uTopTint.value.copy(p.birdTopColor);
    gullMat.uniforms.uBotTint.value.copy(p.birdBottomColor);
  };

  let showOverheadLayers = true;
  let showBirdLayer = true;

  applyTod('sunset');
  lastTod = 'sunset';

  const update = (
    elapsed: number,
    tod: TimeOfDay,
    playerWorldX: number,
    playerWorldZ: number,
    camZoom?: number,
  ) => {
    playerAnchorX = playerWorldX;
    playerAnchorZ = playerWorldZ;

    if (!group.visible) return;

    const hasZoom = typeof camZoom === 'number' && Number.isFinite(camZoom);
    if (hasZoom) {
      if (showOverheadLayers && camZoom < 10.2) showOverheadLayers = false;
      else if (!showOverheadLayers && camZoom >= 10.5) showOverheadLayers = true;

      if (showBirdLayer && camZoom < 10.8) showBirdLayer = false;
      else if (!showBirdLayer && camZoom >= 11.2) showBirdLayer = true;
    } else {
      showOverheadLayers = true;
      showBirdLayer = true;
    }

    // Distance gate birds so we skip the flock draw call & shader clock when zoomed far from Panaji/Baga
    let birdsInRange = showBirdLayer;
    if (birdsInRange && Number.isFinite(playerWorldX) && Number.isFinite(playerWorldZ)) {
      birdsInRange = flockLocalCenters.some(
        (fc) => Math.hypot(playerWorldX - fc.x, playerWorldZ - fc.z) <= 16000,
      );
    }

    if (waterMesh) waterMesh.visible = showOverheadLayers;
    hazeMesh.visible = showOverheadLayers;
    celestialMesh.visible = showOverheadLayers;
    for (const cm of cloudMeshes) cm.visible = showOverheadLayers;
    gullMesh.visible = birdsInRange;

    if (tod !== lastTod) {
      lastTod = tod;
      applyTod(tod);
    } else {
      starPoints.visible = showOverheadLayers && TOD_PALETTES[tod].starOpacity > 0.01;
    }

    // Skip shader uniform updates when layers are hidden at low overhead zoom
    if (showOverheadLayers) {
      waterMat.uniforms.uTime.value = elapsed;
      if (starPoints.visible) starMat.uniforms.uTime.value = elapsed;
      for (const cm of cloudMats) {
        cm.uniforms.uTime.value = elapsed;
      }
    }
    if (birdsInRange) {
      gullMat.uniforms.uTime.value = elapsed;
    }
  };

  const dispose = () => {
    for (const g of disposablesGeo) g.dispose();
    for (const m of disposablesMat) m.dispose();
    for (const t of disposablesTex) t.dispose();
  };

  return { group, update, dispose };
}
