import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import type { TimeOfDay } from '../types/goa';

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

export type TransitHubKind = 'airport' | 'rail' | 'bus' | 'ferry';

export interface GoaTransitHubsController {
  group: THREE.Group;
  getHubSearchEntries: () => Array<{
    name: string;
    kind: TransitHubKind;
    lat: number;
    lon: number;
    zoom: number;
  }>;
  update: (
    elapsed: number,
    tod: TimeOfDay,
    camLat: number,
    camLon: number,
    camZoom: number,
    isRealistic: boolean,
  ) => void;
  dispose: () => void;
}

/* -------------------------------------------------------------------------- */
/*  Shared World Coordinate Anchor (matches goaMonuments3D / goaDistricts3D)  */
/* -------------------------------------------------------------------------- */

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const MAX_HUB_BUILDS_PER_FRAME = 2;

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

/* -------------------------------------------------------------------------- */
/*  Transit & Heritage Data Types                                             */
/* -------------------------------------------------------------------------- */

interface RawRailLine {
  id: string;
  code: string;
  coords: Array<[number, number]>;
}

interface RawStation {
  id: string;
  code: string;
  name: string;
  operator: string;
  lineIds: string[];
  kind: string;
  major: boolean;
  lat: number;
  lon: number;
}

interface RawFerryTerminal {
  id: string;
  name: string;
  river: string;
  lat: number;
  lon: number;
}

interface RawFerryRoute {
  id: string;
  fromTerminalId: string;
  toTerminalId: string;
  coords: Array<[number, number]>;
  status?: string;
}

interface RawBusStop {
  id: string;
  name: string;
  kind: string;
  major: boolean;
  lat: number;
  lon: number;
}

interface RawAirport {
  id: string;
  iata: string;
  icao: string;
  name: string;
  lat: number;
  lon: number;
  elevationM: number;
  runway: {
    ref: string;
    lengthM: number;
    coords: [[number, number], [number, number]];
  };
}

interface RawTransitData {
  railLines?: RawRailLine[];
  stations?: RawStation[];
  ferryTerminals?: RawFerryTerminal[];
  ferryRoutes?: RawFerryRoute[];
  busStops?: RawBusStop[];
  airports?: RawAirport[];
}

interface RawHeritageEntry {
  name: string;
  kind?: string;
  category?: string;
  lat: number;
  lon: number;
}

interface HubAnimState {
  radars: THREE.Object3D[];
  beacons: THREE.Mesh[];
  approachStrobes: Array<{ mesh: THREE.Mesh; order: number }>;
}

interface HubDescriptor {
  id: string;
  name: string;
  kind: TransitHubKind;
  tier: 'hero' | 'major' | 'compact';
  lat: number;
  lon: number;
  x: number;
  z: number;
  searchZoom: number;
  loadRadiusM: number;
  hideRadiusM: number;
  minZoom: number;
  built: boolean;
  visible: boolean;
  group: THREE.Group | null;
  anim: HubAnimState | null;
  vectorHiddenNodes: THREE.Object3D[];
  buildFn: () => { group: THREE.Group; anim: HubAnimState; vectorHiddenNodes: THREE.Object3D[] };
}

/* -------------------------------------------------------------------------- */
/*  Geometry Helpers                                                          */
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

function noCull<T extends THREE.Object3D>(obj: T): T {
  obj.frustumCulled = false;
  return obj;
}

function boxMesh(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  tileM = 0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (tileM > 0) applyBoxUVs(geo, tileM);
  return noCull(new THREE.Mesh(geo, mat));
}

function makeCurvedCanopyGeo(
  spanW: number,
  archRise: number,
  thickness: number,
  length: number,
  segs = 14,
): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hw = spanW * 0.5;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = -hw + spanW * t;
    const y = Math.sin(t * Math.PI) * archRise;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const x = -hw + spanW * t;
    const y = Math.sin(t * Math.PI) * archRise - thickness;
    s.lineTo(x, y);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: length,
    bevelEnabled: false,
    curveSegments: segs,
  });
  geo.translate(0, 0, -length * 0.5);
  applyBoxUVs(geo, 4.0);
  geo.computeVertexNormals();
  return geo;
}

function makeWaveCanopyGeo(
  width: number,
  length: number,
  amp: number,
  thickness: number,
  segs = 20,
): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hw = width * 0.5;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = -hw + width * t;
    const y = Math.sin(t * Math.PI) * amp + Math.sin(t * Math.PI * 3) * (amp * 0.16);
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const x = -hw + width * t;
    const y = Math.sin(t * Math.PI) * amp + Math.sin(t * Math.PI * 3) * (amp * 0.16) - thickness;
    s.lineTo(x, y);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.25,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -length * 0.5);
  applyBoxUVs(geo, 6.0);
  geo.computeVertexNormals();
  return geo;
}

