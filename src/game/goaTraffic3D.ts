import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import type { GoaMeta, MajorRoad, TimeOfDay } from '../types/goa';

export interface TrafficObstacle {
  x: number;
  z: number;
  radius: number;
  speedMps: number;
}

export interface GoaTrafficController {
  group: THREE.Group;
  update: (elapsed: number, tod: TimeOfDay, playerWorldX: number, playerWorldZ: number) => void;
  getTrafficObstacles: (playerX: number, playerZ: number, radiusM: number) => TrafficObstacle[];
  dispose: () => void;
}

type Archetype = 'taxi' | 'sedan' | 'ktc' | 'scooter' | 'truck';

interface BridgeSpanRaw {
  id: number;
  name: string;
  style: string;
  pts: Array<[number, number]>; // [lon, lat]
}

interface HeritageRaw {
  name: string;
  lat: number;
  lon: number;
}

interface RoadChain {
  name: string;
  cls: number;
  isBridge: boolean;
  pts: Array<[number, number]>; // [worldX, worldZ]
  len: number;
}

interface LanePath {
  id: string;
  x: Float32Array;       // Mercator local East (m)
  y: Float32Array;       // Elevation (m)
  z: Float32Array;       // Mercator local North (m)
  wx: Float32Array;      // goaMeta world X (m)
  wz: Float32Array;      // goaMeta world Z (m)
  tx: Float32Array;      // unit tangent East
  tz: Float32Array;      // unit tangent North
  pitch: Float32Array;   // slope pitch (rad, Euler.x with YXZ, +Z forward)
  dist: Float32Array;    // cumulative distance (m)
  totalLen: number;
  isBridge: boolean;
  speedMult: number;
  vehicleIndices: number[];
}

interface WheelDef {
  ox: number;
  oy: number;
  oz: number;
  radius: number;
  width: number;
}

interface LampDef {
  ox: number;
  oy: number;
  oz: number;
  sx: number;
  sy: number;
  sz: number;
}

interface ArchetypeSpec {
  halfL: number;
  halfW: number;
  collisionRadius: number;
  shadowW: number;
  shadowL: number;
  poolW: number;
  poolL: number;
  poolZ: number;
  beamW: number;
  beamL: number;
  beamY: number;
  beamZ: number;
  wheels: WheelDef[];
  headlights: LampDef[];
  taillights: LampDef[];
}

interface TrafficAgent {
  lane: LanePath;
  s: number;
  baseSpeed: number;
  speed: number;
  archetype: Archetype;
  slot: number;          // index within archetype InstancedMesh
  glassSlot: number;     // index within shared car/ktc/truck glass mesh (-1 for scooter)
  wheelOffset: number;   // start index in shared wheels InstancedMesh
  wheelSpin: number;
  wheelAngle: number;
  hlOffset: number;      // start index in shared headlight lens InstancedMesh
  tlOffset: number;      // start index in shared taillight lens InstancedMesh
  shadowSlot: number;    // index in shared contact-shadow InstancedMesh
  poolSlot: number;      // index in shared headlight-pool InstancedMesh
  beamSlot: number;      // index in shared headlight-beam InstancedMesh
  curWx: number;
  curWz: number;
  bobPhase: number;
  curScale: number;
}

interface FerryRig {
  group: THREE.Group;
  bowRamp: THREE.Group;
  sternRamp: THREE.Group;
  wakeMesh: THREE.Mesh;
  wakeMat: THREE.MeshBasicMaterial;
  cabinGlowMat: THREE.MeshStandardMaterial;
  deckLampMat: THREE.MeshStandardMaterial;
  navRedMat: THREE.MeshStandardMaterial;
  navGreenMat: THREE.MeshStandardMaterial;
  navWhiteMat: THREE.MeshStandardMaterial;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  headingNorth: number;
  length: number;
  crossingDist: number;
  cruiseSpeed: number;
  dockPauseSec: number;
  cycleDur: number;
}

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const ARCHETYPES: Record<Archetype, ArchetypeSpec> = {
  taxi: {
    halfL: 2.16,
    halfW: 0.90,
    collisionRadius: 2.05,
    shadowW: 2.28,
    shadowL: 5.05,
    poolW: 3.1,
    poolL: 9.2,
    poolZ: 6.4,
    beamW: 1.65,
    beamL: 7.4,
    beamY: 0.68,
    beamZ: 2.12,
    wheels: [
      { ox: -0.82, oy: 0.34, oz: 1.32, radius: 0.34, width: 0.24 },
      { ox: 0.82, oy: 0.34, oz: 1.32, radius: 0.34, width: 0.24 },
      { ox: -0.82, oy: 0.34, oz: -1.30, radius: 0.34, width: 0.24 },
      { ox: 0.82, oy: 0.34, oz: -1.30, radius: 0.34, width: 0.24 },
    ],
    headlights: [
      { ox: -0.64, oy: 0.68, oz: 2.14, sx: 0.30, sy: 0.14, sz: 0.08 },
      { ox: 0.64, oy: 0.68, oz: 2.14, sx: 0.30, sy: 0.14, sz: 0.08 },
    ],
    taillights: [
      { ox: -0.64, oy: 0.78, oz: -2.14, sx: 0.32, sy: 0.13, sz: 0.08 },
      { ox: 0.64, oy: 0.78, oz: -2.14, sx: 0.32, sy: 0.13, sz: 0.08 },
    ],
  },
  sedan: {
    halfL: 2.12,
    halfW: 0.88,
    collisionRadius: 2.0,
    shadowW: 2.24,
    shadowL: 4.95,
    poolW: 3.0,
    poolL: 9.0,
    poolZ: 6.2,
    beamW: 1.6,
    beamL: 7.2,
    beamY: 0.66,
    beamZ: 2.08,
    wheels: [
      { ox: -0.80, oy: 0.33, oz: 1.28, radius: 0.33, width: 0.23 },
      { ox: 0.80, oy: 0.33, oz: 1.28, radius: 0.33, width: 0.23 },
      { ox: -0.80, oy: 0.33, oz: -1.26, radius: 0.33, width: 0.23 },
      { ox: 0.80, oy: 0.33, oz: -1.26, radius: 0.33, width: 0.23 },
    ],
    headlights: [
      { ox: -0.62, oy: 0.66, oz: 2.10, sx: 0.28, sy: 0.13, sz: 0.08 },
      { ox: 0.62, oy: 0.66, oz: 2.10, sx: 0.28, sy: 0.13, sz: 0.08 },
    ],
    taillights: [
      { ox: -0.62, oy: 0.76, oz: -2.10, sx: 0.30, sy: 0.12, sz: 0.08 },
      { ox: 0.62, oy: 0.76, oz: -2.10, sx: 0.30, sy: 0.12, sz: 0.08 },
    ],
  },
  ktc: {
    halfL: 4.70,
    halfW: 1.22,
    collisionRadius: 3.3,
    shadowW: 3.0,
    shadowL: 10.4,
    poolW: 3.9,
    poolL: 12.2,
    poolZ: 10.4,
    beamW: 2.2,
    beamL: 9.8,
    beamY: 0.90,
    beamZ: 4.68,
    wheels: [
      { ox: -1.12, oy: 0.48, oz: 2.85, radius: 0.48, width: 0.32 },
      { ox: 1.12, oy: 0.48, oz: 2.85, radius: 0.48, width: 0.32 },
      { ox: -1.10, oy: 0.48, oz: -2.55, radius: 0.48, width: 0.38 },
      { ox: 1.10, oy: 0.48, oz: -2.55, radius: 0.48, width: 0.38 },
    ],
    headlights: [
      { ox: -0.88, oy: 0.90, oz: 4.70, sx: 0.36, sy: 0.18, sz: 0.10 },
      { ox: 0.88, oy: 0.90, oz: 4.70, sx: 0.36, sy: 0.18, sz: 0.10 },
    ],
    taillights: [
      { ox: -0.92, oy: 1.05, oz: -4.70, sx: 0.30, sy: 0.24, sz: 0.10 },
      { ox: 0.92, oy: 1.05, oz: -4.70, sx: 0.30, sy: 0.24, sz: 0.10 },
    ],
  },
  scooter: {
    halfL: 0.96,
    halfW: 0.38,
    collisionRadius: 1.0,
    shadowW: 1.1,
    shadowL: 2.35,
    poolW: 1.65,
    poolL: 5.8,
    poolZ: 3.6,
    beamW: 0.95,
    beamL: 4.8,
    beamY: 0.92,
    beamZ: 0.68,
    wheels: [
      { ox: 0.0, oy: 0.24, oz: 0.62, radius: 0.24, width: 0.13 },
      { ox: 0.0, oy: 0.24, oz: -0.58, radius: 0.24, width: 0.14 },
    ],
    headlights: [
      { ox: 0.0, oy: 0.96, oz: 0.54, sx: 0.20, sy: 0.14, sz: 0.08 },
    ],
    taillights: [
      { ox: 0.0, oy: 0.72, oz: -0.88, sx: 0.22, sy: 0.10, sz: 0.08 },
    ],
  },
  truck: {
    halfL: 3.05,
    halfW: 1.08,
    collisionRadius: 2.65,
    shadowW: 2.75,
    shadowL: 7.0,
    poolW: 3.4,
    poolL: 10.6,
    poolZ: 8.0,
    beamW: 1.9,
    beamL: 8.6,
    beamY: 0.85,
    beamZ: 3.04,
    wheels: [
      { ox: -0.96, oy: 0.44, oz: 1.95, radius: 0.44, width: 0.28 },
      { ox: 0.96, oy: 0.44, oz: 1.95, radius: 0.44, width: 0.28 },
      { ox: -0.96, oy: 0.44, oz: -1.65, radius: 0.44, width: 0.34 },
      { ox: 0.96, oy: 0.44, oz: -1.65, radius: 0.44, width: 0.34 },
    ],
    headlights: [
      { ox: -0.78, oy: 0.84, oz: 3.06, sx: 0.32, sy: 0.18, sz: 0.10 },
      { ox: 0.78, oy: 0.84, oz: 3.06, sx: 0.32, sy: 0.18, sz: 0.10 },
    ],
    taillights: [
      { ox: -0.86, oy: 0.82, oz: -3.05, sx: 0.28, sy: 0.14, sz: 0.10 },
      { ox: 0.86, oy: 0.82, oz: -3.05, sx: 0.28, sy: 0.14, sz: 0.10 },
    ],
  },
};