function makeTerrainRibbonGeo(
  samples: Array<{ x: number; y: number; z: number }>,
  halfWidth: number,
  skirtDepth: number,
): THREE.BufferGeometry {
  const n = samples.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  let cumDist = 0;
  for (let i = 0; i < n; i++) {
    const cur = samples[i];
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(n - 1, i + 1)];
    if (i > 0) cumDist += Math.hypot(cur.x - prev.x, cur.z - prev.z);

    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    // Right perpendicular in (+X=East, +Z=North)
    const rx = dz;
    const rz = -dx;

    const lx = cur.x - rx * halfWidth;
    const lz = cur.z - rz * halfWidth;
    const rxx = cur.x + rx * halfWidth;
    const rzz = cur.z + rz * halfWidth;

    // 4 verts per station: left-skirt, left-top, right-top, right-skirt
    pos.push(
      lx, cur.y - skirtDepth, lz,
      lx, cur.y, lz,
      rxx, cur.y, rzz,
      rxx, cur.y - skirtDepth, rzz,
    );
    const vCoord = cumDist / 16;
    uv.push(
      0, vCoord,
      0.15, vCoord,
      0.85, vCoord,
      1, vCoord,
    );
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Left skirt
    idx.push(a, a + 1, b, a + 1, b + 1, b);
    // Top surface (+Y facing up!)
    idx.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    // Right skirt
    idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function makeInstancedBoxes(
  matrices: THREE.Matrix4[],
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const inst = noCull(new THREE.InstancedMesh(geo, mat, matrices.length));
  for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

function makeInstancedSpheres(
  positions: Array<{ x: number; y: number; z: number; s?: number }>,
  radius: number,
  mat: THREE.Material,
): THREE.InstancedMesh {
  const geo = new THREE.SphereGeometry(radius, 8, 6);
  const inst = noCull(new THREE.InstancedMesh(geo, mat, positions.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  for (let i = 0; i < positions.length; i++) {
    const it = positions[i];
    const s = it.s ?? 1;
    p.set(it.x, it.y, it.z);
    sc.set(s, s, s);
    m.compose(p, q, sc);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

/* -------------------------------------------------------------------------- */
/*  Shared Materials & Canvas Sign Factory                                    */
/* -------------------------------------------------------------------------- */

interface HubMaterials {
  asphalt: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  concreteDark: THREE.MeshStandardMaterial;
  apron: THREE.MeshStandardMaterial;
  plasterCream: THREE.MeshStandardMaterial;
  plasterOchre: THREE.MeshStandardMaterial;
  plasterWhite: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  timber: THREE.MeshStandardMaterial;
  paving: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  steelDark: THREE.MeshStandardMaterial;
  roofSilver: THREE.MeshStandardMaterial;
  roofChampagne: THREE.MeshStandardMaterial;
  roofBlueSteel: THREE.MeshStandardMaterial;
  skylight: THREE.MeshStandardMaterial;
  glassBlue: THREE.MeshPhysicalMaterial;
  glassTerminalGlow: THREE.MeshStandardMaterial;
  ktcTeal: THREE.MeshStandardMaterial;
  ktcYellow: THREE.MeshStandardMaterial;
  railYellow: THREE.MeshStandardMaterial;
  marineTeal: THREE.MeshStandardMaterial;
  markingWhite: THREE.MeshStandardMaterial;
  markingYellow: THREE.MeshStandardMaterial;
  ballast: THREE.MeshStandardMaterial;
  railSteel: THREE.MeshStandardMaterial;
  lampWarm: THREE.MeshStandardMaterial;
  lampPool: THREE.MeshBasicMaterial;
  rwyWhite: THREE.MeshStandardMaterial;
  rwyAmber: THREE.MeshStandardMaterial;
  rwyGreen: THREE.MeshStandardMaterial;
  rwyRed: THREE.MeshStandardMaterial;
  beaconRed: THREE.MeshStandardMaterial;
  strobeWhite: THREE.MeshStandardMaterial;
  hazardBlack: THREE.MeshStandardMaterial;
  busBody: THREE.MeshStandardMaterial;
  busGlass: THREE.MeshStandardMaterial;
  rubberFender: THREE.MeshStandardMaterial;
  lifeRing: THREE.MeshStandardMaterial;
  signCache: Map<string, THREE.MeshStandardMaterial>;
  loadedTexs: THREE.Texture[];
  ownedMats: THREE.Material[];
}

function loadPbrTriplet(
  loader: THREE.TextureLoader,
  prefix: string,
  mat: THREE.MeshStandardMaterial,
  loadedTexs: THREE.Texture[],
  repeatX = 1,
  repeatY = 1,
): void {
  const prep = (t: THREE.Texture, isColor: boolean) => {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = 4;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    loadedTexs.push(t);
  };
  loader.load(
    `/textures/${prefix}_diff.jpg`,
    (t) => {
      prep(t, true);
      mat.map = t;
      mat.needsUpdate = true;
    },
    undefined,
    () => {
      /* tinted fallback */
    },
  );
  loader.load(
    `/textures/${prefix}_nor.jpg`,
    (t) => {
      prep(t, false);
      mat.normalMap = t;
      mat.normalScale.set(0.65, 0.65);
      mat.needsUpdate = true;
    },
    undefined,
    () => {
      /* fallback */
    },
  );
  loader.load(
    `/textures/${prefix}_rough.jpg`,
    (t) => {
      prep(t, false);
      mat.roughnessMap = t;
      mat.needsUpdate = true;
    },
    undefined,
    () => {
      /* fallback */
    },
  );
}

function makeSignMaterial(
  mats: HubMaterials,
  key: string,
  text: string,
  subtext: string,
  bg: string,
  fg: string,
  border: string,
  isEmissive = false,
): THREE.MeshStandardMaterial {
  const cached = mats.signCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = border;
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 502, 118);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = subtext ? 'bold 54px sans-serif' : 'bold 62px sans-serif';
  ctx.fillText(text.toUpperCase().slice(0, 20), 256, subtext ? 48 : 66);
  if (subtext) {
    ctx.font = 'bold 28px sans-serif';
    ctx.fillStyle = border === fg ? fg : border;
    ctx.fillText(subtext.toUpperCase().slice(0, 28), 256, 95);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  mats.loadedTexs.push(tex);

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.45,
    metalness: 0.08,
    emissive: isEmissive ? new THREE.Color(bg) : new THREE.Color(0x000000),
    emissiveMap: isEmissive ? tex : undefined,
    emissiveIntensity: isEmissive ? 0.2 : 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  mats.signCache.set(key, mat);
  mats.ownedMats.push(mat);
  return mat;
}

function makeRunwayNumberMaterial(mats: HubMaterials, numText: string): THREE.MeshStandardMaterial {
  const key = `rwy-num-${numText}`;
  const cached = mats.signCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = '#f3f4f6';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 170px sans-serif';
  ctx.fillText(numText, 128, 134);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  mats.loadedTexs.push(tex);

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.35,
    roughness: 0.85,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  mats.signCache.set(key, mat);
  mats.ownedMats.push(mat);
  return mat;
}

function makeLampPoolTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(255, 224, 150, 0.72)');
  g.addColorStop(0.45, 'rgba(255, 198, 108, 0.28)');
  g.addColorStop(1, 'rgba(255, 180, 90, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHubMaterials(loader: THREE.TextureLoader): HubMaterials {
  const loadedTexs: THREE.Texture[] = [];
  const poolTex = makeLampPoolTex();
  loadedTexs.push(poolTex);

  const matList: THREE.Material[] = [];
  const reg = <T extends THREE.Material>(m: T): T => {
    matList.push(m);
    return m;
  };

  const asphalt = reg(
    new THREE.MeshStandardMaterial({
      color: 0x3b4048,
      roughness: 0.9,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const concrete = reg(new THREE.MeshStandardMaterial({ color: 0xb7b8b3, roughness: 0.85, metalness: 0.05 }));
  const concreteDark = reg(new THREE.MeshStandardMaterial({ color: 0x767a7d, roughness: 0.9, metalness: 0.05 }));
  const apron = reg(
    new THREE.MeshStandardMaterial({
      color: 0xc2c3be,
      roughness: 0.86,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const plasterCream = reg(new THREE.MeshStandardMaterial({ color: 0xf1e6cc, roughness: 0.82, metalness: 0.02 }));
  const plasterOchre = reg(new THREE.MeshStandardMaterial({ color: 0xd9a13b, roughness: 0.8, metalness: 0.02 }));
  const plasterWhite = reg(new THREE.MeshStandardMaterial({ color: 0xf4f3ef, roughness: 0.78, metalness: 0.03 }));
  const terracotta = reg(new THREE.MeshStandardMaterial({ color: 0xb25438, roughness: 0.82, metalness: 0.03 }));
  const timber = reg(new THREE.MeshStandardMaterial({ color: 0x855c37, roughness: 0.78, metalness: 0.04 }));
  const paving = reg(new THREE.MeshStandardMaterial({ color: 0xa7a59e, roughness: 0.86, metalness: 0.03 }));
  const steel = reg(new THREE.MeshStandardMaterial({ color: 0x9aa4af, roughness: 0.38, metalness: 0.72 }));
  const steelDark = reg(new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.45, metalness: 0.65 }));
  const roofSilver = reg(new THREE.MeshStandardMaterial({ color: 0xd5dce3, roughness: 0.34, metalness: 0.58 }));
  const roofChampagne = reg(new THREE.MeshStandardMaterial({ color: 0xeae1cf, roughness: 0.36, metalness: 0.32 }));
  const roofBlueSteel = reg(new THREE.MeshStandardMaterial({ color: 0x6f92b3, roughness: 0.36, metalness: 0.55 }));
  const skylight = reg(
    new THREE.MeshStandardMaterial({
      color: 0xa5d8f3,
      emissive: 0xffd796,
      emissiveIntensity: 0.15,
      roughness: 0.18,
      metalness: 0.25,
      transparent: true,
      opacity: 0.78,
    }),
  );
  const glassBlue = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0x2c608a,
      roughness: 0.12,
      metalness: 0.22,
      reflectivity: 0.9,
      emissive: 0x16324d,
      emissiveIntensity: 0.15,
    }),
  );
  const glassTerminalGlow = reg(
    new THREE.MeshStandardMaterial({
      color: 0x9ec6e4,
      emissive: 0xffc870,
      emissiveIntensity: 0.4,
      roughness: 0.16,
      metalness: 0.3,
    }),
  );
  const ktcTeal = reg(new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.45, metalness: 0.18 }));
  const ktcYellow = reg(new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.42, metalness: 0.1 }));
  const railYellow = reg(new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.52, metalness: 0.05 }));
  const marineTeal = reg(new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.48, metalness: 0.18 }));
  const markingWhite = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf3f4f6,
      roughness: 0.8,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const markingYellow = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.75,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const ballast = reg(new THREE.MeshStandardMaterial({ color: 0x625d57, roughness: 0.96, metalness: 0.02 }));
  const railSteel = reg(new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.35, metalness: 0.82 }));
  const lampWarm = reg(
    new THREE.MeshStandardMaterial({
      color: 0xfff5d6,
      emissive: 0xffca68,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );
  const lampPool = reg(
    new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xffd584,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const rwyWhite = reg(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xf0f6ff,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  );
  const rwyAmber = reg(
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  );
  const rwyGreen = reg(
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16d960,
      emissiveIntensity: 2.5,
      roughness: 0.2,
    }),
  );
  const rwyRed = reg(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xff2222,
      emissiveIntensity: 2.5,
      roughness: 0.2,
    }),
  );
  const beaconRed = reg(
    new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: 0xff1e1e,
      emissiveIntensity: 3.2,
      roughness: 0.15,
    }),
  );
  const strobeWhite = reg(
    new THREE.MeshStandardMaterial({
      color: 0xeff6ff,
      emissive: 0xffffff,
      emissiveIntensity: 2.6,
      roughness: 0.15,
    }),
  );
  const hazardBlack = reg(new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.72, metalness: 0.1 }));
  const busBody = reg(new THREE.MeshStandardMaterial({ color: 0xe7eef0, roughness: 0.42, metalness: 0.22 }));
  const busGlass = reg(
    new THREE.MeshStandardMaterial({
      color: 0x1e3a5f,
      emissive: 0xffd27a,
      emissiveIntensity: 0.35,
      roughness: 0.15,
      metalness: 0.35,
    }),
  );
  const rubberFender = reg(new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.92, metalness: 0.04 }));
  const lifeRing = reg(new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.55, metalness: 0.04 }));

  // Async PBR textures from /textures/ (non-blocking, instant tinted fallbacks!)
  loadPbrTriplet(loader, 'asphalt', asphalt, loadedTexs, 1, 1);
  loadPbrTriplet(loader, 'concrete', concrete, loadedTexs, 1, 1);
  loadPbrTriplet(loader, 'concrete', apron, loadedTexs, 2, 2);
  loadPbrTriplet(loader, 'plaster', plasterCream, loadedTexs, 1, 1);
  loadPbrTriplet(loader, 'plaster', plasterWhite, loadedTexs, 1, 1);
  loadPbrTriplet(loader, 'terracotta', terracotta, loadedTexs, 1, 1);
  loadPbrTriplet(loader, 'wood', timber, loadedTexs, 1, 1);
  loadPbrTriplet(loader, 'paving', paving, loadedTexs, 1, 1);

  return {
    asphalt,
    concrete,
    concreteDark,
    apron,
    plasterCream,
    plasterOchre,
    plasterWhite,
    terracotta,
    timber,
    paving,
    steel,
    steelDark,
    roofSilver,
    roofChampagne,
    roofBlueSteel,
    skylight,
    glassBlue,
    glassTerminalGlow,
    ktcTeal,
    ktcYellow,
    railYellow,
    marineTeal,
    markingWhite,
    markingYellow,
    ballast,
    railSteel,
    lampWarm,
    lampPool,
    rwyWhite,
    rwyAmber,
    rwyGreen,
    rwyRed,
    beaconRed,
    strobeWhite,
    hazardBlack,
    busBody,
    busGlass,
    rubberFender,
    lifeRing,
    signCache: new Map(),
    loadedTexs,
    ownedMats: matList,
  };
}

/* -------------------------------------------------------------------------- */
/*  Shared Micro-Props                                                        */
/* -------------------------------------------------------------------------- */

function makeTallLampPost(
  mats: HubMaterials,
  height: number,
  addPool = true,
): THREE.Group {
  const g = new THREE.Group();
  const pole = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, height, 6), mats.steelDark));
  pole.position.y = height * 0.5;
  const arm = boxMesh(0.14, 0.12, 1.35, mats.steelDark);
  arm.position.set(0, height - 0.1, 0.55);
  const head = boxMesh(0.46, 0.18, 0.68, mats.lampWarm);
  head.position.set(0, height - 0.22, 1.05);
  g.add(pole, arm, head);
  if (addPool) {
    const pool = noCull(new THREE.Mesh(new THREE.PlaneGeometry(7.5, 7.5), mats.lampPool));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(0, 0.12, 1.05);
    g.add(pool);
  }
  return g;
}

function makeMiniKtcBus(mats: HubMaterials): THREE.Group {
  const g = new THREE.Group();
  const body = boxMesh(2.55, 2.5, 10.6, mats.busBody);
  body.position.y = 1.65;
  const stripe = boxMesh(2.6, 0.65, 10.65, mats.ktcTeal);
  stripe.position.y = 1.1;
  const skirt = boxMesh(2.6, 0.22, 10.65, mats.ktcYellow);
  skirt.position.y = 0.68;
  const winBand = boxMesh(2.61, 0.9, 9.6, mats.busGlass);
  winBand.position.set(0, 2.15, 0.2);
  const acPod = boxMesh(1.45, 0.34, 2.8, mats.plasterWhite);
  acPod.position.set(0, 3.05, 0.2);
  const wGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 10);
  wGeo.rotateZ(Math.PI / 2);
  for (const sx of [-1.22, 1.22]) {
    for (const sz of [-3.1, 3.0]) {
      const wheel = noCull(new THREE.Mesh(wGeo, mats.rubberFender));
      wheel.position.set(sx, 0.48, sz);
      g.add(wheel);
    }
  }
  g.add(body, stripe, skirt, winBand, acPod);
  return g;
}

function makeAtcTower(
  mats: HubMaterials,
  height: number,
  isModernMopa: boolean,
): { tower: THREE.Group; radar: THREE.Object3D; beacon: THREE.Mesh } {
  const tower = new THREE.Group();

  // Base podium skirt (anchored -8m down for terrain safety)
  const podium = boxMesh(isModernMopa ? 18 : 15, 14, isModernMopa ? 18 : 15, mats.concrete, 4);
  podium.position.y = -1;
  tower.add(podium);

  // Sculpted tapered concrete shaft
  const rBot = isModernMopa ? 4.4 : 3.9;
  const rTop = isModernMopa ? 3.2 : 3.0;
  const shaft = noCull(
    new THREE.Mesh(
      applyBoxUVs(new THREE.CylinderGeometry(rTop, rBot, height, isModernMopa ? 12 : 8), 4.0),
      isModernMopa ? mats.plasterWhite : mats.concrete,
    ),
  );
  shaft.position.y = height * 0.5;
  tower.add(shaft);

  // Architectural fin ribs on Mopa ATC tower
  if (isModernMopa) {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const fin = boxMesh(0.45, height * 0.88, 1.6, mats.roofChampagne);
      fin.position.set(Math.sin(a) * (rBot * 0.86), height * 0.44, Math.cos(a) * (rBot * 0.86));
      fin.rotation.y = a;
      tower.add(fin);
    }
  }

  // Lower equipment ring / catwalk collar
  const neck = noCull(
    new THREE.Mesh(new THREE.CylinderGeometry(rTop + 2.4, rTop + 0.5, 3.4, 12), mats.steelDark),
  );
  neck.position.y = height + 0.5;
  tower.add(neck);

  // Flared observation glass cab
  const cab = noCull(
    new THREE.Mesh(new THREE.CylinderGeometry(rTop + 3.6, rTop + 2.0, 5.2, 12), mats.glassTerminalGlow),
  );
  cab.position.y = height + 4.7;
  tower.add(cab);

  // Cab window mullions (dark steel vertical slats)
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const mul = boxMesh(0.22, 5.4, 0.32, mats.steelDark);
    mul.position.set(Math.sin(a) * (rTop + 2.95), height + 4.7, Math.cos(a) * (rTop + 2.95));
    mul.rotation.y = a;
    mul.rotation.x = -0.26;
    tower.add(mul);
  }

  // Overhanging ATC roof crown & railing
  const crown = noCull(
    new THREE.Mesh(
      new THREE.CylinderGeometry(rTop + 4.3, rTop + 3.8, 1.5, 12),
      isModernMopa ? mats.roofChampagne : mats.roofSilver,
    ),
  );
  crown.position.y = height + 8.0;
  tower.add(crown);

  // Rotating primary radar bar on mast
  const mast = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.55, 6.2, 8), mats.steel));
  mast.position.y = height + 11.6;
  tower.add(mast);

  const radar = new THREE.Group();
  radar.position.set(0, height + 14.5, 0);
  const dish = boxMesh(9.4, 1.5, 0.85, mats.plasterWhite);
  const hub = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.4, 8), mats.steelDark));
  radar.add(dish, hub);
  tower.add(radar);

  // Red aviation obstruction beacon atop mast
  const beacon = noCull(new THREE.Mesh(new THREE.SphereGeometry(0.82, 10, 8), mats.beaconRed));
  beacon.position.set(0, height + 16.0, 0);
  tower.add(beacon);

  return { tower, radar, beacon };
}

function makeJetBridge(mats: HubMaterials, length: number): THREE.Group {
  const g = new THREE.Group();
  const rotunda = noCull(new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 4.6, 10), mats.steel));
  rotunda.position.set(0, 6.0, 0);
  const leg = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, 6.4, 8), mats.steelDark));
  leg.position.set(0, 1.8, 0);
  const tube = boxMesh(3.4, 3.2, length, mats.roofSilver);
  tube.position.set(0, 6.0, length * 0.5);
  const glassStrip = boxMesh(3.5, 1.5, length * 0.88, mats.glassTerminalGlow);
  glassStrip.position.set(0, 6.1, length * 0.5);
  const wheelStrut = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 5.2, 6), mats.steelDark));
  wheelStrut.position.set(0, 2.1, length * 0.82);
  const cab = boxMesh(4.0, 3.6, 3.8, mats.steelDark);
  cab.position.set(0, 6.0, length + 1.2);
  g.add(rotunda, leg, tube, glassStrip, wheelStrut, cab);
  return g;
}

/* -------------------------------------------------------------------------- */
/*  1. Hero Airport Builder (GOX Mopa & GOI Dabolim)                          */
/* -------------------------------------------------------------------------- */