function makeLocalizer(anchorLng: number, anchorLat: number) {
  const origin = MercatorCoordinate.fromLngLat([anchorLng, anchorLat], 0);
  const meterUnit = origin.meterInMercatorCoordinateUnits();
  return {
    toLocal(lon: number, lat: number): { x: number; z: number } {
      const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
      return {
        x: (m.x - origin.x) / meterUnit,
        z: -(m.y - origin.y) / meterUnit,
      };
    },
    toLngLat(x: number, z: number): { lat: number; lon: number } {
      const m = new MercatorCoordinate(origin.x + x * meterUnit, origin.y - z * meterUnit, 0);
      const ll = m.toLngLat();
      return { lat: ll.lat, lon: ll.lng };
    },
  };
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Merge geometries into a single non-indexed BufferGeometry with linear vertex colors. */
function mergeParts(parts: Array<{ geo: THREE.BufferGeometry; color: number }>): THREE.BufferGeometry {
  const nonIndexed: THREE.BufferGeometry[] = [];
  let totalVerts = 0;
  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    nonIndexed.push(g);
    totalVerts += g.attributes.position.count;
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const colArr = new Float32Array(totalVerts * 3);
  const tmpColor = new THREE.Color();

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    const pAttr = g.attributes.position;
    const nAttr = g.attributes.normal;
    tmpColor.setHex(parts[i].color);
    const count = pAttr.count;
    for (let v = 0; v < count; v++) {
      const idx = (offset + v) * 3;
      posArr[idx] = pAttr.getX(v);
      posArr[idx + 1] = pAttr.getY(v);
      posArr[idx + 2] = pAttr.getZ(v);
      normArr[idx] = nAttr.getX(v);
      normArr[idx + 1] = nAttr.getY(v);
      normArr[idx + 2] = nAttr.getZ(v);
      colArr[idx] = tmpColor.r;
      colArr[idx + 1] = tmpColor.g;
      colArr[idx + 2] = tmpColor.b;
    }
    offset += count;
    if (g !== parts[i].geo) g.dispose();
    parts[i].geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  return merged;
}

function makeBox(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function makeCyl(rt: number, rb: number, h: number, segs: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs);
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function makeSphere(r: number, wSegs: number, hSegs: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, wSegs, hSegs);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

function buildCarBodyGeometry(): THREE.BufferGeometry {
  return mergeParts([
    // Main lower body tub
    { geo: makeBox(1.76, 0.56, 4.24, 0, 0.62, 0), color: 0xffffff },
    // Slight front bumper / chin
    { geo: makeBox(1.72, 0.24, 0.34, 0, 0.42, 2.04), color: 0xd8dce2 },
    // Rear bumper
    { geo: makeBox(1.72, 0.24, 0.26, 0, 0.44, -2.06), color: 0xd8dce2 },
    // Sloped hood deck
    { geo: makeBox(1.66, 0.14, 1.32, 0, 0.90, 1.28, 0.08, 0, 0), color: 0xffffff },
    // Trunk deck
    { geo: makeBox(1.64, 0.14, 0.94, 0, 0.92, -1.56, -0.05, 0, 0), color: 0xffffff },
    // Roof panel
    { geo: makeBox(1.48, 0.10, 1.62, 0, 1.44, -0.18), color: 0xffffff },
    // Subtle A/B/C pillars
    { geo: makeBox(0.11, 0.52, 0.11, -0.71, 1.18, 0.64, -0.45, 0, 0), color: 0xf4f6f8 },
    { geo: makeBox(0.11, 0.52, 0.11, 0.71, 1.18, 0.64, -0.45, 0, 0), color: 0xf4f6f8 },
    { geo: makeBox(0.10, 0.48, 0.12, -0.71, 1.17, -0.16), color: 0x363b42 },
    { geo: makeBox(0.10, 0.48, 0.12, 0.71, 1.17, -0.16), color: 0x363b42 },
    { geo: makeBox(0.13, 0.52, 0.18, -0.70, 1.18, -1.02, 0.42, 0, 0), color: 0xf4f6f8 },
    { geo: makeBox(0.13, 0.52, 0.18, 0.70, 1.18, -1.02, 0.42, 0, 0), color: 0xf4f6f8 },
    // Dark front grille intake
    { geo: makeBox(1.06, 0.24, 0.08, 0, 0.50, 2.16), color: 0x1e2228 },
    // Side wing mirrors
    { geo: makeBox(0.20, 0.12, 0.14, -0.94, 0.96, 0.58), color: 0x2a2f36 },
    { geo: makeBox(0.20, 0.12, 0.14, 0.94, 0.96, 0.58), color: 0x2a2f36 },
    // Subtle dark wheel-well arch skirts
    { geo: makeBox(1.80, 0.26, 0.80, 0, 0.46, 1.30), color: 0x20242a },
    { geo: makeBox(1.80, 0.26, 0.80, 0, 0.46, -1.28), color: 0x20242a },
  ]);
}

function buildCarGlassGeometry(): THREE.BufferGeometry {
  return mergeParts([
    // Main recessed greenhouse block
    { geo: makeBox(1.44, 0.46, 1.72, 0, 1.17, -0.18), color: 0x182534 },
    // Raked front windshield
    { geo: makeBox(1.38, 0.56, 0.07, 0, 1.18, 0.67, -0.52, 0, 0), color: 0x1e3044 },
    // Raked rear windshield
    { geo: makeBox(1.36, 0.52, 0.07, 0, 1.18, -1.08, 0.48, 0, 0), color: 0x1b2c3f },
  ]);
}

function buildTaxiLiveryGeometry(): THREE.BufferGeometry {
  // Colored via instanceColor: coastal blue (#1284b5) for white/blue tourist taxis OR taxi yellow (#f4b616) for black/yellow cabs!
  return mergeParts([
    // Waist livery stripes along left & right doors
    { geo: makeBox(0.05, 0.17, 3.84, -0.89, 0.67, 0.0), color: 0xffffff },
    { geo: makeBox(0.05, 0.17, 3.84, 0.89, 0.67, 0.0), color: 0xffffff },
    // Hood & trunk accent bands
    { geo: makeBox(1.46, 0.03, 0.18, 0, 0.99, 1.72), color: 0xffffff },
    { geo: makeBox(1.46, 0.03, 0.18, 0, 1.00, -1.86), color: 0xffffff },
    // Chrome-style roof luggage rack bars
    { geo: makeBox(0.06, 0.06, 1.12, -0.54, 1.52, -0.26), color: 0xd9e0e6 },
    { geo: makeBox(0.06, 0.06, 1.12, 0.54, 1.52, -0.26), color: 0xd9e0e6 },
    { geo: makeBox(1.12, 0.04, 0.06, 0, 1.54, -0.76), color: 0xd9e0e6 },
    { geo: makeBox(1.12, 0.04, 0.06, 0, 1.54, 0.18), color: 0xd9e0e6 },
  ]);
}

function buildKtcBusBodyGeometry(): THREE.BufferGeometry {
  // Authentic Kadamba Transport Corp (KTC) Goan bus livery: crimson-red lower, cream-ivory upper, amber route header!
  return mergeParts([
    // Dark steel chassis skirt & bumpers
    { geo: makeBox(2.40, 0.34, 9.32, 0, 0.52, 0), color: 0x22262e },
    { geo: makeBox(2.44, 0.28, 0.22, 0, 0.56, 4.64), color: 0x282d36 },
    { geo: makeBox(2.44, 0.28, 0.22, 0, 0.56, -4.64), color: 0x282d36 },
    // Lower iconic KTC crimson-red body
    { geo: makeBox(2.42, 0.94, 9.34, 0, 1.12, 0), color: 0xb71c28 },
    // Crisp gold/cream waistline stripe
    { geo: makeBox(2.45, 0.12, 9.36, 0, 1.62, 0), color: 0xf4cf76 },
    // Upper iconic KTC cream-white window pillars & roof fascia
    { geo: makeBox(2.42, 0.28, 9.32, 0, 2.86, 0), color: 0xf6f1e4 },
    { geo: makeBox(2.34, 0.16, 9.08, 0, 3.04, 0), color: 0xede7d8 },
    // Side window pillars
    { geo: makeBox(2.42, 1.16, 0.38, 0, 2.24, 4.42), color: 0xf6f1e4 },
    { geo: makeBox(2.42, 1.16, 0.36, 0, 2.24, 2.65), color: 0xf6f1e4 },
    { geo: makeBox(2.42, 1.16, 0.34, 0, 2.24, 0.85), color: 0xf6f1e4 },
    { geo: makeBox(2.42, 1.16, 0.34, 0, 2.24, -0.95), color: 0xf6f1e4 },
    { geo: makeBox(2.42, 1.16, 0.36, 0, 2.24, -2.75), color: 0xf6f1e4 },
    { geo: makeBox(2.42, 1.16, 0.42, 0, 2.24, -4.40), color: 0xf6f1e4 },
    // Rooftop AC condenser pods
    { geo: makeBox(1.52, 0.24, 2.25, 0, 3.22, 0.35), color: 0xe2e6ec },
    { geo: makeBox(1.24, 0.18, 0.85, 0, 3.19, -2.60), color: 0xd9dee6 },
    // Front grille & destination board frame
    { geo: makeBox(1.56, 0.38, 0.08, 0, 0.90, 4.68), color: 0x1c2026 },
    { geo: makeBox(1.76, 0.26, 0.08, 0, 2.74, 4.67), color: 0x191d22 },
    // Glowing amber LED route text strip ("PANAJI - MARGAO")
    { geo: makeBox(1.54, 0.15, 0.06, 0, 2.74, 4.70), color: 0xffb830 },
    // Tall coach side mirrors
    { geo: makeBox(0.16, 0.36, 0.14, -1.30, 2.15, 4.46), color: 0x20242a },
    { geo: makeBox(0.16, 0.36, 0.14, 1.30, 2.15, 4.46), color: 0x20242a },
    // Wheel-well recesses
    { geo: makeBox(2.44, 0.42, 1.18, 0, 0.62, 2.85), color: 0x181b20 },
    { geo: makeBox(2.44, 0.42, 1.24, 0, 0.62, -2.55), color: 0x181b20 },
  ]);
}

function buildKtcBusGlassGeometry(): THREE.BufferGeometry {
  return mergeParts([
    // Panoramic wrap-around dark tinted glass core
    { geo: makeBox(2.34, 1.04, 8.92, 0, 2.24, 0), color: 0x162433 },
    // Tall front windshield
    { geo: makeBox(2.26, 1.08, 0.10, 0, 2.12, 4.62), color: 0x1d3247 },
  ]);
}

function buildScooterBodyGeometry(): THREE.BufferGeometry {
  // Body painted via instanceColor (mint teal, coral red, cream, royal blue, sunny yellow, slate!)
  return mergeParts([
    // Rear engine cowl & side panels
    { geo: makeBox(0.46, 0.36, 0.86, 0, 0.56, -0.36), color: 0xffffff },
    // Flat floorboard deck
    { geo: makeBox(0.42, 0.10, 0.58, 0, 0.34, 0.12), color: 0xd6dbe2 },
    // Front legshield apron
    { geo: makeBox(0.46, 0.62, 0.18, 0, 0.68, 0.42, -0.24, 0, 0), color: 0xffffff },
    // Front mudguard fender
    { geo: makeBox(0.24, 0.16, 0.42, 0, 0.44, 0.62, 0.18, 0, 0), color: 0xffffff },
    // Handlebar nacelle fairing
    { geo: makeBox(0.56, 0.16, 0.22, 0, 1.04, 0.34), color: 0xffffff },
  ]);
}

function buildScooterRiderGeometry(): THREE.BufferGeometry {
  // Realistic seated Goan rider silhouette: seat, handlebars, jeans, casual coastal shirt, arms, open-face helmet!
  return mergeParts([
    // Leather seat
    { geo: makeBox(0.38, 0.12, 0.72, 0, 0.76, -0.24), color: 0x26211e },
    // Handlebar grips & mirrors
    { geo: makeCyl(0.025, 0.025, 0.74, 8, 0, 1.05, 0.31, 0, 0, Math.PI / 2), color: 0x20242a },
    { geo: makeCyl(0.012, 0.012, 0.18, 6, -0.30, 1.15, 0.33, 0, 0, 0.2), color: 0xaab2bd },
    { geo: makeCyl(0.012, 0.012, 0.18, 6, 0.30, 1.15, 0.33, 0, 0, -0.2), color: 0xaab2bd },
    // Rider legs (jeans) resting on floorboard
    { geo: makeBox(0.15, 0.16, 0.44, -0.15, 0.74, 0.04, 0.26, 0, 0), color: 0x2d4361 },
    { geo: makeBox(0.15, 0.16, 0.44, 0.15, 0.74, 0.04, 0.26, 0, 0), color: 0x2d4361 },
    { geo: makeBox(0.13, 0.38, 0.14, -0.16, 0.50, 0.22), color: 0x263a54 },
    { geo: makeBox(0.13, 0.38, 0.14, 0.16, 0.50, 0.22), color: 0x263a54 },
    // Rider torso (coastal linen shirt)
    { geo: makeBox(0.38, 0.50, 0.24, 0, 1.06, -0.16, 0.18, 0, 0), color: 0xe6e0d2 },
    // Rider arms reaching handlebars
    { geo: makeBox(0.10, 0.11, 0.48, -0.23, 1.12, 0.08, 0.28, -0.14, 0), color: 0xe6e0d2 },
    { geo: makeBox(0.10, 0.11, 0.48, 0.23, 1.12, 0.08, 0.28, 0.14, 0), color: 0xe6e0d2 },
    // Neck/face hint
    { geo: makeSphere(0.12, 10, 8, 0, 1.42, -0.07), color: 0xc28e6c },
    // Open-face helmet shell + visor
    { geo: makeSphere(0.155, 12, 10, 0, 1.47, -0.10, 0.96, 1.04, 1.08), color: 0x1e2530 },
    { geo: makeBox(0.24, 0.09, 0.10, 0, 1.43, 0.04, 0.2, 0, 0), color: 0x3b485a },
    // Subtle backpack / coastal bag
    { geo: makeBox(0.28, 0.34, 0.12, 0, 1.06, -0.32, 0.16, 0, 0), color: 0x4b5563 },
  ]);
}

function buildTruckCabGeometry(): THREE.BufferGeometry {
  // Cab painted via instanceColor (orange, coastal blue, saffron, cream)
  return mergeParts([
    // Forward-control Indian commercial cab
    { geo: makeBox(2.08, 1.38, 1.88, 0, 1.36, 2.04), color: 0xffffff },
    // Lower front bumper & steel frame rails
    { geo: makeBox(2.14, 0.30, 0.28, 0, 0.56, 2.98), color: 0x242830 },
    { geo: makeBox(1.56, 0.30, 5.75, 0, 0.58, -0.12), color: 0x20242b },
    // Dark radiator grille
    { geo: makeBox(1.42, 0.44, 0.10, 0, 0.96, 2.98), color: 0x1c2026 },
    // Roof crown visor
    { geo: makeBox(2.10, 0.18, 0.56, 0, 2.08, 2.74), color: 0xf0ece0 },
    // Side mirrors
    { geo: makeBox(0.14, 0.34, 0.14, -1.16, 1.62, 2.66), color: 0x22262c },
    { geo: makeBox(0.14, 0.34, 0.14, 1.16, 1.62, 2.66), color: 0x22262c },
    // Rear mud flaps / taillight bar
    { geo: makeBox(2.10, 0.24, 0.18, 0, 0.78, -2.98), color: 0x22262c },
  ]);
}

function buildTruckCargoGeometry(): THREE.BufferGeometry {
  // Tarp colored via instanceColor (olive, royal blue, terracotta ochre, slate)
  return mergeParts([
    // Flat cargo bed wooden/steel sideboards
    { geo: makeBox(2.14, 0.62, 3.92, 0, 1.06, -0.98), color: 0xb8864c },
    // Canvas tarpaulin arch body
    { geo: makeBox(2.08, 1.06, 3.84, 0, 1.88, -0.98), color: 0xffffff },
    { geo: makeCyl(1.04, 1.04, 3.84, 10, 0, 2.38, -0.98, Math.PI / 2, 0, 0), color: 0xffffff },
  ]);
}

function buildTruckGlassGeometry(): THREE.BufferGeometry {
  return mergeParts([
    // Wrap windshield & side windows
    { geo: makeBox(1.94, 0.64, 0.12, 0, 1.66, 2.94), color: 0x1a2c3f },
    { geo: makeBox(2.11, 0.56, 1.08, 0, 1.66, 2.18), color: 0x172738 },
  ]);
}

function buildWheelGeometry(): THREE.BufferGeometry {
  // Unit wheel radius = 1, width = 1, axle along local X
  return mergeParts([
    { geo: makeCyl(1.0, 1.0, 1.0, 14, 0, 0, 0, 0, 0, Math.PI / 2), color: 0x16181d },
    { geo: makeCyl(0.58, 0.58, 1.04, 10, 0, 0, 0, 0, 0, Math.PI / 2), color: 0xbec6d2 },
    { geo: makeCyl(0.24, 0.24, 1.08, 8, 0, 0, 0, 0, 0, Math.PI / 2), color: 0x3b424d },
  ]);
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  const g = ctx.createRadialGradient(64, 64, 12, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(6, 10, 16, 0.72)');
  g.addColorStop(0.45, 'rgba(8, 12, 18, 0.48)');
  g.addColorStop(0.78, 'rgba(10, 14, 22, 0.16)');
  g.addColorStop(1.0, 'rgba(10, 14, 22, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createHeadlightPoolTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);
  // After PlaneGeometry.rotateX(-PI/2): canvas y=0 (v=1) maps to -Z (bumper end), y=256 (v=0) maps to +Z (far ahead).
  const grad = ctx.createRadialGradient(64, 42, 8, 64, 134, 142);
  grad.addColorStop(0.0, 'rgba(255, 240, 198, 0.85)');
  grad.addColorStop(0.28, 'rgba(255, 226, 160, 0.46)');
  grad.addColorStop(0.62, 'rgba(255, 210, 130, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 200, 110, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createHeadlightBeamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);
  // Bright at canvas y=0 (v=1 -> -Z headlamp root), fading smoothly to transparent at y=256 (+Z forward).
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, 'rgba(255, 246, 214, 0.58)');
  g.addColorStop(0.32, 'rgba(255, 232, 178, 0.24)');
  g.addColorStop(0.75, 'rgba(255, 218, 148, 0.06)');
  g.addColorStop(1.0, 'rgba(255, 210, 130, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  // Soft lateral Gaussian mask so polygon borders are invisible
  ctx.globalCompositeOperation = 'destination-in';
  const hg = ctx.createRadialGradient(64, 106, 8, 64, 118, 68);
  hg.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  hg.addColorStop(0.62, 'rgba(255,255,255,0.65)');
  hg.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWakeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);
  // Narrow stern apex at canvas y=256 (v=0 -> +Z touching stern), fanning wide toward y=0 (-Z trailing aft).
  const baseGrad = ctx.createLinearGradient(0, 256, 0, 0);
  baseGrad.addColorStop(0.0, 'rgba(235, 248, 255, 0.72)');
  baseGrad.addColorStop(0.45, 'rgba(220, 242, 252, 0.34)');
  baseGrad.addColorStop(1.0, 'rgba(210, 238, 250, 0.0)');

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(42, 256);
  ctx.lineTo(86, 256);
  ctx.lineTo(122, 0);
  ctx.lineTo(6, 0);
  ctx.closePath();
  ctx.fillStyle = baseGrad;
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(46, 254);
  ctx.lineTo(16, 32);
  ctx.moveTo(82, 254);
  ctx.lineTo(112, 32);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function unit2(dx: number, dz: number): [number, number] {
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}

function stitchRoadSegments(
  segs: Array<{ pts: Array<[number, number]>; len: number; name: string; c: number; b: number }>,
  maxGap = 28,
  minDot = 0.38,
): RoadChain[] {
  const used = new Uint8Array(segs.length);
  const chains: RoadChain[] = [];
  const order = segs.map((_, i) => i).sort((a, b) => segs[b].len - segs[a].len);

  for (const seed of order) {
    if (used[seed]) continue;
    used[seed] = 1;
    let pts = segs[seed].pts.slice();
    let totalLen = segs[seed].len;
    let isBridge = segs[seed].b === 1;
    let changed = true;

    while (changed && totalLen < 12000) {
      changed = false;
      const tail = pts[pts.length - 1];
      const tailPrev = pts[pts.length - 2];
      const [tdx, tdz] = unit2(tail[0] - tailPrev[0], tail[1] - tailPrev[1]);
      const head = pts[0];
      const headNext = pts[1];
      const [hdx, hdz] = unit2(headNext[0] - head[0], headNext[1] - head[1]);

      let bestJ = -1;
      let bestMode = 0; // 1 = append, 2 = prepend
      let bestD = maxGap;
      for (const j of order) {
        if (used[j]) continue;
        const s = segs[j].pts;
        const dTail = Math.hypot(s[0][0] - tail[0], s[0][1] - tail[1]);
        if (dTail < bestD) {
          const [sdx, sdz] = unit2(s[1][0] - s[0][0], s[1][1] - s[0][1]);
          if (tdx * sdx + tdz * sdz > minDot) {
            bestD = dTail;
            bestJ = j;
            bestMode = 1;
          }
        }
        const dHead = Math.hypot(s[s.length - 1][0] - head[0], s[s.length - 1][1] - head[1]);
        if (dHead < bestD) {
          const [sdx, sdz] = unit2(s[s.length - 1][0] - s[s.length - 2][0], s[s.length - 1][1] - s[s.length - 2][1]);
          if (sdx * hdx + sdz * hdz > minDot) {
            bestD = dHead;
            bestJ = j;
            bestMode = 2;
          }
        }
      }

      if (bestJ !== -1) {
        const s = segs[bestJ].pts;
        used[bestJ] = 1;
        totalLen += segs[bestJ].len;
        if (segs[bestJ].b === 1) isBridge = true;
        pts = bestMode === 1 ? pts.concat(s.slice(1)) : s.slice(0, -1).concat(pts);
        changed = true;
      }
    }

    chains.push({ name: segs[seed].name, cls: segs[seed].c, isBridge, pts, len: totalLen });
  }
  return chains;
}

function stitchBridgeIds(byId: Map<number, BridgeSpanRaw>, ids: number[], reverse = false): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const id of ids) {
    const span = byId.get(id);
    if (!span) continue;
    const pts = span.pts;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (out.length > 0) {
        const prev = out[out.length - 1];
        if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-6) continue;
      }
      out.push([p[0], p[1]]);
    }
  }
  if (reverse) out.reverse();
  return out;
}

function resampleLocalPolyline(pts: Array<{ x: number; z: number }>, stepM: number): Array<{ x: number; z: number }> {
  if (pts.length < 2) return pts.slice();
  const out: Array<{ x: number; z: number }> = [pts[0]];
  let accum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 0.05) continue;
    let cursor = stepM - accum;
    while (cursor <= segLen) {
      const t = cursor / segLen;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      cursor += stepM;
    }
    accum = segLen - (cursor - stepM);
  }
  const last = pts[pts.length - 1];
  const prev = out[out.length - 1];
  if (Math.hypot(last.x - prev.x, last.z - prev.z) > 1.0) out.push(last);
  return out;
}

function buildLanePath(
  id: string,
  centerPts: Array<{ x: number; z: number }>,
  laneOffsetM: number,
  isBridgeCorridor: boolean,
  hasBridgeFlag: boolean,
  speedMult: number,
  loc: ReturnType<typeof makeLocalizer>,
  meta: GoaMeta,
  getElevationM: (lat: number, lon: number) => number,
  sampleBridgeDeckHeight: (lat: number, lon: number) => number | null,
): LanePath | null {
  const stepM = isBridgeCorridor ? 11 : 14;
  const resampled = resampleLocalPolyline(centerPts, stepM);
  const n = resampled.length;
  if (n < 3) return null;

  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  const zs = new Float32Array(n);
  const wxs = new Float32Array(n);
  const wzs = new Float32Array(n);
  const txs = new Float32Array(n);
  const tzs = new Float32Array(n);
  const pitches = new Float32Array(n);
  const dists = new Float32Array(n);

  // Offset laterally from averaged local tangent:
  // In local (East=+X, North=+Z), left of (tx, tz) is (-tz, tx), so laneOffsetM < 0 = LEFT (Indian LHT!)
  for (let i = 0; i < n; i++) {
    const pPrev = resampled[Math.max(0, i - 1)];
    const pNext = resampled[Math.min(n - 1, i + 1)];
    const [tx, tz] = unit2(pNext.x - pPrev.x, pNext.z - pPrev.z);
    xs[i] = resampled[i].x + tz * laneOffsetM;
    zs[i] = resampled[i].z - tx * laneOffsetM;
  }

  let total = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      total += Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    }
    dists[i] = total;

    const ll = loc.toLngLat(xs[i], zs[i]);
    wxs[i] = (ll.lon - meta.origin.lon) * meta.origin.mPerDegLon;
    wzs[i] = (meta.origin.lat - ll.lat) * meta.origin.mPerDegLat;

    const terrY = Math.max(0, getElevationM(ll.lat, ll.lon));
    const bridgeY = sampleBridgeDeckHeight(ll.lat, ll.lon);

    if (isBridgeCorridor) {
      ys[i] = bridgeY !== null ? bridgeY + 0.06 : terrY + 0.12;
    } else if (bridgeY !== null && (hasBridgeFlag || Math.abs(bridgeY - terrY) < 5.5)) {
      ys[i] = bridgeY + 0.06;
    } else {
      ys[i] = terrY + 0.12;
    }
  }

  if (total < 140) return null;

  // Mild 3-tap height smoothing to prevent DEM micro-steps while keeping bridge deck crisp
  if (!isBridgeCorridor) {
    const smoothY = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = ys[Math.max(0, i - 1)];
      const b = ys[i];
      const c = ys[Math.min(n - 1, i + 1)];
      smoothY[i] = a * 0.22 + b * 0.56 + c * 0.22;
    }
    ys.set(smoothY);
  }

  // Recompute clean unit tangents and gentle slope pitches along final lane polyline
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    const [tx, tz] = unit2(xs[i1] - xs[i0], zs[i1] - zs[i0]);
    txs[i] = tx;
    tzs[i] = tz;
    const ds = Math.max(1.0, dists[i1] - dists[i0]);
    const dy = ys[i1] - ys[i0];
    // Euler.x with +Z forward: climbing (dy > 0) requires NEGATIVE pitch so nose (+Z) rotates UP (+Y)
    pitches[i] = Math.max(-0.22, Math.min(0.22, -Math.atan2(dy, ds)));
  }

  return {
    id,
    x: xs,
    y: ys,
    z: zs,
    wx: wxs,
    wz: wzs,
    tx: txs,
    tz: tzs,
    pitch: pitches,
    dist: dists,
    totalLen: total,
    isBridge: isBridgeCorridor,
    speedMult,
    vehicleIndices: [],
  };
}