function buildAirportHub(
  ap: RawAirport,
  mats: HubMaterials,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  elevFn: (lat: number, lon: number) => number,
): { group: THREE.Group; anim: HubAnimState; vectorHiddenNodes: THREE.Object3D[] } {
  const isMopa = ap.iata === 'GOX';
  const group = new THREE.Group();
  group.name = `hub-airport-${ap.iata.toLowerCase()}`;
  const anim: HubAnimState = { radars: [], beacons: [], approachStrobes: [] };
  const vectorHiddenNodes: THREE.Object3D[] = [];

  const [lon0, lat0] = ap.runway.coords[0];
  const [lon1, lat1] = ap.runway.coords[1];
  const p0 = loc.toLocal(lon0, lat0);
  const p1 = loc.toLocal(lon1, lat1);
  const midX = (p0.x + p1.x) * 0.5;
  const midZ = (p0.z + p1.z) * 0.5;
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const rwyLen = Math.hypot(dx, dz);
  const rwyYaw = Math.atan2(dx, dz);
  const fx = dx / rwyLen;
  const fz = dz / rwyLen;

  // Compute terrain elevation samples along the real runway in world coords
  const sampleCount = 14;
  const rwySamplesWorld: Array<{ x: number; y: number; z: number; lat: number; lon: number }> = [];
  let sumElev = 0;
  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const lat = lat0 + (lat1 - lat0) * t;
    const lon = lon0 + (lon1 - lon0) * t;
    const p = loc.toLocal(lon, lat);
    const e = Math.max(2, elevFn(lat, lon) || ap.elevationM);
    sumElev += e;
    rwySamplesWorld.push({ x: p.x, y: e + 0.9, z: p.z, lat, lon });
  }
  const avgElev = sumElev / (sampleCount + 1);

  // Build terrain-conforming Runway strip (45 m wide + 12 m dark skirt)
  const rwyGeo = makeTerrainRibbonGeo(rwySamplesWorld, 24, 9);
  const rwyMesh = noCull(new THREE.Mesh(rwyGeo, mats.asphalt));
  group.add(rwyMesh);

  // Build parallel Taxiway (offset +115m South for GOX, -115m North for GOI)
  // Remember: local +X = (fz, -fx) = SOUTH for eastbound runway!
  const sideSign = isMopa ? 1 : -1;
  const rx = fz;
  const rz = -fx;
  const twyOffset = sideSign * 112;
  const twySamplesWorld = rwySamplesWorld.map((s) => {
    const tx = s.x + rx * twyOffset;
    const tz = s.z + rz * twyOffset;
    const lat = s.lat + (twyOffset * rz) / 111000;
    const lon = s.lon + (twyOffset * rx) / 107000;
    const te = Math.max(2, elevFn(lat, lon) || avgElev);
    return { x: tx, y: te + 0.85, z: tz };
  });
  const twyGeo = makeTerrainRibbonGeo(twySamplesWorld, 12.5, 9);
  group.add(noCull(new THREE.Mesh(twyGeo, mats.asphalt)));

  // 3 rapid-exit Taxiway Connectors joining runway to parallel taxiway
  for (const frac of [0.18, 0.5, 0.82]) {
    const idxF = Math.round(frac * sampleCount);
    const rs = rwySamplesWorld[idxF];
    const ts = twySamplesWorld[idxF];
    const connSamples = [
      { x: rs.x, y: rs.y - 0.04, z: rs.z },
      { x: (rs.x + ts.x) * 0.5, y: (rs.y + ts.y) * 0.5 - 0.04, z: (rs.z + ts.z) * 0.5 },
      { x: ts.x, y: ts.y - 0.04, z: ts.z },
    ];
    group.add(noCull(new THREE.Mesh(makeTerrainRibbonGeo(connSamples, 11, 8), mats.asphalt)));
  }

  // Painted runway markings & edge lights in runway-following coordinates
  const centerlineMats: THREE.Matrix4[] = [];
  const yellowTwyMats: THREE.Matrix4[] = [];
  const whiteLights: Array<{ x: number; y: number; z: number }> = [];
  const amberLights: Array<{ x: number; y: number; z: number }> = [];
  const greenLights: Array<{ x: number; y: number; z: number }> = [];
  const redLights: Array<{ x: number; y: number; z: number }> = [];

  const qRwy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rwyYaw);
  const vPos = new THREE.Vector3();
  const vScale = new THREE.Vector3(1, 1, 1);

  const sampleRunwayY = (t: number): number => {
    const f = Math.max(0, Math.min(sampleCount, t * sampleCount));
    const i0 = Math.floor(f);
    const i1 = Math.min(sampleCount, i0 + 1);
    const u = f - i0;
    return rwySamplesWorld[i0].y * (1 - u) + rwySamplesWorld[i1].y * u;
  };
  const sampleTwyY = (t: number): number => {
    const f = Math.max(0, Math.min(sampleCount, t * sampleCount));
    const i0 = Math.floor(f);
    const i1 = Math.min(sampleCount, i0 + 1);
    const u = f - i0;
    return twySamplesWorld[i0].y * (1 - u) + twySamplesWorld[i1].y * u;
  };

  // Centerline dashes every 55m
  for (let d = 180; d < rwyLen - 180; d += 58) {
    const t = d / rwyLen;
    const x = p0.x + dx * t;
    const z = p0.z + dz * t;
    const y = sampleRunwayY(t) + 0.16;
    vPos.set(x, y, z);
    vScale.set(1.2, 0.12, 26);
    const m4 = new THREE.Matrix4().compose(vPos, qRwy, vScale);
    centerlineMats.push(m4);
  }
  // Taxiway yellow centerline dashes
  for (let d = 120; d < rwyLen - 120; d += 70) {
    const t = d / rwyLen;
    const x = p0.x + dx * t + rx * twyOffset;
    const z = p0.z + dz * t + rz * twyOffset;
    const y = sampleTwyY(t) + 0.16;
    vPos.set(x, y, z);
    vScale.set(0.9, 0.12, 22);
    yellowTwyMats.push(new THREE.Matrix4().compose(vPos, qRwy, vScale));
  }

  // Piano-key threshold stripes & Touchdown zone bars at BOTH ends
  for (const end of [0, 1]) {
    const sign = end === 0 ? 1 : -1;
    const baseD = end === 0 ? 34 : rwyLen - 34;
    const baseT = baseD / rwyLen;
    const baseY = sampleRunwayY(baseT) + 0.18;
    const bx = p0.x + dx * baseT;
    const bz = p0.z + dz * baseT;
    for (let k = -4; k <= 4; k++) {
      if (k === 0) continue;
      const latOff = k * 4.2;
      vPos.set(bx + rx * latOff, baseY, bz + rz * latOff);
      vScale.set(1.85, 0.12, 34);
      centerlineMats.push(new THREE.Matrix4().compose(vPos, qRwy, vScale));
    }
    // Runway designator numbers ("10"/"28" or "08"/"26")
    const numParts = ap.runway.ref.split('/');
    const numLabel = end === 0 ? (numParts[0] ?? '10') : (numParts[1] ?? '28');
    const nd = end === 0 ? 92 : rwyLen - 92;
    const nt = nd / rwyLen;
    const numPlane = noCull(
      new THREE.Mesh(new THREE.PlaneGeometry(24, 28), makeRunwayNumberMaterial(mats, numLabel)),
    );
    numPlane.rotation.x = -Math.PI / 2;
    const numGrp = new THREE.Group();
    numGrp.position.set(p0.x + dx * nt, sampleRunwayY(nt) + 0.24, p0.z + dz * nt);
    numGrp.rotation.y = rwyYaw + (end === 0 ? Math.PI : 0);
    numGrp.add(numPlane);
    group.add(numGrp);

    // Threshold green lights & runway-end red lights
    for (let k = -5; k <= 5; k++) {
      const latOff = k * 4.1;
      const ed = end === 0 ? 6 : rwyLen - 6;
      const et = ed / rwyLen;
      const ey = sampleRunwayY(et) + 0.85;
      const ex = p0.x + dx * et + rx * latOff;
      const ez = p0.z + dz * et + rz * latOff;
      greenLights.push({ x: ex, y: ey, z: ez });
      redLights.push({
        x: ex - fx * sign * 3.5,
        y: ey + 0.05,
        z: ez - fz * sign * 3.5,
      });
    }

    // Touchdown zone aiming blocks
    const td = end === 0 ? 290 : rwyLen - 290;
    const tt = td / rwyLen;
    const ty = sampleRunwayY(tt) + 0.18;
    for (const sx of [-11, 11]) {
      vPos.set(p0.x + dx * tt + rx * sx, ty, p0.z + dz * tt + rz * sx);
      vScale.set(6.5, 0.12, 42);
      centerlineMats.push(new THREE.Matrix4().compose(vPos, qRwy, vScale));
    }

    // Sequenced ALSF Approach Light Bars off each threshold (running rabbit!)
    const approachDir = end === 0 ? -1 : 1;
    const endElev = sampleRunwayY(end === 0 ? 0 : 1);
    for (let s = 1; s <= 9; s++) {
      const distOut = s * 58;
      const ax = (end === 0 ? p0.x : p1.x) + fx * approachDir * distOut;
      const az = (end === 0 ? p0.z : p1.z) + fz * approachDir * distOut;
      const lat = (end === 0 ? lat0 : lat1) + ((fz * approachDir * distOut) / 111000);
      const lon = (end === 0 ? lon0 : lon1) + ((fx * approachDir * distOut) / 107000);
      const ay = Math.max(endElev - 6, elevFn(lat, lon) || endElev) + 2.2;
      const strobe = noCull(new THREE.Mesh(new THREE.SphereGeometry(1.15, 6, 5), mats.strobeWhite));
      strobe.position.set(ax, ay, az);
      group.add(strobe);
      anim.approachStrobes.push({ mesh: strobe, order: 9 - s });
      // Crossbar flanking lights on bar 4 & bar 7
      if (s === 4 || s === 7) {
        for (const off of [-18, -9, 9, 18]) {
          whiteLights.push({ x: ax + rx * off, y: ay, z: az + rz * off });
        }
      }
    }
  }

  // Runway Edge Lights (white mid, amber caution last 600m)
  for (let d = 30; d < rwyLen - 30; d += 92) {
    const t = d / rwyLen;
    const y = sampleRunwayY(t) + 0.9;
    const isCaution = d < 620 || d > rwyLen - 620;
    for (const side of [-25.5, 25.5]) {
      const pt = {
        x: p0.x + dx * t + rx * side,
        y,
        z: p0.z + dz * t + rz * side,
      };
      if (isCaution) amberLights.push(pt);
      else whiteLights.push(pt);
    }
  }

  if (centerlineMats.length > 0) {
    group.add(makeInstancedBoxes(centerlineMats, 1, 1, 1, mats.markingWhite));
  }
  if (yellowTwyMats.length > 0) {
    group.add(makeInstancedBoxes(yellowTwyMats, 1, 1, 1, mats.markingYellow));
  }
  if (whiteLights.length > 0) group.add(makeInstancedSpheres(whiteLights, 0.85, mats.rwyWhite));
  if (amberLights.length > 0) group.add(makeInstancedSpheres(amberLights, 0.9, mats.rwyAmber));
  if (greenLights.length > 0) group.add(makeInstancedSpheres(greenLights, 0.95, mats.rwyGreen));
  if (redLights.length > 0) group.add(makeInstancedSpheres(redLights, 0.95, mats.rwyRed));

  /* ---------- Terminal Complex, Apron & ATC Tower ---------- */
  const alongOffset = isMopa ? 40 : 180;
  const termOffset = sideSign * 265;
  const termWorldX = midX + fx * alongOffset + rx * termOffset;
  const termWorldZ = midZ + fz * alongOffset + rz * termOffset;
  const termLat = (lat0 + lat1) * 0.5 + ((fz * alongOffset + rz * termOffset) / 111000);
  const termLon = (lon0 + lon1) * 0.5 + ((fx * alongOffset + rx * termOffset) / 107000);
  const termBaseY = Math.max(2, elevFn(termLat, termLon) || avgElev);

  const complex = new THREE.Group();
  complex.position.set(termWorldX, termBaseY, termWorldZ);
  // Orient terminal so local +X faces AWAY from runway (landside) for GOX,
  // or better: align local Z along runway, and mirror airside facing runway!
  complex.rotation.y = rwyYaw;
  group.add(complex);

  // Airside is toward runway (`-sideSign` along local X)
  const airDir = -sideSign;

  // Concrete Apron Pad (anchored -12m down so plateau slopes never expose gaps!)
  const apronW = 190;
  const apronL = isMopa ? 520 : 440;
  const apronMesh = boxMesh(apronW, 12.8, apronL, mats.apron, 12);
  apronMesh.position.set(airDir * 95, -5.6, 0);
  complex.add(apronMesh);

  // Yellow aircraft stand lead-in lines painted onto apron
  for (let i = -3; i <= 3; i++) {
    const zStand = i * 56;
    const leadLine = boxMesh(115, 0.14, 1.0, mats.markingYellow);
    leadLine.position.set(airDir * 92, 0.9, zStand);
    const stopBar = boxMesh(1.2, 0.14, 18, mats.markingYellow);
    stopBar.position.set(airDir * 68, 0.9, zStand);
    complex.add(leadLine, stopBar);
  }

  // Apron High-Mast Floodlight Poles
  for (const zM of [-195, -65, 65, 195]) {
    const mast = makeTallLampPost(mats, 19, true);
    mast.position.set(airDir * 24, 0.8, zM);
    mast.rotation.y = airDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    complex.add(mast);
  }

  // Terminal Concourse Building (distinct hero silhouette for GOX vs GOI!)
  const termLen = isMopa ? 250 : 210;
  const termDepth = isMopa ? 66 : 54;
  const concourseGrp = new THREE.Group();
  const basePlinth = boxMesh(termDepth + 14, 12, termLen + 14, mats.concreteDark, 6);
  basePlinth.position.y = -5.0;
  concourseGrp.add(basePlinth);

  if (isMopa) {
    // Mopa (GOX): Dramatic curved wave champagne/timber canopy + luminous blue glass concourse
    const body = boxMesh(termDepth - 8, 17, termLen - 16, mats.glassTerminalGlow);
    body.position.set(0, 9.3, 0);
    concourseGrp.add(body);

    const floorSlab = boxMesh(termDepth - 4, 1.2, termLen - 12, mats.plasterWhite);
    floorSlab.position.set(0, 8.6, 0);
    concourseGrp.add(floorSlab);

    // Sweeping triple-wave cantilevered roof shell
    const canopyGeo = makeWaveCanopyGeo(termDepth + 32, termLen + 26, 7.2, 1.8, 22);
    const canopy = noCull(new THREE.Mesh(canopyGeo, mats.roofChampagne));
    canopy.position.set(0, 17.5, 0);
    concourseGrp.add(canopy);

    // Warm Goan timber soffit underside accent
    const soffit = boxMesh(termDepth + 18, 0.5, termLen + 16, mats.timber, 4);
    soffit.position.set(0, 17.1, 0);
    concourseGrp.add(soffit);

    // Sculpted V-columns supporting cantilevered roof
    for (let zc = -110; zc <= 110; zc += 27.5) {
      for (const sx of [-1, 1]) {
        const col = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.95, 17.5, 8), mats.plasterWhite));
        col.position.set(sx * (termDepth * 0.5 + 3), 9.2, zc);
        concourseGrp.add(col);
      }
    }

    // Landside porte-cochère curb & signage facade
    const dropCanopy = boxMesh(18, 1.2, 130, mats.roofChampagne);
    dropCanopy.position.set(-airDir * (termDepth * 0.5 + 14), 7.2, 0);
    concourseGrp.add(dropCanopy);

    const signMat = makeSignMaterial(
      mats,
      'sign-gox',
      'MANOHAR INTL • GOX',
      'MOPA AIRPORT • GOA',
      '#0f172a',
      '#fef08a',
      '#f59e0b',
      true,
    );
    const signBoard = boxMesh(0.8, 6.2, 52, signMat);
    signBoard.position.set(-airDir * (termDepth * 0.5 + 15.2), 11.2, 0);
    const airSign = boxMesh(0.8, 6.2, 52, signMat);
    airSign.position.set(airDir * (termDepth * 0.5 + 4), 21.8, 0);
    concourseGrp.add(signBoard, airSign);
  } else {
    // Dabolim (GOI): Coastal silver-blue steel truss terminal with vaulted skylights & sun louvers
    const body = boxMesh(termDepth - 4, 15.5, termLen - 10, mats.glassTerminalGlow);
    body.position.set(0, 8.5, 0);
    concourseGrp.add(body);

    // Sweeping barrel-arch silver-blue roof
    const archGeo = makeCurvedCanopyGeo(termDepth + 24, 6.5, 1.5, termLen + 14, 16);
    const archRoof = noCull(new THREE.Mesh(archGeo, mats.roofBlueSteel));
    archRoof.position.set(0, 16.5, 0);
    concourseGrp.add(archRoof);

    // Translucent curved skylight strips along ridge
    const skyStrip = boxMesh(12, 1.1, termLen - 8, mats.skylight);
    skyStrip.position.set(0, 22.8, 0);
    concourseGrp.add(skyStrip);

    // Vertical coastal sun-breaker louvers on facade
    for (let zc = -96; zc <= 96; zc += 12) {
      const louver = boxMesh(2.0, 15.2, 0.55, mats.steel);
      louver.position.set(airDir * (termDepth * 0.5 + 0.5), 8.6, zc);
      concourseGrp.add(louver);
    }

    // Nearby Maintenance Hangar Vault west of terminal
    const hangar = boxMesh(46, 15, 62, mats.roofSilver, 6);
    hangar.position.set(airDir * 4, 8.2, -172);
    const hangarRoof = noCull(new THREE.Mesh(makeCurvedCanopyGeo(48, 5.2, 0.9, 64, 12), mats.steel));
    hangarRoof.position.set(airDir * 4, 15.5, -172);
    concourseGrp.add(hangar, hangarRoof);

    const signMat = makeSignMaterial(
      mats,
      'sign-goi',
      'DABOLIM AIRPORT • GOI',
      'GOA INTERNATIONAL',
      '#0c4a6e',
      '#ffffff',
      '#38bdf8',
      true,
    );
    const signBoard = boxMesh(0.8, 5.8, 48, signMat);
    signBoard.position.set(-airDir * (termDepth * 0.5 + 2.2), 16.8, 0);
    const airSign = boxMesh(0.8, 5.8, 48, signMat);
    airSign.position.set(airDir * (termDepth * 0.5 + 2.2), 17.5, 0);
    concourseGrp.add(signBoard, airSign);
  }
  complex.add(concourseGrp);

  // 4 Glass Jet Bridges (aerobridges) extending onto the apron stands
  for (const bz of [-84, -28, 28, 84]) {
    const jb = makeJetBridge(mats, 34);
    jb.position.set(airDir * (termDepth * 0.5 - 2), 0.8, bz);
    jb.rotation.y = airDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    complex.add(jb);
  }

  // Iconic ATC Control Tower alongside terminal
  const { tower, radar, beacon } = makeAtcTower(mats, isMopa ? 54 : 42, isMopa);
  tower.position.set(airDir * -10, 0.8, isMopa ? 168 : 148);
  complex.add(tower);
  anim.radars.push(radar);
  anim.beacons.push(beacon);

  return { group, anim, vectorHiddenNodes };
}

/* -------------------------------------------------------------------------- */
/*  2. Railway Station Builder (All 23 Stations in goa-transit.json)          */
/* -------------------------------------------------------------------------- */

function buildRailwayStation(
  st: RawStation,
  tier: 'hero' | 'major' | 'compact',
  yaw: number,
  mats: HubMaterials,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  elevFn: (lat: number, lon: number) => number,
): { group: THREE.Group; anim: HubAnimState; vectorHiddenNodes: THREE.Object3D[] } {
  const group = new THREE.Group();
  group.name = `hub-rail-${st.code.toLowerCase()}`;
  const anim: HubAnimState = { radars: [], beacons: [], approachStrobes: [] };
  const vectorHiddenNodes: THREE.Object3D[] = [];

  const pos = loc.toLocal(st.lon, st.lat);
  const groundY = Math.max(0.8, elevFn(st.lat, st.lon) - 0.6);
  group.position.set(pos.x, groundY, pos.z);
  group.rotation.y = yaw;

  const isMadgaon = st.code === 'MAO';
  const platLen = isMadgaon ? 248 : tier === 'major' ? 160 : 88;
  const platCount = isMadgaon ? 3 : tier === 'major' ? 2 : 1;
  const platWidth = isMadgaon ? 7.6 : tier === 'major' ? 6.4 : 5.4;
  const trackGap = 6.2;

  // Ballast bed base anchored -3.5m deep
  const totalWidth = platCount * platWidth + (platCount > 1 ? (platCount - 1) * trackGap : 7.5);
  const ballastSlab = boxMesh(totalWidth + 6, 4.2, platLen + 26, mats.ballast, 4);
  ballastSlab.position.y = -1.65;
  group.add(ballastSlab);

  // Yellow/black Indian Railways station nameboard material
  const boardMat = makeSignMaterial(
    mats,
    `rail-board-${st.code}`,
    isMadgaon ? 'MADGAON JN' : st.name,
    `${st.operator} • ${st.code}`,
    '#f4c430',
    '#111827',
    '#111827',
    true,
  );

  const platOffsets: number[] = [];
  if (platCount === 1) {
    platOffsets.push(-4.5);
  } else if (platCount === 2) {
    platOffsets.push(-(platWidth * 0.5 + trackGap * 0.5), platWidth * 0.5 + trackGap * 0.5);
  } else {
    platOffsets.push(-(platWidth + trackGap), 0, platWidth + trackGap);
  }

  for (let pIdx = 0; pIdx < platOffsets.length; pIdx++) {
    const px = platOffsets[pIdx];
    // Concrete raised platform with yellow safety tactile edge
    const plat = boxMesh(platWidth, 3.6, platLen, mats.concrete, 4);
    plat.position.set(px, -0.35, 0);
    const edgeA = boxMesh(0.32, 0.14, platLen, mats.railYellow);
    edgeA.position.set(px + platWidth * 0.5 - 0.25, 1.5, 0);
    const edgeB = boxMesh(0.32, 0.14, platLen, mats.railYellow);
    edgeB.position.set(px - platWidth * 0.5 + 0.25, 1.5, 0);
    group.add(plat, edgeA, edgeB);

    // Curved Steel Platform Canopy Shed
    const canopyLen = isMadgaon ? platLen * 0.72 : tier === 'major' ? platLen * 0.56 : 26;
    const canopyGeo = makeCurvedCanopyGeo(platWidth + 1.2, tier === 'compact' ? 1.15 : 1.45, 0.26, canopyLen, 10);
    const canopy = noCull(
      new THREE.Mesh(canopyGeo, isMadgaon ? mats.roofBlueSteel : mats.roofSilver),
    );
    canopy.position.set(px, 5.2, 0);
    group.add(canopy);

    // Support pillars along canopy center
    const pStep = tier === 'compact' ? 8 : 14;
    for (let pz = -canopyLen * 0.44; pz <= canopyLen * 0.44; pz += pStep) {
      const col = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 4.1, 6), mats.steelDark));
      col.position.set(px, 3.45, pz);
      group.add(col);
    }

    // Translucent skylight ridge strip & warm night strip light underneath
    if (tier !== 'compact') {
      const ridge = boxMesh(1.4, 0.2, canopyLen * 0.9, mats.skylight);
      ridge.position.set(px, 6.62, 0);
      group.add(ridge);
    }
    const stripLight = boxMesh(0.55, 0.14, canopyLen * 0.85, mats.lampWarm);
    stripLight.position.set(px, 4.95, 0);
    group.add(stripLight);

    // Iconic Yellow Indian Railways Nameboards at both ends of platform
    for (const endZ of [-platLen * 0.42, platLen * 0.42]) {
      const bGrp = new THREE.Group();
      bGrp.position.set(px, 1.45, endZ);
      const postL = boxMesh(0.22, 2.5, 0.22, mats.concreteDark);
      postL.position.set(-2.0, 1.25, 0);
      const postR = boxMesh(0.22, 2.5, 0.22, mats.concreteDark);
      postR.position.set(2.0, 1.25, 0);
      const board = boxMesh(4.6, 1.35, 0.26, boardMat);
      board.position.set(0, 2.0, 0);
      bGrp.add(postL, postR, board);
      group.add(bGrp);
    }

    // Warm Platform Lamps outside canopy ends
    const lampPositions = tier === 'compact' ? [-28, 28] : [-platLen * 0.46, -platLen * 0.34, platLen * 0.34, platLen * 0.46];
    for (const lz of lampPositions) {
      const lp = makeTallLampPost(mats, 5.2, true);
      lp.position.set(px, 1.45, lz);
      group.add(lp);
    }

    // Benches (compact instanced-style bars)
    for (let bz = -canopyLen * 0.32; bz <= canopyLen * 0.32; bz += 18) {
      const bench = boxMesh(0.65, 0.52, 2.4, mats.timber);
      bench.position.set(px, 1.72, bz);
      group.add(bench);
    }
  }

  // Steel rails between platforms (visual anchor)
  const railXs =
    platCount === 1
      ? [1.5, 3.1]
      : platCount === 2
        ? [-0.85, 0.85]
        : [-(platWidth + trackGap) * 0.5 - 0.85, -(platWidth + trackGap) * 0.5 + 0.85, (platWidth + trackGap) * 0.5 - 0.85, (platWidth + trackGap) * 0.5 + 0.85];
  for (const rx of railXs) {
    const rail = boxMesh(0.18, 0.24, platLen + 24, mats.railSteel);
    rail.position.set(rx, 0.55, 0);
    group.add(rail);
  }

  // Overhead Electrification (OHE) steel portal frames on major/hero stations
  if (tier !== 'compact') {
    const spanX = totalWidth + 2;
    for (let mz = -platLen * 0.4; mz <= platLen * 0.4; mz += 44) {
      const postL = boxMesh(0.32, 8.6, 0.32, mats.steel);
      postL.position.set(-spanX * 0.5, 4.3, mz);
      const postR = boxMesh(0.32, 8.6, 0.32, mats.steel);
      postR.position.set(spanX * 0.5, 4.3, mz);
      const cross = boxMesh(spanX + 0.6, 0.38, 0.38, mats.steel);
      cross.position.set(0, 8.4, mz);
      group.add(postL, postR, cross);
    }
  }

  // Foot-Overbridge (FOB) skybridge spanning all platforms for hero/major stations
  if (platCount >= 2) {
    const bridgeSpan = totalWidth + 4;
    const bridgeZ = isMadgaon ? 16 : 0;
    const deck = boxMesh(bridgeSpan, 0.65, 3.8, mats.concreteDark);
    deck.position.set(0, 7.6, bridgeZ);
    const roof = boxMesh(bridgeSpan + 0.8, 0.32, 4.5, mats.roofSilver);
    roof.position.set(0, 10.6, bridgeZ);
    const sideA = boxMesh(bridgeSpan, 1.5, 0.16, mats.steel);
    sideA.position.set(0, 8.6, bridgeZ + 1.85);
    const sideB = boxMesh(bridgeSpan, 1.5, 0.16, mats.steel);
    sideB.position.set(0, 8.6, bridgeZ - 1.85);
    group.add(deck, roof, sideA, sideB);
    // Stair towers descending to each platform
    for (const px of platOffsets) {
      const stair = boxMesh(2.6, 6.4, 8.4, mats.steelDark);
      stair.position.set(px, 4.5, bridgeZ + 5.6);
      group.add(stair);
    }
  }

  // Konkan/Portuguese Station Building Headhouse (mark secondary box hideable in Vector mode)
  const sideOffset = platOffsets[0] - platWidth * 0.5 - (isMadgaon ? 11 : tier === 'major' ? 7 : 4.2);
  const houseGrp = new THREE.Group();
  if (isMadgaon) {
    // Grand Madgaon Junction Konkan-Baroque yellow/cream facade
    const main = boxMesh(16, 12, 86, mats.plasterCream, 4);
    main.position.set(sideOffset, 6.2, 0);
    const plinth = boxMesh(18, 4.5, 88, mats.plasterOchre, 4);
    plinth.position.set(sideOffset, -0.8, 0);
    const roof = boxMesh(18.5, 1.6, 89, mats.terracotta, 4);
    roof.position.set(sideOffset, 12.8, 0);
    const centralTower = boxMesh(14, 7.5, 22, mats.plasterOchre, 4);
    centralTower.position.set(sideOffset, 16.0, 0);
    const pediment = boxMesh(15, 2.8, 24, mats.terracotta, 4);
    pediment.position.set(sideOffset, 20.6, 0);
    const glowWin = boxMesh(0.6, 4.2, 68, mats.glassTerminalGlow);
    glowWin.position.set(sideOffset - 8.1, 6.2, 0);
    const porchCanopy = boxMesh(9.5, 0.85, 38, mats.roofBlueSteel);
    porchCanopy.position.set(sideOffset - 12.2, 5.2, 0);
    const fasciaSign = boxMesh(0.45, 2.4, 20, boardMat);
    fasciaSign.position.set(sideOffset - 16.8, 6.8, 0);
    const clockFace = noCull(new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.5, 14), mats.lampWarm));
    clockFace.rotation.z = Math.PI / 2;
    clockFace.position.set(sideOffset - 7.3, 17.5, 0);
    houseGrp.add(main, plinth, roof, centralTower, pediment, glowWin, porchCanopy, fasciaSign, clockFace);
  } else if (tier === 'major') {
    const main = boxMesh(10.5, 7.6, 40, mats.plasterCream, 4);
    main.position.set(sideOffset, 4.4, 0);
    const band = boxMesh(10.9, 1.4, 40.4, mats.plasterOchre, 3);
    band.position.set(sideOffset, 7.8, 0);
    const roof = boxMesh(12.2, 1.2, 42, mats.terracotta, 3);
    roof.position.set(sideOffset, 8.9, 0);
    const win = boxMesh(0.4, 2.8, 30, mats.glassTerminalGlow);
    win.position.set(sideOffset - 5.3, 4.6, 0);
    const sign = boxMesh(0.35, 1.8, 12, boardMat);
    sign.position.set(sideOffset - 5.6, 7.6, 0);
    houseGrp.add(main, band, roof, win, sign);
  } else {
    // Compact ticket kiosk
    const kiosk = boxMesh(4.8, 3.8, 10.5, mats.plasterCream, 3);
    kiosk.position.set(sideOffset, 2.6, 0);
    const roof = boxMesh(5.8, 0.65, 11.8, mats.terracotta, 3);
    roof.position.set(sideOffset, 4.7, 0);
    const win = boxMesh(0.35, 1.5, 4.5, mats.glassTerminalGlow);
    win.position.set(sideOffset - 2.45, 2.9, 0);
    houseGrp.add(kiosk, roof, win);
  }
  houseGrp.userData.hideInVector = true;
  vectorHiddenNodes.push(houseGrp);
  group.add(houseGrp);

  return { group, anim, vectorHiddenNodes };
}