function buildRoRoFerry(
  panajiLat: number,
  panajiLon: number,
  betimLat: number,
  betimLon: number,
  loc: ReturnType<typeof makeLocalizer>,
  wakeTex: THREE.CanvasTexture,
): FerryRig {
  const pSouth = loc.toLocal(panajiLon, panajiLat);
  const pNorth = loc.toLocal(betimLon, betimLat);
  const dx = pNorth.x - pSouth.x;
  const dz = pNorth.z - pSouth.z;
  const fullDist = Math.hypot(dx, dz) || 1;
  const ux = dx / fullDist;
  const uz = dz / fullDist;
  // Pull inward 26m from each concrete terminal dot so ramp drops right at the jetty apron edge
  const inset = 26;
  const x0 = pSouth.x + ux * inset;
  const z0 = pSouth.z + uz * inset;
  const x1 = pNorth.x - ux * inset;
  const z1 = pNorth.z - uz * inset;
  const crossingDist = Math.max(120, Math.hypot(x1 - x0, z1 - z0));

  const group = new THREE.Group();
  group.name = 'panaji-betim-roro-ferry';

  const hullDarkMat = new THREE.MeshStandardMaterial({ color: 0x182b40, roughness: 0.56, metalness: 0.25 });
  const bootRedMat = new THREE.MeshStandardMaterial({ color: 0x8d2324, roughness: 0.62, metalness: 0.12 });
  const tealMat = new THREE.MeshStandardMaterial({ color: 0x167891, roughness: 0.45, metalness: 0.2 });
  const deckSteelMat = new THREE.MeshStandardMaterial({ color: 0x4b535c, roughness: 0.85, metalness: 0.28 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf0be32, roughness: 0.72, metalness: 0.05 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f5f7, roughness: 0.48, metalness: 0.12 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf26422, roughness: 0.5, metalness: 0.06 });
  const glassDarkMat = new THREE.MeshStandardMaterial({ color: 0x142230, roughness: 0.12, metalness: 0.82 });
  const cabinGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff1c9,
    emissive: 0xffba49,
    emissiveIntensity: 1.8,
    roughness: 0.25,
  });
  const deckLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffd07a,
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });
  const navRedMat = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2211, emissiveIntensity: 2.2, roughness: 0.2 });
  const navGreenMat = new THREE.MeshStandardMaterial({ color: 0x34c759, emissive: 0x14d448, emissiveIntensity: 2.2, roughness: 0.2 });
  const navWhiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf2f7ff, emissiveIntensity: 2.2, roughness: 0.2 });

  const length = 29.0;
  const beam = 10.2;

  // Lower anti-fouling pontoon hull + navy freeboard + Goan ferry teal stripe
  const boot = new THREE.Mesh(new THREE.BoxGeometry(beam * 0.94, 0.55, length * 0.92), bootRedMat);
  boot.position.y = 0.05;
  const hull = new THREE.Mesh(new THREE.BoxGeometry(beam, 0.88, length), hullDarkMat);
  hull.position.y = 0.65;
  const tealBand = new THREE.Mesh(new THREE.BoxGeometry(beam + 0.08, 0.28, length + 0.06), tealMat);
  tealBand.position.y = 0.90;

  // Sloped bow & stern knuckle ends
  const bowKnuckle = new THREE.Mesh(new THREE.BoxGeometry(beam * 0.96, 0.72, 2.2), hullDarkMat);
  bowKnuckle.position.set(0, 0.68, length * 0.5 + 0.75);
  bowKnuckle.rotation.x = -0.26;
  const sternKnuckle = new THREE.Mesh(new THREE.BoxGeometry(beam * 0.96, 0.72, 2.2), hullDarkMat);
  sternKnuckle.position.set(0, 0.68, -(length * 0.5 + 0.75));
  sternKnuckle.rotation.x = 0.26;

  // Flat steel drive-through car deck + yellow lane markings
  const carDeck = new THREE.Mesh(new THREE.BoxGeometry(beam - 0.35, 0.14, length + 0.6), deckSteelMat);
  carDeck.position.y = 1.12;
  const laneLineC = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, length - 2.0), stripeMat);
  laneLineC.position.y = 1.20;
  const laneLineL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, length - 2.0), whiteMat);
  laneLineL.position.set(-beam * 0.36, 1.20, 0);
  const laneLineR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, length - 2.0), whiteMat);
  laneLineR.position.set(beam * 0.36, 1.20, 0);

  // Port & starboard gunwale bulwarks + white safety rails
  for (const side of [-1, 1]) {
    const bulwark = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.92, length - 1.2), whiteMat);
    bulwark.position.set(side * (beam * 0.5 - 0.16), 1.56, 0);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, length - 1.0), tealMat);
    rail.position.set(side * (beam * 0.5 - 0.16), 2.08, 0);
    group.add(bulwark, rail);

    // 3 bright orange lifebuoys mounted on each side railing
    for (const bz of [-8.0, 0.0, 8.0]) {
      const buoy = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.10, 8, 16), orangeMat);
      buoy.rotation.y = Math.PI / 2;
      buoy.position.set(side * (beam * 0.5 + 0.08), 1.72, bz);
      group.add(buoy);
    }
  }

  // Hinged steel bow (+Z) and stern (-Z) Ro-Ro loading ramp gates
  const makeRamp = (dirSign: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 1.12, dirSign * (length * 0.5 + 0.25));
    const gate = new THREE.Mesh(new THREE.BoxGeometry(beam * 0.66, 0.20, 3.8), deckSteelMat);
    gate.position.set(0, 0.08, dirSign * 1.9);
    const ribMat = orangeMat;
    const ribL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 3.7), ribMat);
    ribL.position.set(-beam * 0.32, 0.18, dirSign * 1.9);
    const ribR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 3.7), ribMat);
    ribR.position.set(beam * 0.32, 0.18, dirSign * 1.9);
    pivot.add(gate, ribL, ribR);
    group.add(pivot);
    return pivot;
  };
  const bowRamp = makeRamp(1);
  const sternRamp = makeRamp(-1);
  bowRamp.rotation.x = -0.58;
  sternRamp.rotation.x = 0.58;

  // Starboard-side Goan ferry wheelhouse bridge + passenger gallery
  const bridgeGroup = new THREE.Group();
  bridgeGroup.position.set(beam * 0.36, 1.2, -0.5);
  const lowerCabin = new THREE.Mesh(new THREE.BoxGeometry(2.55, 2.35, 9.2), whiteMat);
  lowerCabin.position.set(0, 1.18, 0);
  const cabinStripe = new THREE.Mesh(new THREE.BoxGeometry(2.62, 0.32, 9.26), tealMat);
  cabinStripe.position.set(0, 1.88, 0);
  const cabinWin = new THREE.Mesh(new THREE.BoxGeometry(2.60, 0.62, 6.8), cabinGlowMat);
  cabinWin.position.set(0, 1.38, 0);
  const upperWheelhouse = new THREE.Mesh(new THREE.BoxGeometry(2.72, 1.75, 5.2), whiteMat);
  upperWheelhouse.position.set(0, 3.22, 0.25);
  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.72, 5.26), glassDarkMat);
  bridgeGlass.position.set(0, 3.38, 0.25);
  const bridgeGlow = new THREE.Mesh(new THREE.BoxGeometry(2.40, 0.44, 4.70), cabinGlowMat);
  bridgeGlow.position.set(0, 3.36, 0.25);
  const bridgeRoof = new THREE.Mesh(new THREE.BoxGeometry(3.10, 0.20, 5.9), whiteMat);
  bridgeRoof.position.set(0, 4.18, 0.25);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 2.6, 8), whiteMat);
  mast.position.set(0, 5.45, 0.15);
  const radar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, 0.22), whiteMat);
  radar.position.set(0, 5.65, 0.15);
  const mastLight = new THREE.Mesh(new THREE.SphereGeometry(0.20, 8, 8), navWhiteMat);
  mastLight.position.set(0, 6.82, 0.15);
  const navP = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), navRedMat);
  navP.position.set(-1.42, 4.12, 1.8);
  const navS = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), navGreenMat);
  navS.position.set(1.42, 4.12, 1.8);
  // Warm car-deck floodlights
  for (const lz of [-3.2, 3.2]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), deckLampMat);
    lamp.position.set(-1.32, 2.55, lz);
    bridgeGroup.add(lamp);
  }
  bridgeGroup.add(
    lowerCabin,
    cabinStripe,
    cabinWin,
    upperWheelhouse,
    bridgeGlass,
    bridgeGlow,
    bridgeRoof,
    mast,
    radar,
    mastLight,
    navP,
    navS,
  );
  group.add(bridgeGroup);

  // Small awning canopy on port passenger bench
  const portPostMat = whiteMat;
  for (const pz of [-4.2, 4.2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 0.14), portPostMat);
    post.position.set(-beam * 0.44, 2.35, pz);
    group.add(post);
  }
  const portCanopy = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.16, 9.2), tealMat);
  portCanopy.position.set(-beam * 0.42, 3.55, 0);
  group.add(portCanopy);

  // 3 parked miniature Goan vehicles strapped neatly onto the flat Ro-Ro car deck!
  const carMatWhite = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.34, metalness: 0.2 });
  const carMatBlue = new THREE.MeshStandardMaterial({ color: 0x1580b0, roughness: 0.36, metalness: 0.22 });
  const carMatSilver = new THREE.MeshStandardMaterial({ color: 0xb5bdc9, roughness: 0.32, metalness: 0.35 });
  const scooterMatMint = new THREE.MeshStandardMaterial({ color: 0x3eb0a5, roughness: 0.38, metalness: 0.15 });
  const tireDarkMat = new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.88, metalness: 0.06 });

  const parkedTaxi = new THREE.Group();
  const ptBody = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.62, 4.15), carMatWhite);
  ptBody.position.y = 0.62;
  const ptStripe = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.16, 3.9), carMatBlue);
  ptStripe.position.y = 0.68;
  const ptCabin = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.48, 1.85), glassDarkMat);
  ptCabin.position.set(0, 1.15, -0.15);
  const ptRoof = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.10, 1.65), carMatWhite);
  ptRoof.position.set(0, 1.42, -0.15);
  const ptWheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10);
  ptWheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [[-0.8, 1.25], [0.8, 1.25], [-0.8, -1.25], [0.8, -1.25]]) {
    const w = new THREE.Mesh(ptWheelGeo, tireDarkMat);
    w.position.set(wx, 0.32, wz);
    parkedTaxi.add(w);
  }
  parkedTaxi.add(ptBody, ptStripe, ptCabin, ptRoof);
  parkedTaxi.position.set(-1.35, 1.19, 3.9);

  const parkedHatch = new THREE.Group();
  const phBody = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.58, 3.95), carMatSilver);
  phBody.position.y = 0.60;
  const phCabin = new THREE.Mesh(new THREE.BoxGeometry(1.40, 0.46, 1.72), glassDarkMat);
  phCabin.position.set(0, 1.10, -0.2);
  const phRoof = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.10, 1.55), carMatSilver);
  phRoof.position.set(0, 1.36, -0.2);
  for (const [wx, wz] of [[-0.78, 1.18], [0.78, 1.18], [-0.78, -1.18], [0.78, -1.18]]) {
    const w = new THREE.Mesh(ptWheelGeo, tireDarkMat);
    w.position.set(wx, 0.32, wz);
    parkedHatch.add(w);
  }
  parkedHatch.add(phBody, phCabin, phRoof);
  parkedHatch.position.set(-1.35, 1.19, -4.1);

  const parkedScooter = new THREE.Group();
  const scBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 1.35), scooterMatMint);
  scBody.position.set(0, 0.52, -0.1);
  const scStem = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.65, 0.22), scooterMatMint);
  scStem.position.set(0, 0.72, 0.42);
  const scRider = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.58, 0.28), whiteMat);
  scRider.position.set(0, 1.04, -0.05);
  const scHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), hullDarkMat);
  scHead.position.set(0, 1.44, -0.04);
  parkedScooter.add(scBody, scStem, scRider, scHead);
  parkedScooter.position.set(1.25, 1.19, 1.6);

  group.add(boot, hull, tealBand, bowKnuckle, sternKnuckle, carDeck, laneLineC, laneLineL, laneLineR, parkedTaxi, parkedHatch, parkedScooter);

  // Trailing foam V-wake ribbon
  const wakeMat = new THREE.MeshBasicMaterial({
    map: wakeTex,
    color: 0xeaf7ff,
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const wakeGeo = new THREE.PlaneGeometry(beam * 1.9, 26);
  wakeGeo.rotateX(-Math.PI / 2);
  const wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
  wakeMesh.position.set(0, 0.08, -(length * 0.5 + 13.0));
  group.add(wakeMesh);

  group.traverse((obj) => {
    obj.frustumCulled = false;
  });

  const headingNorth = Math.atan2(x1 - x0, z1 - z0);
  const cruiseSpeed = 7.4; // ~14.4 knots realistic Mandovi river crossing (~52s + 5s dock!)
  const dockPauseSec = 5.0;
  const crossSec = crossingDist / cruiseSpeed;
  const cycleDur = (crossSec + dockPauseSec) * 2;

  return {
    group,
    bowRamp,
    sternRamp,
    wakeMesh,
    wakeMat,
    cabinGlowMat,
    deckLampMat,
    navRedMat,
    navGreenMat,
    navWhiteMat,
    x0,
    z0,
    x1,
    z1,
    headingNorth,
    length,
    crossingDist,
    cruiseSpeed,
    dockPauseSec,
    cycleDur,
  };
}

export async function loadGoaTraffic3D(
  getElevationM: (lat: number, lon: number) => number,
  sampleBridgeDeckHeight: (lat: number, lon: number) => number | null,
): Promise<GoaTrafficController> {
  const [meta, majorRoads, bridges, heritage] = await Promise.all([
    fetch('/data/goa-meta.json').then((r) => {
      if (!r.ok) throw new Error('Failed to load goa-meta.json for traffic');
      return r.json() as Promise<GoaMeta>;
    }),
    fetch('/data/goa-roads-major.json').then((r) => {
      if (!r.ok) throw new Error('Failed to load goa-roads-major.json for traffic');
      return r.json() as Promise<MajorRoad[]>;
    }),
    fetch('/data/goa-bridges.json').then((r) => {
      if (!r.ok) throw new Error('Failed to load goa-bridges.json for traffic');
      return r.json() as Promise<BridgeSpanRaw[]>;
    }),
    fetch('/data/goa-heritage.json').then((r) => {
      if (!r.ok) throw new Error('Failed to load goa-heritage.json for ferry');
      return r.json() as Promise<HeritageRaw[]>;
    }),
  ]);

  const loc = makeLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const group = new THREE.Group();
  group.name = 'goa-traffic-3d';
  group.frustumCulled = false;

  const worldToLocal = (wx: number, wz: number) => {
    const lat = meta.origin.lat - wz / meta.origin.mPerDegLat;
    const lon = meta.origin.lon + wx / meta.origin.mPerDegLon;
    return loc.toLocal(lon, lat);
  };

  // --- 1. Build Real Stitched Bridge Corridors from goa-bridges.json ---
  const bridgeById = new Map<number, BridgeSpanRaw>();
  for (const b of bridges) bridgeById.set(b.id, b);

  const lanes: LanePath[] = [];
  const pushBridgeLanes = (
    id: string,
    spanIds: number[],
    reverse: boolean,
    offsets: number[],
    speedMult: number,
  ) => {
    const llPts = stitchBridgeIds(byBridgeId(bridgeById), spanIds, reverse);
    if (llPts.length < 2) return;
    const localPts = llPts.map(([lon, lat]) => loc.toLocal(lon, lat));
    for (let i = 0; i < offsets.length; i++) {
      const lp = buildLanePath(
        `${id}-l${i}`,
        localPts,
        offsets[i],
        true,
        true,
        speedMult * (i === 1 ? 1.12 : 1.0),
        loc,
        meta,
        getElevationM,
        sampleBridgeDeckHeight,
      );
      if (lp) lanes.push(lp);
    }
  };

  const byBridgeId = (m: Map<number, BridgeSpanRaw>) => m;

  // Atal Setu (twin one-way decks, width 8.4m => lanes at -2.05m slow/left, +1.90m fast/right)
  pushBridgeLanes('atal-nb', [691631670, 759633066, 837098406, 812658839], false, [-2.05, 1.90], 1.18);
  pushBridgeLanes('atal-sb', [691631669, 658699077, 691631672], false, [-2.05, 1.90], 1.18);

  // New Zuari Bridge (twin one-way decks, viaduct 9.2m / main cable-stayed 11.6m => lanes at -2.35m, +2.10m)
  pushBridgeLanes('zuari-nb', [1009939435, 1381303044, 1381299855, 759634255, 1178275425], false, [-2.35, 2.10], 1.25);
  pushBridgeLanes('zuari-sb', [1381299847, 1009939434, 1381303046, 1381303045, 1235818132], false, [-2.35, 2.10], 1.25);

  // Old Mandovi Bridge (twin girder spans 8.8m)
  pushBridgeLanes('mandovi-old-nb', [156468722], false, [-1.95], 0.88);
  pushBridgeLanes('mandovi-old-sb', [85192605], true, [-1.95], 0.88);

  // Old Zuari Bridge (twin separate girder spans 9.6m)
  pushBridgeLanes('zuari-old-sb', [45078433], true, [-2.0], 0.90);
  pushBridgeLanes('zuari-old-nb', [156594426], true, [-2.0], 0.90);

  // Siolim Bridge (single 2-way concrete girder 9.2m => Indian LHT on both directions!)
  pushBridgeLanes('siolim-nb', [84917559], false, [-2.1], 0.80);
  pushBridgeLanes('siolim-sb', [84917559], true, [-2.1], 0.80);

  // Colvale Bridge (twin NH-66 girder spans 9.0m)
  pushBridgeLanes('colvale-nb', [1178564573], false, [-2.0], 1.05);
  pushBridgeLanes('colvale-sb', [1178564578], false, [-2.0], 1.05);

  // Manohar Parrikar Canacona Bypass (twin South Goa viaduct spans 8.6m)
  pushBridgeLanes('canacona-nb', [1491543866], false, [-1.95], 1.10);
  pushBridgeLanes('canacona-sb', [779954460], false, [-1.95], 1.10);

  // --- 2. Build Stitched Surface Corridors from goa-roads-major.json ---
  const corridorDefs: Array<{
    id: string;
    re: RegExp;
    maxChains: number;
    minLen: number;
    speedMult: number;
    quota: number;
    allowScooter: boolean;
    preferMidLat?: number;
    preferMidLon?: number;
  }> = [
    { id: 'db-marg', re: /^(Dayanand Bandodkar Marg|DB Marg)$/i, maxChains: 4, minLen: 600, speedMult: 0.72, quota: 10, allowScooter: true },
    { id: 'dona-paula', re: /^(Dr\. Jack Sequeira Road|Dr\. E Borges Road|Old Dona Paula Road)$/i, maxChains: 4, minLen: 900, speedMult: 0.78, quota: 8, allowScooter: true },
    { id: 'old-goa', re: /^(Panaji - Ribandar - Old Goa Road|Old Goa Road)$/i, maxChains: 2, minLen: 900, speedMult: 0.80, quota: 8, allowScooter: true },
    { id: 'calangute', re: /^(Aguada ?- ?Siolim Road|Calangute - Mapusa Road|Calangute Baga Road|Fort Aguada Road|Candolim Beach Road)/i, maxChains: 5, minLen: 1100, speedMult: 0.74, quota: 12, allowScooter: true },
    { id: 'porvorim', re: /^(Porvorim Elevated Corridor|Chogm Road|Betim Veren Saligao Road|Verem - Nerul Road)$/i, maxChains: 4, minLen: 1800, speedMult: 0.92, quota: 8, allowScooter: true },
    { id: 'margao', re: /^(Margaon Ponda State Highway|St\. Joquim Road|Chandor - Margao Road)$/i, maxChains: 3, minLen: 2500, speedMult: 0.84, quota: 6, allowScooter: true },
    { id: 'nh66', re: /^(NH66|Mumbai - Goa Highway)$/i, maxChains: 4, minLen: 4500, speedMult: 1.15, quota: 8, allowScooter: false, preferMidLat: 15.46, preferMidLon: 73.88 },
  ];

  const laneMeta = new Map<string, { allowScooter: boolean; corridorId: string }>();
  for (const lp of lanes) {
    const isAtal = lp.id.startsWith('atal-');
    const isZuariNew = lp.id.startsWith('zuari-nb') || lp.id.startsWith('zuari-sb');
    const isCanacona = lp.id.startsWith('canacona-');
    const isColvale = lp.id.startsWith('colvale-');
    laneMeta.set(lp.id, {
      allowScooter: !(isAtal || isZuariNew || isCanacona || isColvale),
      corridorId: lp.id.split('-l')[0],
    });
  }

  // Track which surface lanes are undivided 2-way vs divided 1-way
  const isParallelOpposite = (a: RoadChain, pool: RoadChain[]): boolean => {
    const mid = a.pts[Math.floor(a.pts.length / 2)];
    const nxt = a.pts[Math.min(a.pts.length - 1, Math.floor(a.pts.length / 2) + 1)];
    const [adx, adz] = unit2(nxt[0] - mid[0], nxt[1] - mid[1]);
    for (const b of pool) {
      if (b === a) continue;
      for (let i = 0; i < b.pts.length - 1; i++) {
        const bp = b.pts[i];
        const d = Math.hypot(bp[0] - mid[0], bp[1] - mid[1]);
        if (d < 26) {
          const bn = b.pts[i + 1];
          const [bdx, bdz] = unit2(bn[0] - bp[0], bn[1] - bp[1]);
          if (adx * bdx + adz * bdz < -0.5) return true;
        }
      }
    }
    return false;
  };

  const corridorSurfaceLanes = new Map<string, LanePath[]>();

  for (const def of corridorDefs) {
    const segs: Array<{ pts: Array<[number, number]>; len: number; name: string; c: number; b: number }> = [];
    for (const r of majorRoads) {
      const nm = (r.n || r.r || '').trim();
      if (!def.re.test(nm) || r.p.length < 4) continue;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i], r.p[i + 1]]);
      let len = 0;
      for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      if (len < 22) continue;
      segs.push({ pts, len, name: nm, c: r.c, b: r.b });
    }

    const stitched = stitchRoadSegments(segs).filter((c) => c.len >= def.minLen);
    if (def.preferMidLat !== undefined && def.preferMidLon !== undefined) {
      const px = (def.preferMidLon - meta.origin.lon) * meta.origin.mPerDegLon;
      const pz = (meta.origin.lat - def.preferMidLat) * meta.origin.mPerDegLat;
      stitched.sort((a, b) => {
        const am = a.pts[Math.floor(a.pts.length / 2)];
        const bm = b.pts[Math.floor(b.pts.length / 2)];
        const da = Math.hypot(am[0] - px, am[1] - pz) - a.len * 0.25;
        const db = Math.hypot(bm[0] - px, bm[1] - pz) - b.len * 0.25;
        return da - db;
      });
    } else {
      stitched.sort((a, b) => b.len - a.len);
    }

    const chosen = stitched.slice(0, def.maxChains);
    const created: LanePath[] = [];
    for (let i = 0; i < chosen.length; i++) {
      const ch = chosen[i];
      const localPts = ch.pts.map(([wx, wz]) => worldToLocal(wx, wz));
      const divided = isParallelOpposite(ch, stitched);
      const fwdOffset = divided ? -1.15 : -2.05;
      const fwdLane = buildLanePath(
        `${def.id}-c${i}-f`,
        localPts,
        fwdOffset,
        false,
        ch.isBridge,
        def.speedMult,
        loc,
        meta,
        getElevationM,
        sampleBridgeDeckHeight,
      );
      if (fwdLane) {
        lanes.push(fwdLane);
        created.push(fwdLane);
        laneMeta.set(fwdLane.id, { allowScooter: def.allowScooter, corridorId: def.id });
      }
      if (!divided) {
        const revPts = localPts.slice().reverse();
        const revLane = buildLanePath(
          `${def.id}-c${i}-r`,
          revPts,
          -2.05,
          false,
          ch.isBridge,
          def.speedMult,
          loc,
          meta,
          getElevationM,
          sampleBridgeDeckHeight,
        );
        if (revLane) {
          lanes.push(revLane);
          created.push(revLane);
          laneMeta.set(revLane.id, { allowScooter: def.allowScooter, corridorId: def.id });
        }
      }
    }
    corridorSurfaceLanes.set(def.id, created);
  }

  // --- 3. Populate ~96 Authentic Goan Vehicles ---
  const rng = seededRand(20261227);
  const agents: TrafficAgent[] = [];
  const counts: Record<Archetype, number> = { taxi: 0, sedan: 0, ktc: 0, scooter: 0, truck: 0 };
  let totalGlass = 0;
  let totalWheels = 0;
  let totalHL = 0;
  let totalTL = 0;

  const pickArchetype = (allowScooter: boolean, isFastLane: boolean, isHighway: boolean): Archetype => {
    const r = rng();
    if (isFastLane) {
      return r < 0.44 ? 'taxi' : 'sedan';
    }
    if (isHighway) {
      if (r < 0.28) return 'taxi';
      if (r < 0.56) return 'sedan';
      if (r < 0.78) return 'ktc';
      return 'truck';
    }
    if (allowScooter) {
      if (r < 0.24) return 'taxi';
      if (r < 0.46) return 'sedan';
      if (r < 0.74) return 'scooter';
      if (r < 0.87) return 'ktc';
      return 'truck';
    }
    if (r < 0.34) return 'taxi';
    if (r < 0.68) return 'sedan';
    if (r < 0.84) return 'ktc';
    return 'truck';
  };

  const spawnOnLane = (lane: LanePath, count: number, forcedArch?: Archetype) => {
    const metaInfo = laneMeta.get(lane.id) ?? { allowScooter: true, corridorId: lane.id };
    const isFastLane = lane.id.endsWith('-l1');
    for (let i = 0; i < count; i++) {
      const arch = forcedArch ?? pickArchetype(metaInfo.allowScooter, isFastLane, lane.isBridge || metaInfo.corridorId === 'nh66');
      const spec = ARCHETYPES[arch];
      const frac = (i + 0.15 + rng() * 0.65) / count;
      const s = frac * lane.totalLen;
      const baseSpd =
        arch === 'ktc'
          ? (10.5 + rng() * 2.5) * lane.speedMult
          : arch === 'truck'
            ? (9.5 + rng() * 2.2) * lane.speedMult
            : arch === 'scooter'
              ? (8.8 + rng() * 2.6) * lane.speedMult
              : (12.8 + rng() * 4.2) * lane.speedMult;

      const idx = agents.length;
      lane.vehicleIndices.push(idx);
      const slot = counts[arch]++;
      let glassSlot = -1;
      if (arch === 'taxi' || arch === 'sedan') {
        glassSlot = totalGlass++;
      }

      agents.push({
        lane,
        s,
        baseSpeed: Math.max(6.5, Math.min(22.5, baseSpd)),
        speed: baseSpd,
        archetype: arch,
        slot,
        glassSlot,
        wheelOffset: totalWheels,
        wheelSpin: rng() * Math.PI * 2,
        wheelAngle: 0,
        hlOffset: totalHL,
        tlOffset: totalTL,
        shadowSlot: idx,
        poolSlot: idx,
        beamSlot: idx,
        curWx: 0,
        curWz: 0,
        bobPhase: rng() * Math.PI * 2,
        curScale: 1,
      });

      totalWheels += spec.wheels.length;
      totalHL += spec.headlights.length;
      totalTL += spec.taillights.length;
    }
  };

  // Explicit guaranteed iconic bridge traffic mix (36 vehicles across Goa's famous bridges!)
  const findLane = (id: string) => lanes.find((l) => l.id === id);
  const spawnBridgePair = (prefix: string, leftSpec: Archetype[], rightSpec: Archetype[]) => {
    const l0 = findLane(`${prefix}-l0`);
    const l1 = findLane(`${prefix}-l1`);
    if (l0) leftSpec.forEach((a, i) => spawnOnLaneFixed(l0, (i + 0.25) / leftSpec.length, a));
    if (l1) rightSpec.forEach((a, i) => spawnOnLaneFixed(l1, (i + 0.55) / rightSpec.length, a));
  };

  const spawnOnLaneFixed = (lane: LanePath, frac: number, arch: Archetype) => {
    const spec = ARCHETYPES[arch];
    const baseSpd =
      arch === 'ktc'
        ? (11.2 + rng() * 1.8) * lane.speedMult
        : arch === 'truck'
          ? (10.0 + rng() * 1.8) * lane.speedMult
          : arch === 'scooter'
            ? (9.2 + rng() * 2.0) * lane.speedMult
            : (13.8 + rng() * 3.8) * lane.speedMult;

    const idx = agents.length;
    lane.vehicleIndices.push(idx);
    const slot = counts[arch]++;
    const glassSlot = arch === 'taxi' || arch === 'sedan' ? totalGlass++ : -1;

    agents.push({
      lane,
      s: ((frac % 1) + 1) % 1 * lane.totalLen,
      baseSpeed: Math.max(7.0, Math.min(23.5, baseSpd)),
      speed: baseSpd,
      archetype: arch,
      slot,
      glassSlot,
      wheelOffset: totalWheels,
      wheelSpin: rng() * Math.PI * 2,
      wheelAngle: 0,
      hlOffset: totalHL,
      tlOffset: totalTL,
      shadowSlot: idx,
      poolSlot: idx,
      beamSlot: idx,
      curWx: 0,
      curWz: 0,
      bobPhase: rng() * Math.PI * 2,
      curScale: 1,
    });
    totalWheels += spec.wheels.length;
    totalHL += spec.headlights.length;
    totalTL += spec.taillights.length;
  };

  // Atal Setu (14 vehicles — zero scooters per authentic Goa rule!)
  spawnBridgePair('atal-nb', ['ktc', 'taxi', 'truck', 'sedan'], ['sedan', 'taxi', 'sedan']);
  spawnBridgePair('atal-sb', ['truck', 'ktc', 'sedan', 'taxi'], ['taxi', 'sedan', 'taxi']);

  // New Zuari Bridge (14 vehicles — highway mix across cable-stayed span & approach viaducts!)
  spawnBridgePair('zuari-nb', ['ktc', 'truck', 'taxi', 'sedan'], ['sedan', 'taxi', 'sedan']);
  spawnBridgePair('zuari-sb', ['truck', 'sedan', 'ktc', 'taxi'], ['taxi', 'sedan', 'taxi']);

  // Old Mandovi Bridge (4 vehicles — iconic scooters & local KTC!)
  for (const id of ['mandovi-old-nb-l0', 'mandovi-old-sb-l0']) {
    const l = findLane(id);
    if (l) {
      spawnOnLaneFixed(l, 0.25, id.includes('nb') ? 'ktc' : 'taxi');
      spawnOnLaneFixed(l, 0.72, 'scooter');
    }
  }
  // Old Zuari, Siolim, Colvale, Canacona (8 vehicles)
  for (const [id, list] of [
    ['zuari-old-nb-l0', ['truck']],
    ['zuari-old-sb-l0', ['sedan']],
    ['siolim-nb-l0', ['scooter']],
    ['siolim-sb-l0', ['taxi']],
    ['colvale-nb-l0', ['ktc']],
    ['colvale-sb-l0', ['sedan']],
    ['canacona-nb-l0', ['truck']],
    ['canacona-sb-l0', ['taxi']],
  ] as Array<[string, Archetype[]]>) {
    const l = findLane(id);
    if (l) list.forEach((a, i) => spawnOnLaneFixed(l, (i + 0.4) / list.length, a));
  }

  // Distribute surface traffic (~52 vehicles across DB Marg, Dona Paula, Old Goa, Calangute, Porvorim, Margao, NH-66)
  for (const def of corridorDefs) {
    const list = corridorSurfaceLanes.get(def.id) ?? [];
    if (list.length === 0) continue;
    for (let i = 0; i < def.quota; i++) {
      const targetLane = list[i % list.length];
      spawnOnLane(targetLane, 1);
    }
  }

  // --- 4. Build Shared Low-Draw-Call InstancedMeshes (~18 total!) ---
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  const makeInst = (
    name: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
  ): THREE.InstancedMesh => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.name = name;
    m.frustumCulled = false;
    m.count = count;
    group.add(m);
    return m;
  };

  const carBodyGeo = trackGeo(buildCarBodyGeometry());
  const carGlassGeo = trackGeo(buildCarGlassGeometry());
  const taxiLiveryGeo = trackGeo(buildTaxiLiveryGeometry());
  const taxiSignGeo = trackGeo(new THREE.BoxGeometry(0.60, 0.20, 0.25).translate(0, 1.59, 0.08));
  const ktcBodyGeo = trackGeo(buildKtcBusBodyGeometry());
  const ktcGlassGeo = trackGeo(buildKtcBusGlassGeometry());
  const scooterBodyGeo = trackGeo(buildScooterBodyGeometry());
  const scooterRiderGeo = trackGeo(buildScooterRiderGeometry());
  const truckCabGeo = trackGeo(buildTruckCabGeometry());
  const truckCargoGeo = trackGeo(buildTruckCargoGeometry());
  const truckGlassGeo = trackGeo(buildTruckGlassGeometry());
  const wheelGeo = trackGeo(buildWheelGeometry());
  const lampGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const shadowGeo = trackGeo(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const poolGeo = trackGeo(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const beamGeo = trackGeo(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  beamGeo.translate(0, 0, 0.5); // origin at headlamp edge, extends forward along +Z!

  const shadowTex = trackTex(createContactShadowTexture());
  const poolTex = trackTex(createHeadlightPoolTexture());
  const beamTex = trackTex(createHeadlightBeamTexture());
  const wakeTex = trackTex(createWakeTexture());

  const taxiBodyMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.26 }));
  const taxiLiveryMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.22 }));
  const taxiSignMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffc82c,
      emissive: 0xffb319,
      emissiveIntensity: 1.5,
      roughness: 0.28,
      metalness: 0.1,
    }),
  );
  const sedanBodyMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.34 }));
  const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x162535, roughness: 0.08, metalness: 0.86 }));
  const ktcBodyMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.16 }));
  const scooterBodyMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.30, metalness: 0.24 }));
  const scooterRiderMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.08 }));
  const truckCabMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.22 }));
  const truckCargoMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.06 }));
  const wheelMat = trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.14 }));

  const hlMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfff5d4 }));
  const tlMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff2820 }));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  const poolMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xffdf9e,
      transparent: true,
      opacity: 0.50,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const beamMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: beamTex,
      color: 0xffe8b4,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // Create InstancedMeshes (18 total!)
  const instTaxiBody = makeInst('traffic-taxi-body', carBodyGeo, taxiBodyMat, counts.taxi);
  const instTaxiLivery = makeInst('traffic-taxi-livery', taxiLiveryGeo, taxiLiveryMat, counts.taxi);
  const instTaxiSigns = makeInst('traffic-taxi-signs', taxiSignGeo, taxiSignMat, counts.taxi);
  const instSedanBody = makeInst('traffic-sedan-body', carBodyGeo, sedanBodyMat, counts.sedan);
  const instCarGlass = makeInst('traffic-car-glass', carGlassGeo, glassMat, totalGlass);
  const instKtcBody = makeInst('traffic-ktc-body', ktcBodyGeo, ktcBodyMat, counts.ktc);
  const instKtcGlass = makeInst('traffic-ktc-glass', ktcGlassGeo, glassMat, counts.ktc);
  const instScooterBody = makeInst('traffic-scooter-body', scooterBodyGeo, scooterBodyMat, counts.scooter);
  const instScooterRider = makeInst('traffic-scooter-rider', scooterRiderGeo, scooterRiderMat, counts.scooter);
  const instTruckCab = makeInst('traffic-truck-cab', truckCabGeo, truckCabMat, counts.truck);
  const instTruckCargo = makeInst('traffic-truck-cargo', truckCargoGeo, truckCargoMat, counts.truck);
  const instTruckGlass = makeInst('traffic-truck-glass', truckGlassGeo, glassMat, counts.truck);
  const instWheels = makeInst('traffic-wheels', wheelGeo, wheelMat, totalWheels);
  const instHL = makeInst('traffic-headlights', lampGeo, hlMat, totalHL);
  const instTL = makeInst('traffic-taillights', lampGeo, tlMat, totalTL);
  const instShadows = makeInst('traffic-shadows', shadowGeo, shadowMat, agents.length);
  const instPools = makeInst('traffic-hl-pools', poolGeo, poolMat, agents.length);
  const instBeams = makeInst('traffic-hl-beams', beamGeo, beamMat, agents.length);

  // Authentic Goan vehicle color palettes
  const sedanPalette = [0xe8edf2, 0xb8c0cc, 0x3b495c, 0x1d3f66, 0x6f1e28, 0x565d66, 0x8f7e68];
  const scooterPalette = [0x2ea89c, 0xd84638, 0xf2e9d8, 0x265c96, 0xe8b92e, 0x6c757d];
  const truckCabPalette = [0xd9621a, 0x1e5f99, 0xebe2ce, 0xd4961a, 0x2d6b4c];
  const truckTarpPalette = [0x4c5f3f, 0x24497a, 0x9c6d3e, 0x3c434d];

  const cTmp = new THREE.Color();
  for (const ag of agents) {
    if (ag.archetype === 'taxi') {
      // 70% iconic Goan white + coastal blue tourist taxi, 30% classic black + yellow taxi!
      const isWhiteBlue = rng() < 0.70;
      cTmp.setHex(isWhiteBlue ? 0xf6f8fa : 0x1e2228);
      instTaxiBody.setColorAt(ag.slot, cTmp);
      cTmp.setHex(isWhiteBlue ? 0x1284b5 : 0xf4b616);
      instTaxiLivery.setColorAt(ag.slot, cTmp);
    } else if (ag.archetype === 'sedan') {
      cTmp.setHex(sedanPalette[Math.floor(rng() * sedanPalette.length)]);
      instSedanBody.setColorAt(ag.slot, cTmp);
    } else if (ag.archetype === 'scooter') {
      cTmp.setHex(scooterPalette[Math.floor(rng() * scooterPalette.length)]);
      instScooterBody.setColorAt(ag.slot, cTmp);
    } else if (ag.archetype === 'truck') {
      cTmp.setHex(truckCabPalette[Math.floor(rng() * truckCabPalette.length)]);
      instTruckCab.setColorAt(ag.slot, cTmp);
      cTmp.setHex(truckTarpPalette[Math.floor(rng() * truckTarpPalette.length)]);
      instTruckCargo.setColorAt(ag.slot, cTmp);
    }
  }
  if (instTaxiBody.instanceColor) instTaxiBody.instanceColor.needsUpdate = true;
  if (instTaxiLivery.instanceColor) instTaxiLivery.instanceColor.needsUpdate = true;
  if (instSedanBody.instanceColor) instSedanBody.instanceColor.needsUpdate = true;
  if (instScooterBody.instanceColor) instScooterBody.instanceColor.needsUpdate = true;
  if (instTruckCab.instanceColor) instTruckCab.instanceColor.needsUpdate = true;
  if (instTruckCargo.instanceColor) instTruckCargo.instanceColor.needsUpdate = true;

  // --- 5. Build Real Panaji <-> Betim Ro-Ro Ferry Shuttle ---
  const panajiFerry = heritage.find((h) => /panaji ferry/i.test(h.name));
  const betimFerry = heritage.find((h) => /betim ferry/i.test(h.name));
  const ferry = buildRoRoFerry(
    panajiFerry?.lat ?? 15.501756,
    panajiFerry?.lon ?? 73.825694,
    betimFerry?.lat ?? 15.505711,
    betimFerry?.lon ?? 73.825515,
    loc,
    wakeTex,
  );
  group.add(ferry.group);

  // Reusable zero-allocation scratch math objects
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3(1, 1, 1);
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _vMat = new THREE.Matrix4();
  const _subPos = new THREE.Vector3();
  const _subQuat = new THREE.Quaternion();
  const _subScale = new THREE.Vector3();
  const _subEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _subMat = new THREE.Matrix4();
  const _poolTilt = new THREE.Quaternion();
  const _beamTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.085, 0, 0, 'YXZ'));

  let lastElapsed: number | null = null;
  let lastTod: TimeOfDay | null = null;

  const applyTodLighting = (tod: TimeOfDay) => {
    if (tod === 'noon') {
      instPools.visible = false;
      instBeams.visible = false;
      hlMat.color.setHex(0xe8e5d8);
      tlMat.color.setHex(0xb82822);
      taxiSignMat.emissiveIntensity = 0.25;
      shadowMat.opacity = 0.68;
      ferry.cabinGlowMat.emissiveIntensity = 0.3;
      ferry.deckLampMat.emissiveIntensity = 0.35;
      ferry.navRedMat.emissiveIntensity = 0.9;
      ferry.navGreenMat.emissiveIntensity = 0.9;
      ferry.navWhiteMat.emissiveIntensity = 0.9;
    } else if (tod === 'dawn') {
      instPools.visible = true;
      instBeams.visible = true;
      poolMat.opacity = 0.28;
      beamMat.opacity = 0.14;
      hlMat.color.setHex(0xfff1c6);
      tlMat.color.setHex(0xff3024);
      taxiSignMat.emissiveIntensity = 1.25;
      shadowMat.opacity = 0.62;
      ferry.cabinGlowMat.emissiveIntensity = 1.2;
      ferry.deckLampMat.emissiveIntensity = 1.4;
      ferry.navRedMat.emissiveIntensity = 1.9;
      ferry.navGreenMat.emissiveIntensity = 1.9;
      ferry.navWhiteMat.emissiveIntensity = 1.9;
    } else if (tod === 'sunset') {
      instPools.visible = true;
      instBeams.visible = true;
      poolMat.opacity = 0.52;
      beamMat.opacity = 0.24;
      hlMat.color.setHex(0xfff5cf);
      tlMat.color.setHex(0xff2c20);
      taxiSignMat.emissiveIntensity = 1.9;
      shadowMat.opacity = 0.72;
      ferry.cabinGlowMat.emissiveIntensity = 1.9;
      ferry.deckLampMat.emissiveIntensity = 2.1;
      ferry.navRedMat.emissiveIntensity = 2.3;
      ferry.navGreenMat.emissiveIntensity = 2.3;
      ferry.navWhiteMat.emissiveIntensity = 2.3;
    } else {
      instPools.visible = true;
      instBeams.visible = true;
      poolMat.opacity = 0.80;
      beamMat.opacity = 0.42;
      hlMat.color.setHex(0xfff9de);
      tlMat.color.setHex(0xff3a2a);
      taxiSignMat.emissiveIntensity = 2.5;
      shadowMat.opacity = 0.78;
      ferry.cabinGlowMat.emissiveIntensity = 2.8;
      ferry.deckLampMat.emissiveIntensity = 2.8;
      ferry.navRedMat.emissiveIntensity = 2.8;
      ferry.navGreenMat.emissiveIntensity = 2.8;
      ferry.navWhiteMat.emissiveIntensity = 2.8;
    }
  };

  // Sample lane coordinates via binary search on cumulative distance (zero alloc)
  const sampleLaneAt = (lane: LanePath, s: number): { i0: number; i1: number; t: number } => {
    const d = lane.dist;
    const n = d.length;
    if (s <= 0) return { i0: 0, i1: 1, t: 0 };
    if (s >= lane.totalLen) return { i0: n - 2, i1: n - 1, t: 1 };
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (d[mid] <= s) lo = mid;
      else hi = mid;
    }
    const span = Math.max(0.001, d[hi] - d[lo]);
    return { i0: lo, i1: hi, t: (s - d[lo]) / span };
  };

  const update = (elapsed: number, tod: TimeOfDay, playerWorldX: number, playerWorldZ: number) => {
    const dt = lastElapsed === null ? 0.016 : Math.max(0, Math.min(0.1, elapsed - lastElapsed));
    lastElapsed = elapsed;

    if (tod !== lastTod) {
      lastTod = tod;
      applyTodLighting(tod);
    }

    // 1. Update speeds with gentle car-following spacing per lane & player politeness
    for (let li = 0; li < lanes.length; li++) {
      const lane = lanes[li];
      const vIds = lane.vehicleIndices;
      const vLen = vIds.length;
      for (let k = 0; k < vLen; k++) {
        const ag = agents[vIds[k]];
        let targetSpeed = ag.baseSpeed;
        const spec = ARCHETYPES[ag.archetype];

        // Avoid overtaking straight through a slower vehicle ahead in the same lane
        if (vLen > 1) {
          for (let j = 0; j < vLen; j++) {
            if (j === k) continue;
            const other = agents[vIds[j]];
            let gap = other.s - ag.s;
            if (gap < 0) gap += lane.totalLen;
            const minGap = spec.halfL + ARCHETYPES[other.archetype].halfL + 8.5;
            if (gap > 0.1 && gap < minGap + 14.0) {
              if (gap < minGap) {
                targetSpeed = Math.min(targetSpeed, other.speed * 0.65);
              } else {
                const factor = (gap - minGap) / 14.0;
                targetSpeed = Math.min(targetSpeed, other.speed + (targetSpeed - other.speed) * factor);
              }
            }
          }
        }

        // Gently slow down if right behind player's car
        const dpx = playerWorldX - ag.curWx;
        const dpz = playerWorldZ - ag.curWz;
        if (dpx * dpx + dpz * dpz < 18 * 18) {
          targetSpeed *= 0.45;
        }

        ag.speed += (targetSpeed - ag.speed) * Math.min(1, dt * 3.5);
        ag.s += ag.speed * dt;
        if (ag.s >= lane.totalLen) ag.s -= lane.totalLen;
        ag.wheelSpin += (ag.speed * dt) / (ag.archetype === 'scooter' ? 0.24 : ag.archetype === 'ktc' ? 0.48 : 0.34);
      }
    }

    // 2. Write InstancedMesh transforms (zero allocations!)
    const showPools = instPools.visible;
    const showBeams = instBeams.visible;

    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      const lane = ag.lane;
      const spec = ARCHETYPES[ag.archetype];
      const { i0, i1, t } = sampleLaneAt(lane, ag.s);

      const lx = lane.x[i0] + (lane.x[i1] - lane.x[i0]) * t;
      const ly = lane.y[i0] + (lane.y[i1] - lane.y[i0]) * t;
      const lz = lane.z[i0] + (lane.z[i1] - lane.z[i0]) * t;
      ag.curWx = lane.wx[i0] + (lane.wx[i1] - lane.wx[i0]) * t;
      ag.curWz = lane.wz[i0] + (lane.wz[i1] - lane.wz[i0]) * t;

      const tx = lane.tx[i0] + (lane.tx[i1] - lane.tx[i0]) * t;
      const tz = lane.tz[i0] + (lane.tz[i1] - lane.tz[i0]) * t;
      const yaw = Math.atan2(tx, tz);
      const pitch = lane.pitch[i0] + (lane.pitch[i1] - lane.pitch[i0]) * t;

      // Soft scale-in / scale-out over first & last 20m so corridor wraps never pop abruptly
      const edgeDist = Math.min(ag.s, lane.totalLen - ag.s);
      const edgeScale = edgeDist < 20 ? Math.max(0.001, edgeDist / 20) : 1.0;
      ag.curScale = edgeScale;

      // Subtle suspension/scooter micro-lean for life
      const microRoll = ag.archetype === 'scooter' ? Math.sin(elapsed * 2.1 + ag.bobPhase) * 0.04 : 0;

      _euler.set(pitch, yaw, microRoll, 'YXZ');
      _quat.setFromEuler(_euler);
      _pos.set(lx, ly, lz);
      _scale.setScalar(edgeScale);
      _vMat.compose(_pos, _quat, _scale);

      if (ag.archetype === 'taxi') {
        instTaxiBody.setMatrixAt(ag.slot, _vMat);
        instTaxiLivery.setMatrixAt(ag.slot, _vMat);
        instTaxiSigns.setMatrixAt(ag.slot, _vMat);
        instCarGlass.setMatrixAt(ag.glassSlot, _vMat);
      } else if (ag.archetype === 'sedan') {
        instSedanBody.setMatrixAt(ag.slot, _vMat);
        instCarGlass.setMatrixAt(ag.glassSlot, _vMat);
      } else if (ag.archetype === 'ktc') {
        instKtcBody.setMatrixAt(ag.slot, _vMat);
        instKtcGlass.setMatrixAt(ag.slot, _vMat);
      } else if (ag.archetype === 'scooter') {
        instScooterBody.setMatrixAt(ag.slot, _vMat);
        instScooterRider.setMatrixAt(ag.slot, _vMat);
      } else {
        instTruckCab.setMatrixAt(ag.slot, _vMat);
        instTruckCargo.setMatrixAt(ag.slot, _vMat);
        instTruckGlass.setMatrixAt(ag.slot, _vMat);
      }

      // Wheels
      for (let wi = 0; wi < spec.wheels.length; wi++) {
        const w = spec.wheels[wi];
        _subPos.set(w.ox, w.oy, w.oz);
        _subEuler.set(ag.wheelSpin, 0, 0, 'YXZ');
        _subQuat.setFromEuler(_subEuler);
        _subScale.set(w.width, w.radius, w.radius);
        _subMat.compose(_subPos, _subQuat, _subScale);
        _subMat.premultiply(_vMat);
        instWheels.setMatrixAt(ag.wheelOffset + wi, _subMat);
      }

      // Headlights & Taillights
      for (let hi = 0; hi < spec.headlights.length; hi++) {
        const h = spec.headlights[hi];
        _subPos.set(h.ox, h.oy, h.oz);
        _subQuat.identity();
        _subScale.set(h.sx, h.sy, h.sz);
        _subMat.compose(_subPos, _subQuat, _subScale);
        _subMat.premultiply(_vMat);
        instHL.setMatrixAt(ag.hlOffset + hi, _subMat);
      }
      for (let ti = 0; ti < spec.taillights.length; ti++) {
        const tl = spec.taillights[ti];
        _subPos.set(tl.ox, tl.oy, tl.oz);
        _subQuat.identity();
        _subScale.set(tl.sx, tl.sy, tl.sz);
        _subMat.compose(_subPos, _subQuat, _subScale);
        _subMat.premultiply(_vMat);
        instTL.setMatrixAt(ag.tlOffset + ti, _subMat);
      }

      // Grounded Contact Shadow
      _subPos.set(0, 0.032, 0);
      _subQuat.identity();
      _subScale.set(spec.shadowW, 1, spec.shadowL);
      _subMat.compose(_subPos, _subQuat, _subScale);
      _subMat.premultiply(_vMat);
      instShadows.setMatrixAt(ag.shadowSlot, _subMat);

      // Headlight road pool & soft additive cone (dawn / sunset / night)
      if (showPools) {
        _subPos.set(0, 0.055, spec.poolZ);
        _poolTilt.identity();
        _subScale.set(spec.poolW, 1, spec.poolL);
        _subMat.compose(_subPos, _poolTilt, _subScale);
        _subMat.premultiply(_vMat);
        instPools.setMatrixAt(ag.poolSlot, _subMat);
      }
      if (showBeams) {
        _subPos.set(0, spec.beamY, spec.beamZ);
        _subScale.set(spec.beamW, 1, spec.beamL);
        _subMat.compose(_subPos, _beamTilt, _subScale);
        _subMat.premultiply(_vMat);
        instBeams.setMatrixAt(ag.beamSlot, _subMat);
      }
    }

    instTaxiBody.instanceMatrix.needsUpdate = true;
    instTaxiLivery.instanceMatrix.needsUpdate = true;
    instTaxiSigns.instanceMatrix.needsUpdate = true;
    instSedanBody.instanceMatrix.needsUpdate = true;
    instCarGlass.instanceMatrix.needsUpdate = true;
    instKtcBody.instanceMatrix.needsUpdate = true;
    instKtcGlass.instanceMatrix.needsUpdate = true;
    instScooterBody.instanceMatrix.needsUpdate = true;
    instScooterRider.instanceMatrix.needsUpdate = true;
    instTruckCab.instanceMatrix.needsUpdate = true;
    instTruckCargo.instanceMatrix.needsUpdate = true;
    instTruckGlass.instanceMatrix.needsUpdate = true;
    instWheels.instanceMatrix.needsUpdate = true;
    instHL.instanceMatrix.needsUpdate = true;
    instTL.instanceMatrix.needsUpdate = true;
    instShadows.instanceMatrix.needsUpdate = true;
    if (showPools) instPools.instanceMatrix.needsUpdate = true;
    if (showBeams) instBeams.instanceMatrix.needsUpdate = true;

    // 3. Update double-ended Panaji <-> Betim Ro-Ro Ferry Shuttle (bow always points North toward Betim!)
    const halfCycle = ferry.cycleDur * 0.5;
    const crossDur = halfCycle - ferry.dockPauseSec;
    const tMod = (elapsed + 14.0) % ferry.cycleDur;
    const headingNorth = tMod < halfCycle;
    const legT = headingNorth ? tMod : tMod - halfCycle;

    let frac = 0;
    let docked = false;
    let speedNorm = 0;
    if (legT < crossDur) {
      const u = legT / crossDur;
      // Smooth cosine ease-in/out departure & arrival
      const eased = 0.5 - 0.5 * Math.cos(u * Math.PI);
      frac = headingNorth ? eased : 1 - eased;
      speedNorm = Math.sin(u * Math.PI);
    } else {
      frac = headingNorth ? 1 : 0;
      docked = true;
      speedNorm = 0;
    }

    const fx = ferry.x0 + (ferry.x1 - ferry.x0) * frac;
    const fz = ferry.z0 + (ferry.z1 - ferry.z0) * frac;
    const fBob = 0.22 + Math.sin(elapsed * 1.15) * 0.11;
    ferry.group.position.set(fx, fBob, fz);
    ferry.group.rotation.y = ferry.headingNorth;
    ferry.group.rotation.z = Math.sin(elapsed * 0.85) * (docked ? 0.012 : 0.026);
    ferry.group.rotation.x = Math.sin(elapsed * 0.65) * 0.008;

    // Bow (+Z) meets Betim wharf when headingNorth completes; Stern (-Z) meets Panaji wharf when southbound completes.
    const rampTargetBow = docked && headingNorth ? 0.10 : -0.60;
    const rampTargetStern = docked && !headingNorth ? -0.10 : 0.60;
    ferry.bowRamp.rotation.x += (rampTargetBow - ferry.bowRamp.rotation.x) * Math.min(1, dt * 3.0);
    ferry.sternRamp.rotation.x += (rampTargetStern - ferry.sternRamp.rotation.x) * Math.min(1, dt * 3.0);

    // Flip trailing foam V-wake ribbon to whichever end is currently aft
    ferry.wakeMesh.position.z = headingNorth ? -(ferry.length * 0.5 + 13.0) : ferry.length * 0.5 + 13.0;
    ferry.wakeMesh.rotation.y = headingNorth ? 0 : Math.PI;
    ferry.wakeMat.opacity = speedNorm * 0.62;
    ferry.wakeMesh.visible = speedNorm > 0.05;
  };

  // Run one immediate initial placement so frame 0 renders vehicles in place (no clump at origin!)
  update(0, 'sunset', 999999, 999999);

  const getTrafficObstacles = (playerX: number, playerZ: number, radiusM: number): TrafficObstacle[] => {
    const out: TrafficObstacle[] = [];
    const r2 = radiusM * radiusM;
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      if (ag.curScale < 0.5) continue;
      const dx = ag.curWx - playerX;
      const dz = ag.curWz - playerZ;
      if (dx * dx + dz * dz <= r2) {
        out.push({
          x: ag.curWx,
          z: ag.curWz,
          radius: ARCHETYPES[ag.archetype].collisionRadius,
          speedMps: ag.speed,
        });
      }
    }
    return out;
  };

  const dispose = () => {
    const geoSet = new Set<THREE.BufferGeometry>(geometries);
    const matSet = new Set<THREE.Material>(materials);
    ferry.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geoSet.add(obj.geometry);
        if (Array.isArray(obj.material)) obj.material.forEach((m) => matSet.add(m));
        else matSet.add(obj.material);
      }
    });
    geoSet.forEach((g) => g.dispose());
    matSet.forEach((m) => m.dispose());
    for (const t of textures) t.dispose();
    group.clear();
  };

  return { group, update, getTrafficObstacles, dispose };
}