/* -------------------------------------------------------------------------- */
/*  3. KTC Bus Terminal Builder                                               */
/* -------------------------------------------------------------------------- */

function buildKtcTerminal(
  bs: RawBusStop,
  isHero: boolean,
  mats: HubMaterials,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  elevFn: (lat: number, lon: number) => number,
): { group: THREE.Group; anim: HubAnimState; vectorHiddenNodes: THREE.Object3D[] } {
  const group = new THREE.Group();
  group.name = `hub-bus-${bs.id}`;
  const anim: HubAnimState = { radars: [], beacons: [], approachStrobes: [] };
  const vectorHiddenNodes: THREE.Object3D[] = [];

  const pos = loc.toLocal(bs.lon, bs.lat);
  const groundY = Math.max(0.6, elevFn(bs.lat, bs.lon) - 0.5);
  group.position.set(pos.x, groundY, pos.z);

  const shortTitle = bs.name.replace(/Bus Stand|KTC|Stand/gi, '').trim() || bs.name;
  const signMat = makeSignMaterial(
    mats,
    `ktc-${bs.id}`,
    `KTC • ${shortTitle}`,
    isHero ? 'KADAMBA TRANSPORT CORP' : 'GOA KTC STAND',
    '#0f766e',
    '#fef08a',
    '#eab308',
    true,
  );

  if (isHero) {
    // Concrete Apron Bus Yard anchored -3m into ground
    const apron = boxMesh(58, 3.6, 86, mats.apron, 6);
    apron.position.y = -1.2;
    group.add(apron);

    // Sweeping Curved Sawtooth Bus Bay Shelter Canopy
    const bayCanopyGeo = makeCurvedCanopyGeo(18, 2.2, 0.45, 62, 12);
    const bayCanopy = noCull(new THREE.Mesh(bayCanopyGeo, mats.roofSilver));
    bayCanopy.position.set(10, 5.4, 0);
    const tealFascia = boxMesh(0.45, 1.05, 62, mats.ktcTeal);
    tealFascia.position.set(18.8, 5.4, 0);
    const yellowStripe = boxMesh(0.48, 0.36, 62, mats.ktcYellow);
    yellowStripe.position.set(18.8, 4.75, 0);
    group.add(bayCanopy, tealFascia, yellowStripe);

    // Bay columns + warm bay ceiling strip lights
    for (let pz = -26; pz <= 26; pz += 13) {
      const col = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 5.2, 8), mats.concrete));
      col.position.set(10, 2.9, pz);
      group.add(col);
    }
    const ceilingGlow = boxMesh(1.4, 0.16, 56, mats.lampWarm);
    ceilingGlow.position.set(10, 5.05, 0);
    group.add(ceilingGlow);

    // Curved 2-story Terminal Concourse Building (hidden in Vector mode to avoid box overlap)
    const concourse = new THREE.Group();
    const block = boxMesh(16, 8.6, 52, mats.plasterCream, 4);
    block.position.set(-14, 4.9, 0);
    const band = boxMesh(16.6, 1.5, 52.6, mats.ktcTeal);
    band.position.set(-14, 9.0, 0);
    const trim = boxMesh(16.8, 0.48, 52.8, mats.ktcYellow);
    trim.position.set(-14, 8.05, 0);
    const glass = boxMesh(0.5, 4.8, 42, mats.glassTerminalGlow);
    glass.position.set(-5.9, 4.8, 0);
    const signBoard = boxMesh(0.45, 2.6, 22, signMat);
    signBoard.position.set(-5.6, 9.2, 0);
    concourse.add(block, band, trim, glass, signBoard);
    concourse.userData.hideInVector = true;
    vectorHiddenNodes.push(concourse);
    group.add(concourse);

    // High-visibility standalone KTC Pylon Totem
    const pylon = boxMesh(1.8, 9.8, 0.75, mats.ktcTeal);
    pylon.position.set(22, 5.2, 34);
    const pylonSign = boxMesh(4.6, 2.1, 0.9, signMat);
    pylonSign.position.set(22, 9.4, 34);
    group.add(pylon, pylonSign);

    // 3 parked stylized KTC teal/cream buses angled into bays
    for (const [bx, bz, rot] of [
      [19.5, -18, 0.55],
      [19.5, 0, 0.55],
      [19.5, 18, 0.55],
    ]) {
      const bus = makeMiniKtcBus(mats);
      bus.position.set(bx, 0.6, bz);
      bus.rotation.y = rot;
      group.add(bus);
    }

    // Warm bay floodlight poles
    for (const [lx, lz] of [
      [25, -36],
      [25, 36],
      [-2, -36],
      [-2, 36],
    ]) {
      const lp = makeTallLampPost(mats, 8.4, true);
      lp.position.set(lx, 0.6, lz);
      group.add(lp);
    }
  } else {
    // Compact Regional KTC Stand
    const pad = boxMesh(22, 3.0, 32, mats.apron, 5);
    pad.position.y = -0.9;
    const canopyGeo = makeCurvedCanopyGeo(8.5, 1.1, 0.25, 22, 8);
    const canopy = noCull(new THREE.Mesh(canopyGeo, mats.roofSilver));
    canopy.position.set(-2, 4.1, 0);
    const fascia = boxMesh(0.32, 0.68, 22, mats.ktcTeal);
    fascia.position.set(2.2, 4.1, 0);
    const yellowTrim = boxMesh(0.36, 0.22, 22, mats.ktcYellow);
    yellowTrim.position.set(2.2, 3.65, 0);
    const sign = boxMesh(0.35, 1.5, 8.5, signMat);
    sign.position.set(2.4, 4.7, 0);
    for (const pz of [-8, 8]) {
      const col = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.8, 6), mats.steelDark));
      col.position.set(-2, 2.3, pz);
      group.add(col);
    }
    const bus = makeMiniKtcBus(mats);
    bus.position.set(5.5, 0.6, 0);
    const lp = makeTallLampPost(mats, 6.4, true);
    lp.position.set(7.5, 0.6, 12);
    group.add(pad, canopy, fascia, yellowTrim, sign, bus, lp);
  }

  return { group, anim, vectorHiddenNodes };
}

/* -------------------------------------------------------------------------- */
/*  4. Ferry Wharf & Jetty Builder (All 37 + 3 Panaji Heritage Jetties)       */
/* -------------------------------------------------------------------------- */

function buildFerryWharf(
  name: string,
  id: string,
  lat: number,
  lon: number,
  yaw: number,
  tier: 'hero' | 'compact',
  variant: 'roro' | 'cruise' | 'fisheries' | 'ports',
  mats: HubMaterials,
  loc: ReturnType<typeof makeMercatorLocalizer>,
): { group: THREE.Group; anim: HubAnimState; vectorHiddenNodes: THREE.Object3D[] } {
  const group = new THREE.Group();
  group.name = `hub-ferry-${id}`;
  const anim: HubAnimState = { radars: [], beacons: [], approachStrobes: [] };
  const vectorHiddenNodes: THREE.Object3D[] = [];

  const pos = loc.toLocal(lon, lat);
  // River wharves are always water-referenced (y = 0 = river level)
  group.position.set(pos.x, 0, pos.z);
  group.rotation.y = yaw;

  const isHero = tier === 'hero';
  const signMat = makeSignMaterial(
    mats,
    `ferry-${id}`,
    name.replace(/Ferry Terminal|Terminal|Old Ferry Point/gi, '').trim() || name,
    variant === 'cruise'
      ? 'MANDOVI CRUISE JETTY'
      : variant === 'ports'
        ? 'CAPTAIN OF PORTS • GOA'
        : variant === 'fisheries'
          ? 'FISHERIES WHARF'
          : 'RIVER NAVIGATION • RND',
    '#0e7490',
    '#ffffff',
    '#fde047',
    true,
  );

  if (variant === 'cruise') {
    // Santa Monica Boat Jetty: Sweeping white-and-teal cruise pavilion + twin pontoon fingers
    const quay = boxMesh(34, 6.2, 16, mats.concrete, 4);
    quay.position.set(0, -1.3, -8);
    const pavingTop = boxMesh(34.4, 0.3, 16.4, mats.paving, 3);
    pavingTop.position.set(0, 1.9, -8);
    const archRoof = noCull(new THREE.Mesh(makeCurvedCanopyGeo(28, 3.2, 0.4, 14, 14), mats.plasterWhite));
    archRoof.position.set(0, 6.2, -7);
    const tealEdge = boxMesh(28.4, 0.55, 0.45, mats.marineTeal);
    tealEdge.position.set(0, 6.1, 0.1);
    const sign = boxMesh(11, 1.8, 0.32, signMat);
    sign.position.set(0, 6.8, 0.4);
    const booth = boxMesh(10, 3.6, 5.2, mats.glassTerminalGlow);
    booth.position.set(0, 3.7, -8);
    group.add(quay, pavingTop, archRoof, tealEdge, sign, booth);

    // Twin cruise boarding pontoon piers extending +Z into Mandovi
    for (const sx of [-9, 9]) {
      const pier = boxMesh(4.2, 1.3, 28, mats.timber, 2.5);
      pier.position.set(sx, 0.65, 14);
      const pile = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 7, 8), mats.concreteDark));
      pile.position.set(sx, -0.5, 27);
      const beacon = noCull(new THREE.Mesh(new THREE.SphereGeometry(0.38, 8, 6), sx < 0 ? mats.rwyRed : mats.rwyGreen));
      beacon.position.set(sx, 3.3, 27);
      group.add(pier, pile, beacon);
      anim.beacons.push(beacon);
    }
    const lp = makeTallLampPost(mats, 6.2, true);
    lp.position.set(-14, 2.0, -2);
    const lp2 = makeTallLampPost(mats, 6.2, true);
    lp2.position.set(14, 2.0, -2);
    group.add(lp, lp2);
  } else if (variant === 'ports') {
    // Captain of Ports Terminal: heritage white-and-ochre colonnade + casino boarding pier
    const quay = boxMesh(28, 6.2, 16, mats.concrete, 4);
    quay.position.set(0, -1.3, -8);
    const terminal = new THREE.Group();
    const body = boxMesh(22, 6.8, 10, mats.plasterCream, 3);
    body.position.set(0, 5.2, -9);
    const roof = boxMesh(23.6, 1.1, 11.6, mats.terracotta, 3);
    roof.position.set(0, 9.1, -9);
    const win = boxMesh(18, 3.0, 0.4, mats.glassTerminalGlow);
    win.position.set(0, 5.2, -3.9);
    const sign = boxMesh(10, 1.7, 0.32, signMat);
    sign.position.set(0, 7.8, -3.7);
    terminal.add(body, roof, win, sign);
    terminal.userData.hideInVector = true;
    vectorHiddenNodes.push(terminal);

    const pier = boxMesh(6.0, 1.8, 30, mats.concrete, 3);
    pier.position.set(0, 0.4, 15);
    const canopy = noCull(new THREE.Mesh(makeCurvedCanopyGeo(6.4, 1.1, 0.25, 20, 8), mats.roofSilver));
    canopy.position.set(0, 4.2, 10);
    const endBeacon = noCull(new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), mats.rwyGreen));
    endBeacon.position.set(0, 4.2, 29);
    group.add(quay, terminal, pier, canopy, endBeacon);
    anim.beacons.push(endBeacon);
  } else if (variant === 'fisheries') {
    // Compact fisheries launch wharf (tightly sized to sit cleanly west of Captain of Ports!)
    const quay = boxMesh(16, 5.6, 10, mats.concrete, 3);
    quay.position.set(0, -1.4, -5);
    const pier = boxMesh(5.2, 1.4, 18, mats.timber, 2.5);
    pier.position.set(0, 0.45, 9);
    const shed = boxMesh(11, 3.6, 5.5, mats.plasterWhite, 2.5);
    shed.position.set(0, 3.2, -6);
    const roof = boxMesh(12.2, 0.6, 6.6, mats.roofBlueSteel, 2.5);
    roof.position.set(0, 5.2, -6);
    const lp = makeTallLampPost(mats, 5.4, true);
    lp.position.set(5.5, 1.4, -2);
    group.add(quay, pier, shed, roof, lp);
  } else {
    // Standard or Hero Ro-Ro Vehicle Ferry Wharf
    const w = isHero ? 16 : 9.5;
    const abutLen = isHero ? 14 : 9.5;
    const rampLen = isHero ? 18 : 13;

    // Deep concrete abutment anchored to riverbed (-4.5m -> +1.8m)
    const abut = boxMesh(w, 6.3, abutLen, mats.concrete, 3.5);
    abut.position.set(0, -1.35, -abutLen * 0.5);
    group.add(abut);

    // Sloping concrete Ro-Ro slipway ramp dipping right down into waterline y = -0.35m!
    const rampGeo = new THREE.BoxGeometry(w * 0.78, 1.15, rampLen);
    applyBoxUVs(rampGeo, 3);
    const ramp = noCull(new THREE.Mesh(rampGeo, mats.concreteDark));
    const slopeAngle = Math.atan2(2.05, rampLen);
    ramp.rotation.x = slopeAngle;
    ramp.position.set(0, 0.45, rampLen * 0.48);
    group.add(ramp);

    // Yellow/black safety ramp edge kerbs
    for (const sx of [-1, 1]) {
      const kerb = boxMesh(0.45, 0.45, rampLen, mats.ktcYellow);
      kerb.rotation.x = slopeAngle;
      kerb.position.set(sx * (w * 0.39 - 0.15), 1.05, rampLen * 0.48);
      group.add(kerb);
    }

    // Mooring bollards + dark rubber fender blocks along slipway wings
    for (const sx of [-1, 1]) {
      for (const bz of [1.2, rampLen * 0.48]) {
        const bx = sx * (w * 0.42);
        const bollard = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.95, 8), mats.hazardBlack));
        bollard.position.set(bx, 2.0 - (bz / rampLen) * 1.1, bz);
        const fender = boxMesh(0.45, 1.2, 1.8, mats.rubberFender);
        fender.position.set(bx, 0.3, bz);
        group.add(bollard, fender);
      }
    }

    // Arched Ticket Canopy & Waiting Booth
    const canW = isHero ? 14 : 7.6;
    const canL = isHero ? 8.5 : 5.4;
    const archGeo = makeCurvedCanopyGeo(canW, isHero ? 2.1 : 1.15, 0.28, canL, 10);
    const canopy = noCull(new THREE.Mesh(archGeo, mats.plasterWhite));
    canopy.position.set(0, isHero ? 5.6 : 4.4, -abutLen * 0.55);
    const tealBand = boxMesh(canW + 0.3, 0.48, 0.32, mats.marineTeal);
    tealBand.position.set(0, isHero ? 5.55 : 4.35, -abutLen * 0.55 + canL * 0.5);
    const booth = boxMesh(isHero ? 5.8 : 3.2, isHero ? 3.2 : 2.6, isHero ? 3.8 : 2.6, mats.glassTerminalGlow);
    booth.position.set(isHero ? -3.0 : 0, 1.8 + (isHero ? 1.6 : 1.3), -abutLen * 0.62);
    const sign = boxMesh(isHero ? 8.2 : 5.2, 1.45, 0.28, signMat);
    sign.position.set(0, isHero ? 6.4 : 5.0, -abutLen * 0.55 + canL * 0.52);
    group.add(canopy, tealBand, booth, sign);

    if (isHero) {
      // Hero extra: red/orange life-ring post, dual warm quay lamps & marine marker beacon
      const ring = noCull(new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.14, 6, 12), mats.lifeRing));
      ring.position.set(w * 0.44, 3.0, -0.5);
      const beacon = noCull(new THREE.Mesh(new THREE.SphereGeometry(0.36, 8, 6), mats.rwyGreen));
      beacon.position.set(-w * 0.44, 3.6, rampLen * 0.78);
      const bPost = noCull(new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 4.2, 6), mats.steelDark));
      bPost.position.set(-w * 0.44, 1.5, rampLen * 0.78);
      const lp1 = makeTallLampPost(mats, 5.8, true);
      lp1.position.set(w * 0.42, 1.8, -1.5);
      const lp2 = makeTallLampPost(mats, 5.8, true);
      lp2.position.set(-w * 0.42, 1.8, -abutLen + 2);
      group.add(ring, beacon, bPost, lp1, lp2);
      anim.beacons.push(beacon);
    } else {
      const lp = makeTallLampPost(mats, 5.2, true);
      lp.position.set(w * 0.36, 1.8, -1.2);
      group.add(lp);
    }
  }

  return { group, anim, vectorHiddenNodes };
}

/* -------------------------------------------------------------------------- */
/*  Tangent / Bearing Helpers                                                 */
/* -------------------------------------------------------------------------- */

function nearestRailTangentYaw(
  lon: number,
  lat: number,
  lineIds: string[],
  railLines: RawRailLine[],
  loc: ReturnType<typeof makeMercatorLocalizer>,
): number {
  const sp = loc.toLocal(lon, lat);
  let bestDistSq = Infinity;
  let bestYaw = 0;

  for (const line of railLines) {
    if (lineIds.length > 0 && !lineIds.includes(line.id)) continue;
    const coords = line.coords;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = loc.toLocal(coords[i][0], coords[i][1]);
      const b = loc.toLocal(coords[i + 1][0], coords[i + 1][1]);
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const lenSq = vx * vx + vz * vz;
      if (lenSq < 1e-4) continue;
      const t = Math.max(0, Math.min(1, ((sp.x - a.x) * vx + (sp.z - a.z) * vz) / lenSq));
      const px = a.x + vx * t;
      const pz = a.z + vz * t;
      const dSq = (sp.x - px) * (sp.x - px) + (sp.z - pz) * (sp.z - pz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestYaw = Math.atan2(vx, vz);
      }
    }
  }
  return bestYaw;
}

function ferryRiverYaw(
  ft: RawFerryTerminal,
  routes: RawFerryRoute[],
  terminalsById: Map<string, RawFerryTerminal>,
  loc: ReturnType<typeof makeMercatorLocalizer>,
): number {
  const origin = loc.toLocal(ft.lon, ft.lat);
  for (const r of routes) {
    if (r.fromTerminalId === ft.id && r.toTerminalId !== ft.id) {
      const peer = terminalsById.get(r.toTerminalId);
      if (peer) {
        const p = loc.toLocal(peer.lon, peer.lat);
        const dx = p.x - origin.x;
        const dz = p.z - origin.z;
        if (dx * dx + dz * dz > 1) return Math.atan2(dx, dz);
      }
    }
    if (r.toTerminalId === ft.id && r.fromTerminalId !== ft.id) {
      const peer = terminalsById.get(r.fromTerminalId);
      if (peer) {
        const p = loc.toLocal(peer.lon, peer.lat);
        const dx = p.x - origin.x;
        const dz = p.z - origin.z;
        if (dx * dx + dz * dz > 1) return Math.atan2(dx, dz);
      }
    }
    // Fallback for loop routes (e.g. Cumbarjua <-> Gandaulim): use route polyline direction!
    if ((r.fromTerminalId === ft.id || r.toTerminalId === ft.id) && r.coords.length >= 2) {
      const c0 = loc.toLocal(r.coords[0][0], r.coords[0][1]);
      const c1 = loc.toLocal(r.coords[r.coords.length - 1][0], r.coords[r.coords.length - 1][1]);
      const dx = c1.x - c0.x;
      const dz = c1.z - c0.z;
      if (dx * dx + dz * dz > 1) return Math.atan2(dx, dz);
    }
  }
  return 0;
}

/* -------------------------------------------------------------------------- */
/*  Main Loader                                                               */
/* -------------------------------------------------------------------------- */

const HERO_RAIL_CODES = new Set(['MAO', 'VSG', 'KRMI', 'THVM', 'PERN', 'CNO', 'QLM']);
const HERO_KTC_IDS = new Set([
  'bs-panaji-ktc',
  'bs-mapusa-ktc',
  'bs-margao-ktc',
  'bs-vasco-ktc',
  'bs-ponda-ktc',
]);
const HERO_FERRY_IDS = new Set([
  'ft-panaji-ferry-terminal',
  'ft-betim-ferry-terminal',
  'ft-old-goa-ferry-terminal',
  'ft-piedade-divar-ferry-termin',
  'ft-divar-jetty',
  'ft-siolim-old-ferry-point',
  'ft-chopdem-bank',
]);

export async function loadGoaTransitHubs3D(
  elevFn: (lat: number, lon: number) => number,
): Promise<GoaTransitHubsController> {
  const group = new THREE.Group();
  group.name = 'goa-transit-hubs-3d';

  const loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const loader = new THREE.TextureLoader();
  const mats = createHubMaterials(loader);

  let transit: RawTransitData = {};
  let heritage: RawHeritageEntry[] = [];
  try {
    const [tRes, hRes] = await Promise.all([
      fetch('/data/goa-transit.json'),
      fetch('/data/goa-heritage.json'),
    ]);
    if (tRes.ok) transit = (await tRes.json()) as RawTransitData;
    if (hRes.ok) heritage = (await hRes.json()) as RawHeritageEntry[];
  } catch (err) {
    console.warn('loadGoaTransitHubs3D data load warning:', err);
  }

  const railLines = transit.railLines ?? [];
  const stations = transit.stations ?? [];
  const ferryTerminals = transit.ferryTerminals ?? [];
  const ferryRoutes = transit.ferryRoutes ?? [];
  const busStops = transit.busStops ?? [];
  const airports = transit.airports ?? [];

  const terminalsById = new Map<string, RawFerryTerminal>();
  for (const ft of ferryTerminals) terminalsById.set(ft.id, ft);

  const descriptors: HubDescriptor[] = [];

  // 1. Airports (2 hero hubs: GOX Mopa & GOI Dabolim)
  for (const ap of airports) {
    const p = loc.toLocal(ap.lon, ap.lat);
    descriptors.push({
      id: ap.id,
      name: ap.name,
      kind: 'airport',
      tier: 'hero',
      lat: ap.lat,
      lon: ap.lon,
      x: p.x,
      z: p.z,
      searchZoom: 13.8,
      loadRadiusM: 18500,
      hideRadiusM: 22500,
      minZoom: 10.6,
      built: false,
      visible: false,
      group: null,
      anim: null,
      vectorHiddenNodes: [],
      buildFn: () => buildAirportHub(ap, mats, loc, elevFn),
    });
  }

  // 2. Railway Stations (all 23 in goa-transit.json)
  for (const st of stations) {
    const p = loc.toLocal(st.lon, st.lat);
    const tier: 'hero' | 'major' | 'compact' =
      st.code === 'MAO'
        ? 'hero'
        : HERO_RAIL_CODES.has(st.code) || st.major
          ? 'major'
          : 'compact';
    const yaw = nearestRailTangentYaw(st.lon, st.lat, st.lineIds, railLines, loc);
    descriptors.push({
      id: st.id,
      name: st.code === 'MAO' ? 'Madgaon Junction (MAO)' : `${st.name} Railway Station (${st.code})`,
      kind: 'rail',
      tier,
      lat: st.lat,
      lon: st.lon,
      x: p.x,
      z: p.z,
      searchZoom: tier === 'compact' ? 16.0 : 15.2,
      loadRadiusM: tier === 'compact' ? 6000 : 9500,
      hideRadiusM: tier === 'compact' ? 8400 : 12500,
      minZoom: tier === 'compact' ? 12.2 : 11.4,
      built: false,
      visible: false,
      group: null,
      anim: null,
      vectorHiddenNodes: [],
      buildFn: () => buildRailwayStation(st, tier, yaw, mats, loc, elevFn),
    });
  }

  // 3. KTC Bus Terminals (5 hero + regional KTC stands)
  for (const bs of busStops) {
    const isHero = HERO_KTC_IDS.has(bs.id);
    if (!isHero && bs.kind !== 'ktc_stand') continue;
    const p = loc.toLocal(bs.lon, bs.lat);
    descriptors.push({
      id: bs.id,
      name: bs.name,
      kind: 'bus',
      tier: isHero ? 'hero' : 'compact',
      lat: bs.lat,
      lon: bs.lon,
      x: p.x,
      z: p.z,
      searchZoom: isHero ? 15.6 : 16.0,
      loadRadiusM: isHero ? 7200 : 4800,
      hideRadiusM: isHero ? 9800 : 6800,
      minZoom: isHero ? 12.0 : 12.6,
      built: false,
      visible: false,
      group: null,
      anim: null,
      vectorHiddenNodes: [],
      buildFn: () => buildKtcTerminal(bs, isHero, mats, loc, elevFn),
    });
  }

  // 4. Ferry Wharves & Jetties (all 37 in goa-transit.json)
  for (const ft of ferryTerminals) {
    const isHero = HERO_FERRY_IDS.has(ft.id);
    const p = loc.toLocal(ft.lon, ft.lat);
    const yaw = ferryRiverYaw(ft, ferryRoutes, terminalsById, loc);
    descriptors.push({
      id: ft.id,
      name: ft.name,
      kind: 'ferry',
      tier: isHero ? 'hero' : 'compact',
      lat: ft.lat,
      lon: ft.lon,
      x: p.x,
      z: p.z,
      searchZoom: isHero ? 15.9 : 16.2,
      loadRadiusM: isHero ? 7600 : 5000,
      hideRadiusM: isHero ? 10200 : 7200,
      minZoom: isHero ? 11.6 : 12.4,
      built: false,
      visible: false,
      group: null,
      anim: null,
      vectorHiddenNodes: [],
      buildFn: () =>
        buildFerryWharf(
          ft.name,
          ft.id,
          ft.lat,
          ft.lon,
          yaw,
          isHero ? 'hero' : 'compact',
          'roro',
          mats,
          loc,
        ),
    });
  }

  // 5. Heritage Waterfront Jetties from goa-heritage.json (skip Dona Paula Jetty — built in goaMonuments3D!)
  const heritageExtras: Array<{
    match: string;
    id: string;
    yaw: number;
    variant: 'cruise' | 'fisheries' | 'ports' | 'roro';
  }> = [
    { match: 'Captain of Ports Jetty', id: 'heritage-cop-jetty', yaw: 0.08, variant: 'ports' },
    { match: 'Santa Monica Boat Jetty', id: 'heritage-santa-monica', yaw: -0.06, variant: 'cruise' },
    { match: 'Panjim Fisheries Jetty', id: 'heritage-fisheries', yaw: 0.08, variant: 'fisheries' },
    { match: 'Old Goa Jetty', id: 'heritage-old-goa-jetty', yaw: -0.14, variant: 'roro' },
  ];
  for (const ex of heritageExtras) {
    const h = heritage.find((e) => e.name.toLowerCase().includes(ex.match.toLowerCase()));
    if (!h) continue;
    const p = loc.toLocal(h.lon, h.lat);
    descriptors.push({
      id: ex.id,
      name: h.name,
      kind: 'ferry',
      tier: ex.variant === 'fisheries' ? 'compact' : 'hero',
      lat: h.lat,
      lon: h.lon,
      x: p.x,
      z: p.z,
      searchZoom: 16.0,
      loadRadiusM: 7600,
      hideRadiusM: 10200,
      minZoom: 11.6,
      built: false,
      visible: false,
      group: null,
      anim: null,
      vectorHiddenNodes: [],
      buildFn: () =>
        buildFerryWharf(
          h.name,
          ex.id,
          h.lat,
          h.lon,
          ex.yaw,
          ex.variant === 'fisheries' ? 'compact' : 'hero',
          ex.variant,
          mats,
          loc,
        ),
    });
  }

  /* ---------- Dynamic Lighting & Mode State ---------- */
  let lastTod: TimeOfDay | null = null;
  let lastRealistic: boolean | null = null;

  const applyTodMaterials = (tod: TimeOfDay) => {
    const isNight = tod === 'night';
    const isSunset = tod === 'sunset';
    const isDawn = tod === 'dawn';

    const glow = isNight ? 2.6 : isSunset ? 1.65 : isDawn ? 1.15 : 0.22;
    const rwy = isNight ? 3.2 : isSunset ? 2.0 : isDawn ? 1.45 : 0.28;

    mats.lampWarm.emissiveIntensity = glow;
    mats.lampPool.opacity = isNight ? 0.42 : isSunset ? 0.22 : isDawn ? 0.14 : 0.0;
    mats.glassTerminalGlow.emissiveIntensity = isNight ? 1.55 : isSunset ? 0.95 : isDawn ? 0.55 : 0.08;
    mats.skylight.emissiveIntensity = isNight ? 0.95 : isSunset ? 0.48 : 0.08;
    mats.busGlass.emissiveIntensity = isNight ? 1.1 : isSunset ? 0.55 : 0.1;

    mats.rwyWhite.emissiveIntensity = rwy;
    mats.rwyAmber.emissiveIntensity = rwy;
    mats.rwyGreen.emissiveIntensity = rwy * 1.1;
    mats.rwyRed.emissiveIntensity = rwy * 1.1;
    mats.strobeWhite.emissiveIntensity = isNight ? 3.8 : isSunset ? 2.2 : isDawn ? 1.5 : 0.25;

    for (const sm of mats.signCache.values()) {
      if (sm.emissiveMap) {
        sm.emissiveIntensity = isNight ? 0.72 : isSunset ? 0.42 : isDawn ? 0.25 : 0.05;
      }
    }
  };

  const applyVectorModeVisibility = (isRealistic: boolean) => {
    for (const d of descriptors) {
      for (const n of d.vectorHiddenNodes) {
        n.visible = isRealistic;
      }
    }
  };

  const getHubSearchEntries = () =>
    descriptors.map((d) => ({
      name: d.name,
      kind: d.kind,
      lat: d.lat,
      lon: d.lon,
      zoom: d.searchZoom,
    }));

  const pendingBuilds: Array<{ d: HubDescriptor; distSq: number }> = [];

  const update = (
    elapsed: number,
    tod: TimeOfDay,
    camLat: number,
    camLon: number,
    camZoom: number,
    isRealistic: boolean,
  ) => {
    if (tod !== lastTod) {
      lastTod = tod;
      applyTodMaterials(tod);
    }
    const modeChanged = lastRealistic !== isRealistic;
    if (modeChanged) {
      lastRealistic = isRealistic;
      applyVectorModeVisibility(isRealistic);
    }

    const camLocal = loc.toLocal(camLon, camLat);
    pendingBuilds.length = 0;

    for (let i = 0; i < descriptors.length; i++) {
      const d = descriptors[i];
      const dx = d.x - camLocal.x;
      const dz = d.z - camLocal.z;
      const distSq = dx * dx + dz * dz;

      if (!d.built) {
        if (camZoom >= d.minZoom && distSq <= d.loadRadiusM * d.loadRadiusM) {
          pendingBuilds.push({ d, distSq });
        }
        continue;
      }

      // Hysteresis visibility culling
      const shouldShow = d.visible
        ? camZoom >= d.minZoom - 0.5 && distSq <= d.hideRadiusM * d.hideRadiusM
        : camZoom >= d.minZoom && distSq <= d.loadRadiusM * d.loadRadiusM;

      if (d.visible !== shouldShow && d.group) {
        d.visible = shouldShow;
        d.group.visible = shouldShow;
      }

      // Skip animations on culled hubs!
      if (!d.visible || !d.anim) continue;

      for (let r = 0; r < d.anim.radars.length; r++) {
        d.anim.radars[r].rotation.y = elapsed * 1.45;
      }
      if (d.anim.beacons.length > 0) {
        const pulse = tod === 'noon' ? 0.85 : 0.75 + 0.5 * (0.5 + 0.5 * Math.sin(elapsed * 4.2));
        for (let b = 0; b < d.anim.beacons.length; b++) {
          d.anim.beacons[b].scale.setScalar(pulse);
        }
      }
      if (d.anim.approachStrobes.length > 0) {
        const wave = (elapsed * 6.5) % 9;
        for (let s = 0; s < d.anim.approachStrobes.length; s++) {
          const st = d.anim.approachStrobes[s];
          const delta = Math.abs(st.order - wave);
          const hot = tod !== 'noon' && (delta < 0.85 || delta > 8.15);
          st.mesh.scale.setScalar(hot ? 1.85 : 0.75);
          st.mesh.visible = tod !== 'noon';
        }
      }
    }

    // Cap lazy hub construction to MAX 2 per frame, closest to camera first!
    if (pendingBuilds.length > 0) {
      pendingBuilds.sort((a, b) => a.distSq - b.distSq);
      const count = Math.min(MAX_HUB_BUILDS_PER_FRAME, pendingBuilds.length);
      for (let i = 0; i < count; i++) {
        const d = pendingBuilds[i].d;
        try {
          const built = d.buildFn();
          d.built = true;
          d.visible = true;
          d.group = built.group;
          d.anim = built.anim;
          d.vectorHiddenNodes = built.vectorHiddenNodes;
          for (const n of d.vectorHiddenNodes) n.visible = isRealistic;
          group.add(built.group);
        } catch (err) {
          console.warn(`Failed building transit hub ${d.id}:`, err);
          d.built = true; // prevent retry loop
        }
      }
    }
  };

  const dispose = () => {
    const seenGeo = new Set<THREE.BufferGeometry>();
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry && !seenGeo.has(m.geometry)) {
        seenGeo.add(m.geometry);
        m.geometry.dispose();
      }
    });
    for (const mat of mats.ownedMats) mat.dispose();
    for (const tex of mats.loadedTexs) tex.dispose();
    group.clear();
  };

  applyTodMaterials('sunset');
  return { group, getHubSearchEntries, update, dispose };
}
