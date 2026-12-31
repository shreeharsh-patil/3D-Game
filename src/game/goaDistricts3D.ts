import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GoaMeta, MajorRoad, TimeOfDay } from '../types/goa';

export interface GoaDistrictsController {
  group: THREE.Group;
  update: (
    elapsed: number,
    tod: TimeOfDay,
    playerWorldX: number,
    playerWorldZ: number,
    camZoom?: number,
    isVectorMode?: boolean,
  ) => void;
  dispose: () => void;
}

interface DistrictZone {
  id: string;
  obj: THREE.Group;
  x: number;
  z: number;
  showR: number;
  hideR: number;
  minZoom: number;
  hideZoom: number;
  active: boolean;
}

interface BuildingFootprintRaw {
  ring: Array<[number, number]>;
  h?: number;
  n?: string;
  heritage?: boolean;
  roof?: 'tile' | 'flat';
}

interface BuildingsPayload {
  buildings?: BuildingFootprintRaw[];
}

interface LocalPoint {
  x: number;
  z: number;
  lat: number;
  lon: number;
  y: number;
}

interface RoadSegment2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfW: number;
  name: string;
  cls: number;
}

interface AnimatedRefs {
  lampGlowMat: THREE.MeshStandardMaterial;
  lampPoolMat: THREE.MeshBasicMaterial;
  heritageWallMat: THREE.MeshStandardMaterial;
  modernWallMat: THREE.MeshStandardMaterial;
  shackFairyMat: THREE.MeshStandardMaterial;
  portBeaconMat: THREE.MeshStandardMaterial;
  shipLightMat: THREE.MeshStandardMaterial;
  shipGroup: THREE.Group;
  shipBaseY: number;
  poolMeshes: THREE.InstancedMesh[];
}

/* -------------------------------------------------------------------------- */
/*  Shared World Coordinate Constants (matches goaMonuments3D / Landmarks3D)  */
/* -------------------------------------------------------------------------- */

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const PANAJI_BBOX = {
  latMin: 15.474,
  latMax: 15.505,
  lonMin: 73.805,
  lonMax: 73.842,
};

const PANAJI_HERO_CORE = { lat: 15.4985, lon: 73.8305 };

const CLEAR_ZONES: Array<{ lat: number; lon: number; radiusM: number }> = [
  // Our Lady of the Immaculate Conception Church & steps
  { lat: 15.49855, lon: 73.82974, radiusM: 38 },
  // Maruti Mandir (Altinho/Fontainhas)
  { lat: 15.49629, lon: 73.83638, radiusM: 22 },
  // Santa Monica Boat Jetty & Panaji Ferry Terminal
  { lat: 15.49991, lon: 73.83647, radiusM: 22 },
  { lat: 15.50176, lon: 73.82569, radiusM: 24 },
];

const GOAN_HERITAGE_PALETTE: number[] = [
  0xd99b26, // deep marigold ochre
  0xc85a3b, // Portuguese coral-terracotta
  0x2f639f, // heritage indigo-blue
  0x7cb89c, // pistachio-mint
  0xf0e9da, // warm chalk ivory
  0xcf7c74, // muted rose-salmon
  0xe5c34c, // warm turmeric ochre
  0x4c8a85, // coastal teal-sage
  0xd67d47, // burnt saffron-sienna
  0xe8dfd1, // limewashed cream
];

const MODERN_PALETTE: number[] = [
  0xe2dad0,
  0xcbd2d8,
  0xe8dbc8,
  0xc8d5cf,
  0xdecfc2,
  0xd4d9df,
];

const AWNING_PALETTE: number[] = [
  0xb8292f, // crimson bazaar
  0x1f629e, // coastal blue
  0xd98a1c, // amber marigold
  0x1d7a56, // emerald green
];

const BOUGAINVILLEA_PALETTE: number[] = [
  0xcf1f72, // vivid magenta
  0xe84a5f, // tropical coral
  0xb81d4e, // deep crimson
  0x9b2d8a, // royal purple
];

const UMBRELLA_PALETTE: number[] = [
  0xe04f3e, // coastal coral
  0x1d93a8, // Arabian turquoise
  0xeba826, // saffron gold
  0x2c5ea8, // cobalt stripe
  0x2f8f6b, // palm green
];

const CONTAINER_PALETTE: number[] = [
  0xa8382e, // oxide red
  0x1f527d, // Maersk-style navy
  0xc98a25, // mustard ochre
  0x2d6d4b, // emerald cargo
  0x4b5663, // slate steel
  0xd8dde2, // white reefer
];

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

function metaWorldToLatLon(wx: number, wz: number, meta: GoaMeta): { lat: number; lon: number } {
  return {
    lat: meta.origin.lat - wz / meta.origin.mPerDegLat,
    lon: meta.origin.lon + wx / meta.origin.mPerDegLon,
  };
}

function inPanajiBbox(lat: number, lon: number): boolean {
  return (
    lat >= PANAJI_BBOX.latMin &&
    lat <= PANAJI_BBOX.latMax &&
    lon >= PANAJI_BBOX.lonMin &&
    lon <= PANAJI_BBOX.lonMax
  );
}

function hashSeed(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function distToSeg2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function signedAreaXZ(pts: Array<{ x: number; z: number }>): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area * 0.5;
}

function pointInRing(x: number, z: number, pts: Array<{ x: number; z: number }>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const zi = pts[i].z;
    const xj = pts[j].x;
    const zj = pts[j].z;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/* -------------------------------------------------------------------------- */
/*  Geometry & Resource Tracking Utilities                                    */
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

function paintVertexColor(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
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
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (withColor && !g.attributes.color) {
    const count = g.attributes.position.count;
    const ones = new Float32Array(count * 3);
    ones.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(ones, 3));
  }
  // Keep strictly matching attribute keys so mergeGeometries never fails
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(withColor && key === 'color')) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeGeoList(
  geos: THREE.BufferGeometry[],
  withColor = false,
): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const normalized = geos.map((g) => normalizeForMerge(g, withColor));
  const merged = mergeGeometries(normalized, false);
  for (const g of geos) g.dispose();
  for (const g of normalized) g.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  return merged;
}

function noCull<T extends THREE.Object3D>(obj: T): T {
  obj.frustumCulled = false;
  return obj;
}

/* -------------------------------------------------------------------------- */
/*  Procedural Fallback Textures & Crisp Graphic Canvases                     */
/* -------------------------------------------------------------------------- */

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeCanvasTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true,
  wrap: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeAsphaltFallbackTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#33363b';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 38 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    ctx.fillRect(x, y, 2, 2);
  }
  return finalizeCanvasTex(c, 1, 1, true);
}

function makePavingFallbackTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#8b857b';
  ctx.fillRect(0, 0, 256, 256);
  const rows = 8;
  const cols = 4;
  const rh = 256 / rows;
  const cw = 256 / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const shade = 148 + Math.floor((Math.random() - 0.5) * 28);
      ctx.fillStyle = `rgb(${shade + 8},${shade + 2},${shade - 6})`;
      ctx.fillRect(col * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
    }
  }
  return finalizeCanvasTex(c, 1, 1, true);
}

function makeConcreteFallbackTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#bfc4c9';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2400; i++) {
    const v = 165 + Math.floor((Math.random() - 0.5) * 40);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.22)`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 6, 4);
  }
  return finalizeCanvasTex(c, 1, 1, true);
}

function makeLateriteFallbackTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#7e3c28';
  ctx.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) {
    const off = (r % 2) * 32;
    for (let x = -32; x < 256; x += 64) {
      const rr = 112 + Math.floor(Math.random() * 30);
      const gg = 50 + Math.floor(Math.random() * 18);
      const bb = 32 + Math.floor(Math.random() * 14);
      ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
      ctx.fillRect(x + off + 2, r * 32 + 2, 60, 28);
    }
  }
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = 'rgba(42,16,8,0.28)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 2);
  }
  return finalizeCanvasTex(c, 1, 1, true);
}

function makeTerracottaFallbackTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#7d331f';
  ctx.fillRect(0, 0, 256, 256);
  for (let col = 0; col < 16; col++) {
    const x = col * 16;
    const grad = ctx.createLinearGradient(x, 0, x + 16, 0);
    grad.addColorStop(0, '#5e2315');
    grad.addColorStop(0.5, '#b85437');
    grad.addColorStop(1, '#582013');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, 16, 256);
  }
  for (let row = 0; row < 12; row++) {
    ctx.fillStyle = 'rgba(35,12,6,0.4)';
    ctx.fillRect(0, row * 21, 256, 2);
  }
  return finalizeCanvasTex(c, 1, 1, true);
}

/** Procedural weathered Goan teak/timber PBR set (avoids external wood_*.jpg 403) */
function makeWoodTextures(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(256, 256);
  const [nc, nctx] = makeCanvas(256, 256);
  const [rc, rctx] = makeCanvas(256, 256);

  ctx.fillStyle = '#6e4c32';
  ctx.fillRect(0, 0, 256, 256);
  nctx.fillStyle = '#8080ff';
  nctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, 256, 256);

  const planks = 8;
  const ph = 256 / planks;
  for (let r = 0; r < planks; r++) {
    const y = r * ph;
    const tone = hashSeed(r * 7.3 + 1.4);
    const rr = Math.floor(96 + tone * 34);
    const gg = Math.floor(66 + tone * 24);
    const bb = Math.floor(42 + tone * 16);
    ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
    ctx.fillRect(0, y + 1, 256, ph - 2);

    const roughBase = Math.floor(190 + tone * 36);
    rctx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
    rctx.fillRect(0, y + 1, 256, ph - 2);

    // Organic wavy wood grain streaks
    for (let g = 0; g < 16; g++) {
      const gy = y + 2 + ((g + 0.5) / 16) * (ph - 4);
      const dark = hashSeed(r * 31 + g * 13) > 0.45;
      ctx.strokeStyle = dark ? 'rgba(42,24,12,0.28)' : 'rgba(168,122,82,0.18)';
      ctx.lineWidth = 0.8 + hashSeed(r * 19 + g * 5) * 1.1;
      nctx.strokeStyle = dark ? 'rgba(116,118,255,0.45)' : 'rgba(140,138,255,0.35)';
      nctx.lineWidth = 1.0;
      ctx.beginPath();
      nctx.beginPath();
      const phase = hashSeed(r * 11 + g * 3) * Math.PI * 2;
      for (let x = 0; x <= 256; x += 16) {
        const wy = gy + Math.sin(x * 0.045 + phase) * 1.3;
        if (x === 0) {
          ctx.moveTo(x, wy);
          nctx.moveTo(x, wy);
        } else {
          ctx.lineTo(x, wy);
          nctx.lineTo(x, wy);
        }
      }
      ctx.stroke();
      nctx.stroke();
    }

    // Subtle knot or nail dimple
    if (hashSeed(r * 17.7) > 0.55) {
      const kx = 32 + hashSeed(r * 23.1) * 192;
      const ky = y + ph * (0.3 + hashSeed(r * 29.4) * 0.4);
      ctx.fillStyle = 'rgba(44,24,12,0.42)';
      ctx.beginPath();
      ctx.ellipse(kx, ky, 6, 3, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp plank seam groove
    ctx.fillStyle = 'rgba(28,16,8,0.68)';
    ctx.fillRect(0, y, 256, 2);
    nctx.fillStyle = 'rgb(128,88,238)';
    nctx.fillRect(0, y, 256, 1);
    nctx.fillStyle = 'rgb(128,168,238)';
    nctx.fillRect(0, y + 1, 256, 1);
    rctx.fillStyle = 'rgb(245,245,245)';
    rctx.fillRect(0, y, 256, 2);

    // Occasional plank end butt-joint
    const jx = Math.floor(30 + hashSeed(r * 41.2) * 196);
    ctx.fillStyle = 'rgba(28,16,8,0.45)';
    ctx.fillRect(jx, y, 1.5, ph);
  }

  return {
    map: finalizeCanvasTex(c, 1, 1, true),
    normalMap: finalizeCanvasTex(nc, 1, 1, false),
    roughnessMap: finalizeCanvasTex(rc, 1, 1, false),
  };
}

/** Neutral white-and-shadow striped shop awning canvas (tinted by vertex colors) */
function makeStripedAwningTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.fillStyle = '#f8f6f0';
  ctx.fillRect(0, 0, 256, 128);
  const stripes = 8;
  const sw = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    if (i % 2 === 0) {
      ctx.fillStyle = '#d4d4d4';
      ctx.fillRect(i * sw, 0, sw, 128);
    } else {
      ctx.fillStyle = '#6e6e6e';
      ctx.fillRect(i * sw, 0, sw, 128);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(i * sw + 1, 0, 3, 128);
  }
  // Subtle canvas weave & hem band along bottom edge
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillRect(0, 108, 256, 5);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 113, 256, 15);
  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/** Deep cobalt solar water-heater collector glass texture */
function makeSolarPanelTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#0f2950');
  grad.addColorStop(0.45, '#194580');
  grad.addColorStop(1, '#0b1e3d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle metallic cell grid
  ctx.strokeStyle = 'rgba(185,212,240,0.48)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 6; i++) {
    const p = (i / 6) * 256;
    ctx.beginPath();
    ctx.moveTo(p, 8);
    ctx.lineTo(p, 248);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(160,192,226,0.28)';
  ctx.lineWidth = 1.5;
  for (let j = 1; j < 10; j++) {
    const p = (j / 10) * 256;
    ctx.beginPath();
    ctx.moveTo(8, p);
    ctx.lineTo(248, p);
    ctx.stroke();
  }
  // Anodized aluminum outer frame
  ctx.strokeStyle = '#c8d0d8';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 246);
  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/** Split-AC outdoor condenser box facade texture */
function makeAcUnitTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 96);
  ctx.fillStyle = '#e6e4de';
  ctx.fillRect(0, 0, 128, 96);
  ctx.strokeStyle = '#9aa0a6';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 124, 92);

  // Recessed dark fan grille
  ctx.fillStyle = '#25292e';
  ctx.beginPath();
  ctx.arc(46, 48, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5c646c';
  ctx.lineWidth = 2;
  for (const r of [10, 19, 28]) {
    ctx.beginPath();
    ctx.arc(46, 48, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Crossbars & blades
  ctx.fillStyle = '#383f47';
  ctx.fillRect(43, 18, 6, 60);
  ctx.fillRect(16, 45, 60, 6);

  // Right louver panel
  ctx.fillStyle = '#d4d2cb';
  ctx.fillRect(88, 12, 30, 72);
  ctx.fillStyle = '#8b9198';
  for (let y = 18; y < 80; y += 7) {
    ctx.fillRect(92, y, 22, 2);
  }
  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function makeThatchTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#9a7e4a';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const len = 10 + Math.random() * 18;
    const v = Math.random();
    ctx.strokeStyle =
      v > 0.65 ? '#c4a96e' : v > 0.3 ? '#8d6f3d' : '#5e4926';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 4, y + len);
    ctx.stroke();
  }
  for (let r = 0; r < 6; r++) {
    ctx.fillStyle = 'rgba(48,34,14,0.32)';
    ctx.fillRect(0, r * 42, 256, 4);
  }
  return finalizeCanvasTex(c, 2, 2, true);
}

/** Crisp painted road markings overlay (alpha canvas, u=0..1 across road, v=dist/12m) */
function makeRoadMarkingsTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 512);
  ctx.clearRect(0, 0, 256, 512);

  // Subtle tire-track wear darkening inside both lanes
  const leftTrack = ctx.createLinearGradient(28, 0, 108, 0);
  leftTrack.addColorStop(0, 'rgba(10,12,14,0)');
  leftTrack.addColorStop(0.3, 'rgba(10,12,14,0.16)');
  leftTrack.addColorStop(0.7, 'rgba(10,12,14,0.16)');
  leftTrack.addColorStop(1, 'rgba(10,12,14,0)');
  ctx.fillStyle = leftTrack;
  ctx.fillRect(28, 0, 80, 512);

  const rightTrack = ctx.createLinearGradient(148, 0, 228, 0);
  rightTrack.addColorStop(0, 'rgba(10,12,14,0)');
  rightTrack.addColorStop(0.3, 'rgba(10,12,14,0.16)');
  rightTrack.addColorStop(0.7, 'rgba(10,12,14,0.16)');
  rightTrack.addColorStop(1, 'rgba(10,12,14,0)');
  ctx.fillStyle = rightTrack;
  ctx.fillRect(148, 0, 80, 512);

  // Solid crisp white outer shoulder lines
  ctx.fillStyle = 'rgba(244,244,238,0.92)';
  ctx.fillRect(12, 0, 7, 512);
  ctx.fillRect(237, 0, 7, 512);

  // Subtle yellow edge warning ticks next to shoulder
  ctx.fillStyle = 'rgba(242,190,48,0.75)';
  ctx.fillRect(22, 0, 3, 512);
  ctx.fillRect(231, 0, 3, 512);

  // Dashed white centerline (every 12m tile -> 2 dashes per tile)
  ctx.fillStyle = 'rgba(246,246,240,0.94)';
  ctx.fillRect(124, 34, 8, 128);
  ctx.fillRect(124, 290, 8, 128);

  return finalizeCanvasTex(c, 1, 1, true);
}

/** Crisp zebra crosswalk decal texture */
function makeCrosswalkTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.clearRect(0, 0, 256, 128);
  ctx.fillStyle = 'rgba(245,244,236,0.9)';
  const stripes = 7;
  const step = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillRect(i * step + 6, 14, step - 12, 100);
  }
  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/**
 * Goan Portuguese heritage facade map (bright neutral plaster multiplied by vertexColors)
 * paired with a pure window-pane emissive map for warm glowing night interiors!
 */
function makeHeritageFacadeTextures(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 512);
  const [ec, ectx] = makeCanvas(512, 512);

  // Crisp bright limewash base so Fontainhas vertex colors stay vivid & true
  ctx.fillStyle = '#f3f0e9';
  ctx.fillRect(0, 0, 512, 512);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, 512, 512);

  // Subtle tropical monsoon limewash variation
  for (let i = 0; i < 3800; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const a = 0.03 + Math.random() * 0.065;
    ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(74,64,52,${a})`;
    ctx.fillRect(x, y, 4 + Math.random() * 7, 2 + Math.random() * 14);
  }

  // Classical whitewashed vertical pilasters separating window bays (with capital/base trim)
  for (const px of [0, 118, 246, 374, 496]) {
    ctx.fillStyle = 'rgba(255,254,250,0.88)';
    ctx.fillRect(px, 0, 16, 512);
    ctx.fillStyle = 'rgba(65,55,45,0.20)';
    ctx.fillRect(px + 16, 0, 3, 512);
    // Capital & base blocks per story
    for (const cy of [12, 268]) {
      ctx.fillStyle = '#fbfaf6';
      ctx.fillRect(px - 3, cy, 22, 10);
      ctx.fillStyle = 'rgba(60,50,40,0.28)';
      ctx.fillRect(px - 2, cy + 10, 20, 4);
    }
  }

  // Decorative horizontal cornice & dentil frieze mouldings
  for (const fy of [0, 246, 260, 494]) {
    ctx.fillStyle = '#fcfaf4';
    ctx.fillRect(0, fy, 512, 10);
    ctx.fillStyle = 'rgba(62,52,42,0.32)';
    ctx.fillRect(0, fy + 10, 512, 5);
    if (fy === 0 || fy === 246) {
      ctx.fillStyle = '#faf8f2';
      for (let dx = 4; dx < 512; dx += 18) {
        ctx.fillRect(dx, fy + 10, 9, 5);
      }
    }
  }

  // Warm weathered laterite/plaster dado band along ground floor base
  const dadoGrad = ctx.createLinearGradient(0, 444, 0, 512);
  dadoGrad.addColorStop(0, 'rgba(72,56,42,0)');
  dadoGrad.addColorStop(1, 'rgba(54,40,28,0.36)');
  ctx.fillStyle = dadoGrad;
  ctx.fillRect(0, 444, 512, 68);
  ctx.fillStyle = 'rgba(255,253,248,0.75)';
  ctx.fillRect(0, 446, 512, 5);

  const floors = [22, 274];
  const cols = [62, 190, 318, 446];
  const shutterPalette = ['#1f3a4d', '#2b4d3b', '#5d262b', '#1d4f4f'];
  const litSeed = [
    [true, false, true, false],
    [false, true, true, true],
  ];

  floors.forEach((fy, fIdx) => {
    cols.forEach((cx, cIdx) => {
      const w = 48;
      const h = fIdx === 0 ? 132 : 126;
      const x = cx - w * 0.5;
      const y = fy + 40;
      const archR = w * 0.5;

      // Crisp white Portuguese carved architrave surround & keystone crown
      ctx.fillStyle = '#fdfbf6';
      ctx.beginPath();
      ctx.arc(cx, y + archR, archR + 9, Math.PI, 0, false);
      ctx.lineTo(x + w + 9, y + h + 9);
      ctx.lineTo(x - 9, y + h + 9);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(cx - 7, y - 13, 14, 10); // keystone

      // Recessed dark drop shadow inside architrave
      ctx.fillStyle = '#1b222a';
      ctx.beginPath();
      ctx.arc(cx, y + archR, archR, Math.PI, 0, false);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();

      // Subtle pearl-toned oyster-shell glass shimmer
      ctx.fillStyle = 'rgba(176,198,214,0.28)';
      ctx.fillRect(x + 4, y + archR, w - 8, h - archR - 6);

      // Louvered wooden side shutters folded open
      const shutterColor = shutterPalette[(cIdx + fIdx * 2) % shutterPalette.length];
      ctx.fillStyle = shutterColor;
      ctx.fillRect(x - 20, y + archR - 2, 16, h - archR + 4);
      ctx.fillRect(x + w + 4, y + archR - 2, 16, h - archR + 4);
      ctx.strokeStyle = 'rgba(15,18,22,0.48)';
      ctx.lineWidth = 2;
      for (let sy = y + archR + 4; sy < y + h; sy += 7) {
        ctx.beginPath();
        ctx.moveTo(x - 19, sy);
        ctx.lineTo(x - 5, sy);
        ctx.moveTo(x + w + 5, sy);
        ctx.lineTo(x + w + 19, sy);
        ctx.stroke();
      }

      // Traditional Goan white oyster-shell (*kapa*) window grid & diamond fanlight
      ctx.fillStyle = '#f2eee5';
      ctx.fillRect(cx - 2, y + 4, 4, h - 4);
      ctx.fillRect(x, y + archR + 28, w, 4);
      ctx.fillRect(x, y + archR + 66, w, 4);
      ctx.strokeStyle = '#efeae0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, y + archR);
      ctx.lineTo(x + 6, y + 10);
      ctx.moveTo(cx, y + archR);
      ctx.lineTo(x + w - 6, y + 10);
      ctx.stroke();

      // Upper-story wrought-iron balcony & corbel brackets
      if (fIdx === 0) {
        const by = y + h + 5;
        ctx.fillStyle = 'rgba(38,34,30,0.72)';
        ctx.fillRect(x - 16, by, w + 32, 7);
        ctx.fillStyle = '#fbf9f4';
        ctx.fillRect(x - 14, by + 7, 6, 12);
        ctx.fillRect(x + w + 8, by + 7, 6, 12);
        ctx.strokeStyle = '#181c22';
        ctx.lineWidth = 2.6;
        ctx.strokeRect(x - 14, by - 27, w + 28, 27);
        for (let bx = x - 10; bx < x + w + 14; bx += 7) {
          ctx.beginPath();
          ctx.moveTo(bx, by - 27);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }

      // Warm lit evening tungsten window panes in emissive map
      if (litSeed[fIdx][cIdx]) {
        const g = ectx.createLinearGradient(0, y, 0, y + h);
        const warm = (cIdx + fIdx) % 2 === 0;
        g.addColorStop(0, warm ? '#ffe099' : '#ffd080');
        g.addColorStop(0.55, warm ? '#ffb84d' : '#ff9f38');
        g.addColorStop(1, '#c4641d');
        ectx.fillStyle = g;
        ectx.beginPath();
        ectx.arc(cx, y + archR, archR - 2, Math.PI, 0, false);
        ectx.lineTo(x + w - 3, y + h - 3);
        ectx.lineTo(x + 3, y + h - 3);
        ectx.closePath();
        ectx.fill();

        // Crisp dark muntin bars silhouetted against lit room
        ectx.fillStyle = '#000000';
        ectx.fillRect(cx - 2, y + 4, 4, h - 4);
        ectx.fillRect(x, y + archR + 28, w, 4);
        ectx.fillRect(x, y + archR + 66, w, 4);
      }
    });
  });

  return {
    map: finalizeCanvasTex(c, 1, 1, true),
    emissiveMap: finalizeCanvasTex(ec, 1, 1, true),
  };
}

/** Modern Panaji apartment facade with recessed balconies, parapet rails & warm lit rooms */
function makeModernFacadeTextures(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 512);
  const [ec, ectx] = makeCanvas(512, 512);
  ctx.fillStyle = '#e7e4de';
  ctx.fillRect(0, 0, 512, 512);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(58,60,64,0.065)';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 6, 4);
  }

  // 4 stories per texture tile (~12.8m)
  for (let f = 0; f < 4; f++) {
    const fy = f * 128;
    // Concrete floor slab band & crisp drip shadow
    ctx.fillStyle = '#d3d0c9';
    ctx.fillRect(0, fy + 114, 512, 14);
    ctx.fillStyle = 'rgba(20,24,28,0.28)';
    ctx.fillRect(0, fy + 110, 512, 4);
    // Subtle vertical pilaster divider
    ctx.fillStyle = 'rgba(246,244,238,0.72)';
    for (let px = 0; px < 512; px += 128) ctx.fillRect(px, fy, 8, 114);

    for (let col = 0; col < 4; col++) {
      const x = col * 128 + 18;
      const y = fy + 22;
      const w = 92;
      const h = 76;
      // Balcony recess shadow
      ctx.fillStyle = '#252e38';
      ctx.fillRect(x, y, w, h);
      // Sliding glass door mullions
      ctx.fillStyle = '#606d7a';
      ctx.fillRect(x + w * 0.5 - 2, y, 4, h);
      ctx.fillRect(x, y + h * 0.48 - 2, w, 4);
      // Sky glass glint
      ctx.fillStyle = 'rgba(155,194,220,0.22)';
      ctx.fillRect(x + 4, y + 4, w - 8, h * 0.44);
      // Balcony concrete/glass parapet rail
      ctx.fillStyle = 'rgba(224,222,216,0.82)';
      ctx.fillRect(x - 4, y + h - 22, w + 8, 22);
      ctx.fillStyle = '#242b33';
      ctx.fillRect(x - 4, y + h - 25, w + 8, 3);
      // Vertical steel balusters accent
      ctx.fillStyle = 'rgba(42,48,54,0.4)';
      for (let bx = x + 4; bx < x + w; bx += 14) {
        ctx.fillRect(bx, y + h - 22, 2, 18);
      }

      const lit = hashSeed(f * 13 + col * 7 + 3) > 0.48;
      if (lit) {
        ectx.fillStyle = hashSeed(f * 3 + col * 11) > 0.4 ? '#ffbe66' : '#ffe5b4';
        ectx.fillRect(x + 4, y + 4, w - 8, h - 28);
        ectx.fillStyle = '#000000';
        ectx.fillRect(x + w * 0.5 - 2, y, 4, h);
      }
    }
  }

  return {
    map: finalizeCanvasTex(c, 1, 1, true),
    emissiveMap: finalizeCanvasTex(ec, 1, 1, true),
  };
}

/** Striped circular beach umbrella canopy texture (white stripes tinted by instanceColor) */
function makeUmbrellaStripeTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);
  const cx = 128;
  const cy = 128;
  const wedges = 8;
  for (let i = 0; i < wedges; i++) {
    const a0 = (i / wedges) * Math.PI * 2;
    const a1 = ((i + 0.5) / wedges) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 134, a0, a1);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#f0f0f0';
    ctx.fill();

    // Strong neutral wedge vs white wedge so instanceColor creates crisp stripes
    const a2 = ((i + 0.5) / wedges) * Math.PI * 2;
    const a3 = ((i + 1) / wedges) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 134, a2, a3);
    ctx.closePath();
    ctx.fillStyle = '#484848';
    ctx.fill();
  }
  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/** Soft radial warm amber light pool beneath streetlamps */
function makeLampPoolTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,212,130,0.85)');
  g.addColorStop(0.35, 'rgba(255,180,82,0.42)');
  g.addColorStop(0.7, 'rgba(255,148,52,0.12)');
  g.addColorStop(1, 'rgba(255,140,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/** Authentic Indian highway green directional signboard CanvasTexture */
function makeGoaRoadSignTex(lines: Array<{ text: string; arrow: 'up' | 'left' | 'right'; km?: string }>): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#0b5e3b';
  ctx.fillRect(0, 0, 512, 256);

  // Outer crisp white reflective border
  ctx.strokeStyle = '#f2f4f0';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 492, 236);

  // Small NH 66 shield badge top-right
  ctx.fillStyle = '#f8f8f5';
  ctx.fillRect(410, 26, 74, 40);
  ctx.strokeStyle = '#18241e';
  ctx.lineWidth = 3;
  ctx.strokeRect(412, 28, 70, 36);
  ctx.fillStyle = '#18241e';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NH 66', 447, 46);

  const rowH = 66;
  const startY = 48;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  lines.forEach((line, idx) => {
    const y = startY + idx * rowH;
    ctx.fillStyle = '#f6f8f4';
    ctx.font = 'bold 34px sans-serif';
    const arrowGlyph = line.arrow === 'up' ? '↑' : line.arrow === 'left' ? '←' : '→';
    ctx.fillText(arrowGlyph, 32, y + 8);
    ctx.fillText(line.text, 82, y + 8);
    if (line.km) {
      ctx.font = '600 24px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#e4f0e8';
      ctx.fillText(line.km, 478, y + 8);
      ctx.textAlign = 'left';
    }
    if (idx < lines.length - 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(28, y + 38, 456, 2);
    }
  });

  return finalizeCanvasTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/* -------------------------------------------------------------------------- */
/*  Async CC0 PBR Loader with Instant Procedural Fallbacks                    */
/* -------------------------------------------------------------------------- */

function loadPbrSet(
  loader: THREE.TextureLoader,
  prefix: string,
  mat: THREE.MeshStandardMaterial,
  texList: THREE.Texture[],
  repeatX = 1,
  repeatY = 1,
  normalScale = 0.85,
  skipDiff = false,
): void {
  const cfg = (t: THREE.Texture, isColor: boolean) => {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = 4;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texList.push(t);
  };

  if (!skipDiff) {
    loader.load(
      `/textures/${prefix}_diff.jpg`,
      (t) => {
        cfg(t, true);
        mat.map = t;
        mat.needsUpdate = true;
      },
      undefined,
      () => {
        /* keep procedural fallback */
      },
    );
  }
  loader.load(
    `/textures/${prefix}_nor.jpg`,
    (t) => {
      cfg(t, false);
      mat.normalMap = t;
      mat.normalScale.set(normalScale, normalScale);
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
      cfg(t, false);
      mat.roughnessMap = t;
      mat.needsUpdate = true;
    },
    undefined,
    () => {
      /* fallback */
    },
  );
}

/* -------------------------------------------------------------------------- */
/*  1. Panaji Waterfront & Spawn Road Hero Corridor                           */
/* -------------------------------------------------------------------------- */

function clampCoastalSteps(pts: LocalPoint[]): LocalPoint[] {
  if (pts.length < 2) return pts;
  const out = pts.map((p) => ({ ...p }));
  // Clamp steep quantized coastal DEM jumps (> 1.8m over ~12m) smoothly to min(a.y, b.y)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i];
      const b = out[i + 1];
      const d = Math.max(1, Math.hypot(b.x - a.x, b.z - a.z));
      const step = Math.abs(b.y - a.y);
      const maxStep = 1.8 * Math.max(1, d / 12);
      if (step > maxStep && Math.min(a.y, b.y) < 8.0) {
        const floorY = Math.min(a.y, b.y);
        const capY = pass === 0 ? floorY : floorY + Math.min(step * 0.2, 0.4);
        if (a.y > capY) a.y = capY;
        if (b.y > capY) b.y = capY;
      }
    }
  }
  // Gentle 3-tap smoothing so coastal shoreline transitions remain continuous & flat
  const smoothed = out.map((p) => p.y);
  for (let i = 1; i < out.length - 1; i++) {
    if (out[i].y < 8.0) {
      smoothed[i] = Math.min(
        out[i].y,
        out[i - 1].y * 0.25 + out[i].y * 0.5 + out[i + 1].y * 0.25,
      );
      if (Math.abs(out[i - 1].y - out[i + 1].y) < 1.0 && out[i - 1].y - out[i].y > 0.6) {
        smoothed[i] = (out[i - 1].y + out[i + 1].y) * 0.5;
      }
    }
  }
  for (let i = 0; i < out.length; i++) {
    out[i].y = Math.max(0.2, smoothed[i]);
  }
  return out;
}

function resamplePolyline(
  pts: LocalPoint[],
  maxStepM: number,
  getElevationM: (lat: number, lon: number) => number,
): LocalPoint[] {
  if (pts.length < 2) return pts;
  const out: LocalPoint[] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(len / maxStepM));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const lat = a.lat + (b.lat - a.lat) * t;
      const lon = a.lon + (b.lon - a.lon) * t;
      const y = Math.max(0.2, getElevationM(lat, lon));
      out.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        lat,
        lon,
        y,
      });
    }
  }
  return clampCoastalSteps(out);
}

function buildRibbonGeo(
  pts: LocalPoint[],
  halfW: number,
  yOffset: number,
  tileU: number,
  tileV: number,
  stretchU = false,
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const n = pts.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices: number[] = [];

  let cumDist = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      cumDist += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    }
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tlen = Math.hypot(tx, tz) || 1;
    tx /= tlen;
    tz /= tlen;
    // Perpendicular vector on XZ plane
    const rx = tz;
    const rz = -tx;

    const p = pts[i];
    const vy = p.y + yOffset;
    const li = i * 2;
    const ri = li + 1;

    positions[li * 3] = p.x - rx * halfW;
    positions[li * 3 + 1] = vy;
    positions[li * 3 + 2] = p.z - rz * halfW;

    positions[ri * 3] = p.x + rx * halfW;
    positions[ri * 3 + 1] = vy;
    positions[ri * 3 + 2] = p.z + rz * halfW;

    normals[li * 3 + 1] = 1;
    normals[ri * 3 + 1] = 1;

    const uMax = stretchU ? 1 : (halfW * 2) / tileU;
    const vCoord = cumDist / tileV;
    uvs[li * 2] = 0;
    uvs[li * 2 + 1] = vCoord;
    uvs[ri * 2] = uMax;
    uvs[ri * 2 + 1] = vCoord;

    if (i < n - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Builds solid stone retaining wall skirts & end-caps down to <= -3.5m along coastal edges */
function buildRibbonSkirtGeo(
  pts: LocalPoint[],
  halfW: number,
  topOffsetY: number,
  skirtBottomY: number,
  tileM: number,
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const n = pts.length;
  const sPos: number[] = [];
  const sNorm: number[] = [];
  const sUv: number[] = [];
  let cum = 0;

  const skirtY = (y: number) => (y < 6.0 ? Math.min(y + skirtBottomY, -3.5) : y + skirtBottomY);

  for (let i = 0; i < n - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const segL = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / segL;
    const tz = (b.z - a.z) / segL;
    const rx = tz;
    const rz = -tx;
    const u0 = cum / tileM;
    const u1 = (cum + segL) / tileM;
    cum += segL;

    const ayTop = a.y + topOffsetY;
    const byTop = b.y + topOffsetY;
    const ayBot = skirtY(a.y);
    const byBot = skirtY(b.y);
    const vA = Math.max(0.25, (ayTop - ayBot) / tileM);
    const vB = Math.max(0.25, (byTop - byBot) / tileM);

    for (const side of [-1, 1]) {
      const ax = a.x + rx * halfW * side;
      const az = a.z + rz * halfW * side;
      const bx = b.x + rx * halfW * side;
      const bz = b.z + rz * halfW * side;
      sPos.push(
        ax, ayBot, az, bx, byBot, bz, ax, ayTop, az,
        ax, ayTop, az, bx, byBot, bz, bx, byTop, bz,
      );
      for (let k = 0; k < 6; k++) sNorm.push(rx * side, 0, rz * side);
      sUv.push(u0, 0, u1, 0, u0, vA, u0, vA, u1, 0, u1, vB);
    }
  }

  // Solid end caps so start/end of promenade or waterfront ribbon never shows an open underside
  for (const endIdx of [0, n - 1]) {
    const p = pts[endIdx];
    const other = endIdx === 0 ? pts[1] : pts[n - 2];
    const txRaw = p.x - other.x;
    const tzRaw = p.z - other.z;
    const tlen = Math.hypot(txRaw, tzRaw) || 1;
    const tx = txRaw / tlen;
    const tz = tzRaw / tlen;
    const rx = tz;
    const rz = -tx;
    const lx = p.x - rx * halfW;
    const lz = p.z - rz * halfW;
    const rxx = p.x + rx * halfW;
    const rzz = p.z + rz * halfW;
    const yTop = p.y + topOffsetY;
    const yBot = skirtY(p.y);
    const uMax = (halfW * 2) / tileM;
    const vH = Math.max(0.25, (yTop - yBot) / tileM);
    sPos.push(
      lx, yBot, lz, rxx, yBot, rzz, lx, yTop, lz,
      lx, yTop, lz, rxx, yBot, rzz, rxx, yTop, rzz,
    );
    for (let k = 0; k < 6; k++) sNorm.push(tx, 0, tz);
    sUv.push(0, 0, uMax, 0, 0, vH, 0, vH, uMax, 0, uMax, vH);
  }

  const skirt = new THREE.BufferGeometry();
  skirt.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
  skirt.setAttribute('normal', new THREE.Float32BufferAttribute(sNorm, 3));
  skirt.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
  return skirt;
}

function buildOffsetSidewalkGeo(
  pts: LocalPoint[],
  offsetCenter: number,
  halfW: number,
  topOffsetY: number,
  skirtBottomY: number,
  tileM: number,
  skirtOut?: THREE.BufferGeometry[],
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const shifted: LocalPoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tlen = Math.hypot(tx, tz) || 1;
    tx /= tlen;
    tz /= tlen;
    const rx = tz;
    const rz = -tx;
    shifted.push({
      x: pts[i].x + rx * offsetCenter,
      z: pts[i].z + rz * offsetCenter,
      lat: pts[i].lat,
      lon: pts[i].lon,
      y: pts[i].y,
    });
  }

  const top = buildRibbonGeo(shifted, halfW, topOffsetY, tileM, tileM, false);
  if (!top) return null;

  const skirt = buildRibbonSkirtGeo(shifted, halfW, topOffsetY, skirtBottomY, tileM);
  if (skirtOut) {
    if (skirt) skirtOut.push(skirt);
    return top;
  }
  return skirt ? mergeGeoList([top, skirt]) : top;
}

function buildPanajiWaterfrontCorridor(
  group: THREE.Group,
  meta: GoaMeta,
  roads: MajorRoad[],
  loc: ReturnType<typeof makeMercatorLocalizer>,
  getElevationM: (lat: number, lon: number) => number,
  sampleBridgeDeckHeight: ((lat: number, lon: number) => number | null) | undefined,
  loader: THREE.TextureLoader,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
  texs: THREE.Texture[],
  anim: Pick<AnimatedRefs, 'lampGlowMat' | 'lampPoolMat' | 'poolMeshes'>,
): RoadSegment2D[] {
  const asphaltFallback = makeAsphaltFallbackTex();
  const markTex = makeRoadMarkingsTex();
  const pavingFallback = makePavingFallbackTex();
  const concreteFallback = makeConcreteFallbackTex();
  const crosswalkTex = makeCrosswalkTex();
  texs.push(asphaltFallback, markTex, pavingFallback, concreteFallback, crosswalkTex);

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltFallback,
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.04,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  loadPbrSet(loader, 'asphalt', asphaltMat, texs, 1, 1, 0.95);

  const markingsMat = new THREE.MeshBasicMaterial({
    map: markTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const pavingMat = new THREE.MeshStandardMaterial({
    map: pavingFallback,
    color: 0xd8d1c4,
    roughness: 0.88,
    metalness: 0.03,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  loadPbrSet(loader, 'paving', pavingMat, texs, 1, 1, 0.78);

  const kerbMat = new THREE.MeshStandardMaterial({
    map: concreteFallback,
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.05,
  });
  loadPbrSet(loader, 'concrete', kerbMat, texs, 1, 1, 0.55);

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x20262e,
    roughness: 0.42,
    metalness: 0.84,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc99c4a,
    roughness: 0.34,
    metalness: 0.88,
  });
  const crosswalkMat = new THREE.MeshBasicMaterial({
    map: crosswalkTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });
  const signPoleMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4ad,
    roughness: 0.38,
    metalness: 0.78,
  });
  const retainingMat = new THREE.MeshStandardMaterial({
    map: concreteFallback,
    color: 0xa69f93,
    roughness: 0.9,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  loadPbrSet(loader, 'concrete', retainingMat, texs, 1, 1, 0.7);
  mats.push(asphaltMat, markingsMat, pavingMat, kerbMat, ironMat, brassMat, crosswalkMat, signPoleMat, retainingMat);

  const roadGeos: THREE.BufferGeometry[] = [];
  const markGeos: THREE.BufferGeometry[] = [];
  const sidewalkGeos: THREE.BufferGeometry[] = [];
  const retainingGeos: THREE.BufferGeometry[] = [];
  const roadSegs: RoadSegment2D[] = [];

  const kerbMatrices: THREE.Matrix4[] = [];
  const kerbColors: number[] = [];
  const lampTransforms: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const bollardTransforms: Array<{ x: number; y: number; z: number }> = [];
  const seawallPosts: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const railMatrices: THREE.Matrix4[] = [];
  const picketMatrices: THREE.Matrix4[] = [];
  const crosswalkMatrices: THREE.Matrix4[] = [];

  // Track junction points inside Panaji hero zone
  const nodeHits = new Map<string, { x: number; y: number; z: number; count: number; yaw: number }>();

  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const heroNameRe = /Avenida Dom Jo|Dayanand Bandodkar|DB Marg|Pra.a da Igreja|Rua 31 de Janeiro|Rua de Our.m|Swami Vivekanand|18th June|Mahatma Gandhi|Cunha Rivara/;

  for (const rd of roads) {
    const ptsRaw = rd.p;
    if (ptsRaw.length < 4) continue;

    // Split into contiguous runs inside the Panaji-Miramar bbox & off bridge decks
    let currentRun: LocalPoint[] = [];
    const flushRun = () => {
      if (currentRun.length < 2) {
        currentRun = [];
        return;
      }
      const resampled = resamplePolyline(currentRun, 12, getElevationM);
      const halfW = rd.c <= 1 ? 4.8 : rd.c === 2 ? 3.25 : rd.c === 3 ? 3.4 : 2.85;
      const isHero = heroNameRe.test(rd.n);

      const rg = buildRibbonGeo(resampled, halfW, 0.06, 4.5, 4.5, false);
      if (rg) roadGeos.push(rg);

      const isCoastalRun = resampled.some((p) => p.y < 5.5);
      if (isHero || isCoastalRun) {
        const roadSkirt = buildRibbonSkirtGeo(resampled, halfW, 0.06, -3.5, 4.2);
        if (roadSkirt) retainingGeos.push(roadSkirt);
      }

      const mg = buildRibbonGeo(resampled, halfW * 0.96, 0.08, 1, 12.0, true);
      if (mg) markGeos.push(mg);

      // Register segments for building road-clearance checks & crosswalks
      for (let i = 0; i < resampled.length - 1; i++) {
        const a = resampled[i];
        const b = resampled[i + 1];
        roadSegs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, halfW, name: rd.n, cls: rd.c });
      }

      // Track junctions using endpoints rounded to 10m cell
      for (const endIdx of [0, resampled.length - 1]) {
        const p = resampled[endIdx];
        if (p.lat < 15.482 || p.lat > 15.503 || p.lon < 73.810 || p.lon > 73.838) continue;
        const other = resampled[endIdx === 0 ? 1 : resampled.length - 2];
        const dx = other.x - p.x;
        const dz = other.z - p.z;
        const yaw = Math.atan2(dx, dz);
        const key = `${Math.round(p.x / 12)},${Math.round(p.z / 12)}`;
        const prev = nodeHits.get(key);
        if (prev) {
          prev.count++;
        } else {
          nodeHits.set(key, { x: p.x, y: p.y, z: p.z, count: 1, yaw });
        }
      }

      // Hero sidewalks, black-white kerbstones, heritage streetlamps & bollards
      if (isHero) {
        const isRiverfront =
          /Avenida Dom Jo|Dayanand Bandodkar|DB Marg/.test(rd.n) &&
          resampled.some((p) => p.lat >= 15.488 && p.lat <= 15.502 && p.lon >= 73.814 && p.lon <= 73.8345);

        if (isRiverfront) {
          const sw = buildOffsetSidewalkGeo(resampled, -(halfW + 1.55), 1.45, 0.16, -3.5, 3.2, retainingGeos);
          if (sw) sidewalkGeos.push(sw);
        } else if (/Pra.a da Igreja|Rua 31 de Janeiro|Rua de Our.m|18th June|Mahatma Gandhi/.test(rd.n)) {
          const swL = buildOffsetSidewalkGeo(resampled, -(halfW + 1.05), 0.95, 0.16, -3.5, 2.8, retainingGeos);
          const swR = buildOffsetSidewalkGeo(resampled, halfW + 1.05, 0.95, 0.16, -3.5, 2.8, retainingGeos);
          if (swL) sidewalkGeos.push(swL);
          if (swR) sidewalkGeos.push(swR);
        }

        // Sample along polyline for alternating Indian B/W kerbstones & Portuguese streetlamps
        let kerbDist = 0;
        let lampDist = 10;
        let bollardDist = 3;
        let kerbIndex = 0;
        for (let i = 0; i < resampled.length - 1; i++) {
          const a = resampled[i];
          const b = resampled[i + 1];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (segLen < 0.2) continue;
          const tx = (b.x - a.x) / segLen;
          const tz = (b.z - a.z) / segLen;
          const rx = tz;
          const rz = -tx;
          const yaw = Math.atan2(tx, tz);

          // Limit dense kerbs to Panaji core & DB Marg so instances stay sleek
          const inKerbZone = a.lat >= 15.483 && a.lat <= 15.503 && a.lon >= 73.809 && a.lon <= 73.838;
          if (inKerbZone && kerbMatrices.length < 2200) {
            for (let d = 0; d < segLen; d += 1.45) {
              if (kerbMatrices.length >= 2200) break;
              const t = d / segLen;
              const px = a.x + (b.x - a.x) * t;
              const pz = a.z + (b.z - a.z) * t;
              const py = a.y + (b.y - a.y) * t + 0.14;
              tmpQuat.setFromAxisAngle(up, yaw);
              tmpScale.set(0.28, 0.22, 1.38);

              // Outer both sides
              for (const side of [-1, 1]) {
                if (side === 1 && !isRiverfront && kerbMatrices.length >= 2200) break;
                tmpPos.set(px + rx * (halfW + 0.14) * side, py, pz + rz * (halfW + 0.14) * side);
                tmpMat.compose(tmpPos, tmpQuat, tmpScale);
                kerbMatrices.push(tmpMat.clone());
                kerbColors.push(kerbIndex % 2 === 0 ? 0xeae8e0 : 0x202428);
              }
              kerbIndex++;
            }
          }

          // Streetlamps every 30m along Avenida, DB Marg, Church Square, Rua 31 de Janeiro
          if (
            inKerbZone &&
            /Avenida Dom Jo|Dayanand Bandodkar|DB Marg|Pra.a da Igreja|Rua 31 de Janeiro/.test(rd.n) &&
            lampTransforms.length < 130
          ) {
            while (lampDist <= kerbDist + segLen && lampTransforms.length < 130) {
              const t = Math.max(0, Math.min(1, (lampDist - kerbDist) / segLen));
              const px = a.x + (b.x - a.x) * t;
              const pz = a.z + (b.z - a.z) * t;
              const py = a.y + (b.y - a.y) * t;
              lampTransforms.push({
                x: px - rx * (halfW + 0.72),
                y: py + 0.16,
                z: pz - rz * (halfW + 0.72),
                yaw: Math.atan2(rx, rz), // arm reaches inward toward road center!
              });
              lampDist += 30;
            }
          }

          // Cast-iron heritage bollards every 10m on Mandovi promenade & Church Square
          if (
            (isRiverfront || /Pra.a da Igreja/.test(rd.n)) &&
            a.lat >= 15.495 &&
            a.lat <= 15.502 &&
            a.lon >= 73.820 &&
            a.lon <= 73.835 &&
            bollardTransforms.length < 180
          ) {
            while (bollardDist <= kerbDist + segLen && bollardTransforms.length < 180) {
              const t = Math.max(0, Math.min(1, (bollardDist - kerbDist) / segLen));
              const px = a.x + (b.x - a.x) * t;
              const pz = a.z + (b.z - a.z) * t;
              const py = a.y + (b.y - a.y) * t;
              bollardTransforms.push({
                x: px - rx * (halfW + 0.55),
                y: py + 0.16,
                z: pz - rz * (halfW + 0.55),
              });
              bollardDist += 10.5;
            }
          }

          kerbDist += segLen;
        }
      }

      currentRun = [];
    };

    for (let i = 0; i < ptsRaw.length; i += 2) {
      const ll = metaWorldToLatLon(ptsRaw[i], ptsRaw[i + 1], meta);
      const onBridge = sampleBridgeDeckHeight ? sampleBridgeDeckHeight(ll.lat, ll.lon) !== null : false;
      if (inPanajiBbox(ll.lat, ll.lon) && !onBridge) {
        const l = loc.toLocal(ll.lon, ll.lat);
        const y = Math.max(0.2, getElevationM(ll.lat, ll.lon));
        currentRun.push({ x: l.x, z: l.z, lat: ll.lat, lon: ll.lon, y });
      } else {
        flushRun();
      }
    }
    flushRun();
  }

  // Dedicated wide Mandovi Riverfront Promenade + Wrought-Iron Seawall Balustrade
  // along Avenida Dom João de Castro (north waterfront edge)
  const promWaypoints: Array<[number, number]> = [
    [15.50032, 73.82135],
    [15.50068, 73.82268],
    [15.50113, 73.82515],
    [15.50136, 73.82735],
    [15.50126, 73.82820],
    [15.50105, 73.83022],
    [15.50020, 73.83212],
    [15.49984, 73.83375],
  ];
  const promPts: LocalPoint[] = resamplePolyline(
    promWaypoints.map(([lat, lon]) => {
      const l = loc.toLocal(lon, lat);
      return { x: l.x, z: l.z, lat, lon, y: Math.max(0.25, getElevationM(lat, lon)) };
    }),
    12,
    getElevationM,
  );
  const promDeck = buildOffsetSidewalkGeo(promPts, -4.6, 3.2, 0.16, -3.5, 3.6, retainingGeos);
  if (promDeck) sidewalkGeos.push(promDeck);

  // Build Mandovi seawall balustrade along northern edge of promenade
  const promEdgeOffset = -7.65;
  for (let i = 0; i < promPts.length - 1; i++) {
    const a = promPts[i];
    const b = promPts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 0.5) continue;
    const tx = dx / segLen;
    const tz = dz / segLen;
    const rx = tz;
    const rz = -tx;
    const yaw = Math.atan2(tx, tz);
    // Keep balustrade on the north/waterfront side (+Z side)
    const sign = rz > 0 ? 1 : -1;
    const ax = a.x + rx * Math.abs(promEdgeOffset) * sign;
    const az = a.z + rz * Math.abs(promEdgeOffset) * sign;
    const bx = b.x + rx * Math.abs(promEdgeOffset) * sign;
    const bz = b.z + rz * Math.abs(promEdgeOffset) * sign;
    const midY = (a.y + b.y) * 0.5 + 0.16;

    seawallPosts.push({ x: ax, y: a.y + 0.16, z: az, yaw });
    tmpQuat.setFromAxisAngle(up, yaw);

    // Top & bottom iron rails
    for (const ry of [0.36, 1.05]) {
      tmpPos.set((ax + bx) * 0.5, midY + ry, (az + bz) * 0.5);
      tmpScale.set(0.08, 0.06, segLen);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      railMatrices.push(tmpMat.clone());
    }
    // Wrought-iron vertical pickets every 0.85m
    const count = Math.max(1, Math.floor(segLen / 0.85));
    for (let k = 1; k < count; k++) {
      const t = k / count;
      tmpPos.set(ax + (bx - ax) * t, a.y + (b.y - a.y) * t + 0.86, az + (bz - az) * t);
      tmpScale.set(0.04, 0.68, 0.04);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      picketMatrices.push(tmpMat.clone());
    }
  }

  // Merge road ribbon, lane markings, sidewalks, and solid retaining wall skirts (4 draw calls total!)
  const mergedRoad = mergeGeoList(roadGeos);
  if (mergedRoad) {
    geos.push(mergedRoad);
    group.add(noCull(new THREE.Mesh(mergedRoad, asphaltMat)));
  }
  const mergedMarks = mergeGeoList(markGeos);
  if (mergedMarks) {
    geos.push(mergedMarks);
    const mesh = noCull(new THREE.Mesh(mergedMarks, markingsMat));
    mesh.renderOrder = 1;
    group.add(mesh);
  }
  const mergedSidewalk = mergeGeoList(sidewalkGeos);
  if (mergedSidewalk) {
    geos.push(mergedSidewalk);
    group.add(noCull(new THREE.Mesh(mergedSidewalk, pavingMat)));
  }
  const mergedRetaining = mergeGeoList(retainingGeos);
  if (mergedRetaining) {
    geos.push(mergedRetaining);
    group.add(noCull(new THREE.Mesh(mergedRetaining, retainingMat)));
  }

  // Zebra crosswalks near junctions
  nodeHits.forEach((hit) => {
    if (hit.count < 2 || crosswalkMatrices.length >= 48) return;
    tmpQuat.setFromAxisAngle(up, hit.yaw);
    tmpPos.set(hit.x + Math.sin(hit.yaw) * 4.5, hit.y + 0.095, hit.z + Math.cos(hit.yaw) * 4.5);
    tmpScale.set(1, 1, 1);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    crosswalkMatrices.push(tmpMat.clone());
  });
  if (crosswalkMatrices.length > 0) {
    const cwGeo = new THREE.PlaneGeometry(5.6, 2.8);
    cwGeo.rotateX(-Math.PI / 2);
    geos.push(cwGeo);
    const cwInst = noCull(new THREE.InstancedMesh(cwGeo, crosswalkMat, crosswalkMatrices.length));
    cwInst.renderOrder = 2;
    crosswalkMatrices.forEach((m, i) => cwInst.setMatrixAt(i, m));
    cwInst.instanceMatrix.needsUpdate = true;
    group.add(cwInst);
  }

  // Black-and-white Indian concrete kerbstones (1 draw call!)
  if (kerbMatrices.length > 0) {
    const kGeo = new THREE.BoxGeometry(1, 1, 1);
    geos.push(kGeo);
    const kInst = noCull(new THREE.InstancedMesh(kGeo, kerbMat, kerbMatrices.length));
    const col = new THREE.Color();
    kerbMatrices.forEach((m, i) => {
      kInst.setMatrixAt(i, m);
      kInst.setColorAt(i, col.setHex(kerbColors[i]));
    });
    kInst.instanceMatrix.needsUpdate = true;
    if (kInst.instanceColor) kInst.instanceColor.needsUpdate = true;
    group.add(kInst);
  }

  // Seawall balustrade piers, rails & pickets (3 draw calls!)
  if (seawallPosts.length > 0) {
    const pierGeo = new THREE.BoxGeometry(0.42, 1.32, 0.42);
    geos.push(pierGeo);
    const pierInst = noCull(new THREE.InstancedMesh(pierGeo, kerbMat, seawallPosts.length));
    seawallPosts.forEach((p, i) => {
      tmpQuat.setFromAxisAngle(up, p.yaw);
      tmpPos.set(p.x, p.y + 0.66, p.z);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      pierInst.setMatrixAt(i, tmpMat);
    });
    pierInst.instanceMatrix.needsUpdate = true;
    group.add(pierInst);
  }
  if (railMatrices.length > 0) {
    const railGeo = new THREE.BoxGeometry(1, 1, 1);
    geos.push(railGeo);
    const railInst = noCull(new THREE.InstancedMesh(railGeo, ironMat, railMatrices.length));
    railMatrices.forEach((m, i) => railInst.setMatrixAt(i, m));
    railInst.instanceMatrix.needsUpdate = true;
    group.add(railInst);
  }
  if (picketMatrices.length > 0) {
    const picketGeo = new THREE.BoxGeometry(1, 1, 1);
    geos.push(picketGeo);
    const picketInst = noCull(new THREE.InstancedMesh(picketGeo, ironMat, picketMatrices.length));
    picketMatrices.forEach((m, i) => picketInst.setMatrixAt(i, m));
    picketInst.instanceMatrix.needsUpdate = true;
    group.add(picketInst);
  }

  // Cast-iron promenade bollards (2 draw calls!)
  if (bollardTransforms.length > 0) {
    const bBody = new THREE.CylinderGeometry(0.11, 0.14, 0.86, 8);
    const bCap = new THREE.SphereGeometry(0.125, 8, 6);
    geos.push(bBody, bCap);
    const bodyInst = noCull(new THREE.InstancedMesh(bBody, ironMat, bollardTransforms.length));
    const capInst = noCull(new THREE.InstancedMesh(bCap, brassMat, bollardTransforms.length));
    bollardTransforms.forEach((p, i) => {
      tmpQuat.identity();
      tmpScale.set(1, 1, 1);
      tmpPos.set(p.x, p.y + 0.43, p.z);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      bodyInst.setMatrixAt(i, tmpMat);
      tmpPos.set(p.x, p.y + 0.87, p.z);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      capInst.setMatrixAt(i, tmpMat);
    });
    bodyInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    group.add(bodyInst, capInst);
  }

  // Classic Portuguese Heritage Streetlamps (curved arm + hexagonal amber lantern + soft light pool)
  if (lampTransforms.length > 0) {
    const postGeo = new THREE.CylinderGeometry(0.08, 0.15, 5.4, 8);
    postGeo.translate(0, 2.7, 0);
    const baseRing = new THREE.CylinderGeometry(0.24, 0.3, 0.55, 8);
    baseRing.translate(0, 0.275, 0);
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 5.2, 0),
      new THREE.Vector3(0, 5.75, 0.45),
      new THREE.Vector3(0, 5.55, 1.15),
    ]);
    const armGeo = new THREE.TubeGeometry(armCurve, 8, 0.055, 6, false);
    const hoodGeo = new THREE.ConeGeometry(0.32, 0.36, 6);
    hoodGeo.translate(0, 5.52, 1.15);
    const lampIronGeo = mergeGeoList([postGeo, baseRing, armGeo, hoodGeo]);

    const bulbGeo = new THREE.CylinderGeometry(0.18, 0.12, 0.38, 6);
    bulbGeo.translate(0, 5.22, 1.15);

    const poolGeo = new THREE.PlaneGeometry(10.5, 10.5);
    poolGeo.rotateX(-Math.PI / 2);

    geos.push(bulbGeo, poolGeo);
    if (lampIronGeo) {
      geos.push(lampIronGeo);
      const ironInst = noCull(new THREE.InstancedMesh(lampIronGeo, ironMat, lampTransforms.length));
      const bulbInst = noCull(new THREE.InstancedMesh(bulbGeo, anim.lampGlowMat, lampTransforms.length));
      const poolInst = noCull(new THREE.InstancedMesh(poolGeo, anim.lampPoolMat, lampTransforms.length));
      poolInst.renderOrder = 3;

      lampTransforms.forEach((p, i) => {
        tmpQuat.setFromAxisAngle(up, p.yaw);
        tmpScale.set(1, 1, 1);
        tmpPos.set(p.x, p.y, p.z);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        ironInst.setMatrixAt(i, tmpMat);
        bulbInst.setMatrixAt(i, tmpMat);

        tmpPos.set(
          p.x + Math.sin(p.yaw) * 1.15,
          p.y - 0.06,
          p.z + Math.cos(p.yaw) * 1.15,
        );
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        poolInst.setMatrixAt(i, tmpMat);
      });
      ironInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      poolInst.instanceMatrix.needsUpdate = true;
      group.add(ironInst, bulbInst, poolInst);
      anim.poolMeshes.push(poolInst);
    }
  }

  // Authentic Green Goa Directional Highway Road Signs
  const signSpecs: Array<{
    lat: number;
    lon: number;
    yawDeg: number;
    lines: Array<{ text: string; arrow: 'up' | 'left' | 'right'; km?: string }>;
  }> = [
    {
      // Near Panaji spawn corridor looking toward Atal Setu!
      lat: 15.50002,
      lon: 73.83315,
      yawDeg: 252,
      lines: [
        { text: 'ATAL SETU / MAPUSA', arrow: 'up', km: '12 km' },
        { text: 'OLD GOA / MARGAO', arrow: 'right', km: '33 km' },
        { text: 'PANAJI / MIRAMAR', arrow: 'left', km: '3 km' },
      ],
    },
    {
      // Divja Circle approach
      lat: 15.49915,
      lon: 73.8371,
      yawDeg: 265,
      lines: [
        { text: 'MAPUSA / CALANGUTE', arrow: 'up', km: '15 km' },
        { text: 'MARGAO / ZUARI', arrow: 'right', km: '31 km' },
        { text: 'DONA PAULA', arrow: 'left', km: '7 km' },
      ],
    },
    {
      // Church Square / Avenida corner
      lat: 15.50105,
      lon: 73.8286,
      yawDeg: 270,
      lines: [
        { text: 'MIRAMAR BEACH', arrow: 'up', km: '3 km' },
        { text: 'DONA PAULA JETTY', arrow: 'left', km: '7 km' },
        { text: 'PANAJI FERRY', arrow: 'right', km: '0.5 km' },
      ],
    },
    {
      // DB Marg heading toward Miramar
      lat: 15.4892,
      lon: 73.8148,
      yawDeg: 225,
      lines: [
        { text: 'MIRAMAR / DONA PAULA', arrow: 'up', km: '4 km' },
        { text: 'ATAL SETU / NH 66', arrow: 'right', km: '4 km' },
        { text: 'PANAJI CHURCH SQ', arrow: 'left', km: '2 km' },
      ],
    },
  ];

  const signBoardGeo = new THREE.BoxGeometry(3.8, 1.9, 0.12);
  const signPoleGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.4, 8);
  signPoleGeo.translate(0, 2.2, 0);
  geos.push(signBoardGeo, signPoleGeo);

  for (const s of signSpecs) {
    const l = loc.toLocal(s.lon, s.lat);
    const gy = Math.max(0.2, getElevationM(s.lat, s.lon));
    const signTex = makeGoaRoadSignTex(s.lines);
    texs.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.36,
      metalness: 0.18,
    });
    mats.push(signMat);

    const sg = new THREE.Group();
    sg.position.set(l.x, gy, l.z);
    sg.rotation.y = THREE.MathUtils.degToRad(s.yawDeg);

    const pL = noCull(new THREE.Mesh(signPoleGeo, signPoleMat));
    pL.position.x = -1.25;
    const pR = noCull(new THREE.Mesh(signPoleGeo, signPoleMat));
    pR.position.x = 1.25;
    const board = noCull(new THREE.Mesh(signBoardGeo, signMat));
    board.position.y = 3.65;
    sg.add(pL, pR, board);
    group.add(sg);
  }

  return roadSegs;
}

/* -------------------------------------------------------------------------- */
/*  2. Real Fontainhas & Panaji Heritage 3D Architecture                      */
/* -------------------------------------------------------------------------- */

function isNearRoad(
  x: number,
  z: number,
  roadSegs: RoadSegment2D[],
  extraPad = 2.6,
): boolean {
  for (let i = 0; i < roadSegs.length; i++) {
    const s = roadSegs[i];
    if (Math.abs(x - (s.ax + s.bx) * 0.5) > 50 || Math.abs(z - (s.az + s.bz) * 0.5) > 50) {
      continue;
    }
    if (distToSeg2D(x, z, s.ax, s.az, s.bx, s.bz) < s.halfW + extraPad) {
      return true;
    }
  }
  return false;
}

function buildFallbackFontainhasBuildings(
  loc: ReturnType<typeof makeMercatorLocalizer>,
  roadSegs: RoadSegment2D[],
): BuildingFootprintRaw[] {
  const out: BuildingFootprintRaw[] = [];
  // Compact curated blocks hugging Fontainhas, Rua 31 de Janeiro, Rua de Ourém & Avenida south edge
  const zones: Array<{ lat0: number; lat1: number; lon0: number; lon1: number; stepLat: number; stepLon: number; heritage: boolean; maxH: number }> = [
    // Fontainhas heritage shophouses (colorful tiled roofs!)
    { lat0: 15.4944, lat1: 15.4980, lon0: 73.8296, lon1: 73.8318, stepLat: 0.00024, stepLon: 0.00026, heritage: true, maxH: 9.2 },
    // Along south side of Avenida Dom João de Castro (near spawn!)
    { lat0: 15.4991, lat1: 15.5005, lon0: 73.8240, lon1: 73.8325, stepLat: 0.00026, stepLon: 0.00028, heritage: true, maxH: 12.5 },
    // West of Church Square / 18th June Road
    { lat0: 15.4968, lat1: 15.4995, lon0: 73.8248, lon1: 73.8280, stepLat: 0.00027, stepLon: 0.00029, heritage: false, maxH: 15.5 },
    // East of Rua de Ourém / Patto edge
    { lat0: 15.4955, lat1: 15.4982, lon0: 73.8342, lon1: 73.8374, stepLat: 0.00032, stepLon: 0.00034, heritage: false, maxH: 18.0 },
  ];

  let idx = 0;
  for (const z of zones) {
    for (let lat = z.lat0; lat <= z.lat1; lat += z.stepLat) {
      for (let lon = z.lon0; lon <= z.lon1; lon += z.stepLon) {
        idx++;
        const jLat = (hashSeed(idx * 3.1) - 0.5) * 0.00004;
        const jLon = (hashSeed(idx * 5.7) - 0.5) * 0.00004;
        const cLat = lat + jLat;
        const cLon = lon + jLon;
        const lp = loc.toLocal(cLon, cLat);
        if (isNearRoad(lp.x, lp.z, roadSegs, 5.2)) continue;
        if (
          CLEAR_ZONES.some((cz) => {
            const cl = loc.toLocal(cz.lon, cz.lat);
            return Math.hypot(lp.x - cl.x, lp.z - cl.z) < cz.radiusM;
          })
        ) {
          continue;
        }
        const halfLat = (0.000055 + hashSeed(idx * 7.3) * 0.000042);
        const halfLon = (0.000062 + hashSeed(idx * 9.1) * 0.000048);
        const isTile = z.heritage || hashSeed(idx * 11.4) > 0.36;
        const h = isTile ? 6.0 + hashSeed(idx * 13.7) * (z.maxH - 5.5) : 11.5 + hashSeed(idx * 17.2) * (z.maxH - 10.5);
        out.push({
          ring: [
            [cLon - halfLon, cLat - halfLat],
            [cLon + halfLon, cLat - halfLat],
            [cLon + halfLon, cLat + halfLat],
            [cLon - halfLon, cLat + halfLat],
          ],
          h,
          heritage: isTile,
          roof: isTile ? 'tile' : 'flat',
        });
      }
    }
  }
  return out;
}

/** Uniform outward miter expansion for footprint rings (assumes signedAreaXZ < 0) */
function expandRingOutward(
  pts: Array<{ x: number; z: number }>,
  expandM: number,
): Array<{ x: number; z: number }> {
  const n = pts.length;
  if (n < 3) return pts.map((p) => ({ x: p.x, z: p.z }));
  const normals: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    // Left-hand outward normal for signedAreaXZ < 0
    normals.push({ x: -dz / len, z: dx / len });
  }
  const out: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < n; i++) {
    const nPrev = normals[(i - 1 + n) % n];
    const nCurr = normals[i];
    let bx = nPrev.x + nCurr.x;
    let bz = nPrev.z + nCurr.z;
    const blen = Math.hypot(bx, bz);
    if (blen < 0.05) {
      out.push({ x: pts[i].x + nCurr.x * expandM, z: pts[i].z + nCurr.z * expandM });
    } else {
      bx /= blen;
      bz /= blen;
      const dot = bx * nCurr.x + bz * nCurr.z;
      const miterLen = Math.max(expandM * 0.65, Math.min(expandM * 1.55, expandM / Math.max(0.45, dot)));
      out.push({ x: pts[i].x + bx * miterLen, z: pts[i].z + bz * miterLen });
    }
  }
  return out;
}

function makeBeamBetween(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
  radialSegs = 6,
): THREE.BufferGeometry | null {
  const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = dir.length();
  if (len < 0.25) return null;
  const g = new THREE.CylinderGeometry(radius, radius, len + radius * 1.4, radialSegs);
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize(),
  );
  g.applyQuaternion(q);
  g.translate((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  return g;
}

function makeQuadGeo(
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  uScale: number,
  vScale: number,
  nx: number,
  ny: number,
  nz: number,
): THREE.BufferGeometry {
  const pos = new Float32Array([
    a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
    a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2],
  ]);
  const norm = new Float32Array([
    nx, ny, nz, nx, ny, nz, nx, ny, nz,
    nx, ny, nz, nx, ny, nz, nx, ny, nz,
  ]);
  const uv = new Float32Array([
    0, 0, uScale, 0, uScale, vScale,
    0, 0, uScale, vScale, 0, vScale,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/**
 * Builds a pitched Mangalore clay-tile hip roof with +0.65m uniform eaves overhang,
 * raised terracotta ridge & hip cap beams, and crisp dark timber fascia & soffit underside.
 */
function buildPitchedHipRoofGeo(
  pts: Array<{ x: number; z: number }>,
  eaveY: number,
  ridgeH: number,
  overhangM: number,
  ridgeOut: THREE.BufferGeometry[],
  timberOut: THREE.BufferGeometry[],
): THREE.BufferGeometry | null {
  if (pts.length < 3) return null;
  let cx = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p.x;
    cz += p.z;
  }
  cx /= pts.length;
  cz /= pts.length;

  const outer = expandRingOutward(pts, overhangM);

  // Compute longest axis so pitched roof forms an authentic Goan ridge line
  let maxD2 = 0;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > maxD2) {
      maxD2 = d2;
      const len = Math.sqrt(d2);
      ux = dx / len;
      uz = dz / len;
    }
  }

  let minU = Infinity;
  let maxU = -Infinity;
  for (const p of outer) {
    const u = (p.x - cx) * ux + (p.z - cz) * uz;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
  }
  const ridgeHalf = Math.max(0.25, (maxU - minU) * 0.28);

  const inner = outer.map((p) => {
    const du = (p.x - cx) * ux + (p.z - cz) * uz;
    const clampedU = Math.max(-ridgeHalf, Math.min(ridgeHalf, du));
    return {
      x: cx + ux * clampedU + (p.x - cx - ux * du) * 0.12,
      z: cz + uz * clampedU + (p.z - cz - uz * du) * 0.12,
    };
  });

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
    const slopeU = edgeLen / 2.6;
    const slopeV = Math.hypot(ridgeH, 2.2) / 2.2;

    // Two roof slope quads (CCW outward-upward winding for signedAreaXZ < 0)
    pos.push(
      o0.x, eaveY, o0.z,
      o1.x, eaveY, o1.z,
      i1.x, eaveY + ridgeH, i1.z,

      o0.x, eaveY, o0.z,
      i1.x, eaveY + ridgeH, i1.z,
      i0.x, eaveY + ridgeH, i0.z,
    );
    uv.push(
      0, 0, slopeU, 0, slopeU, slopeV,
      0, 0, slopeU, slopeV, 0, slopeV,
    );

    // Crisp dark timber fascia board hanging directly under eave overhang
    if (edgeLen > 0.35) {
      const tx = (o1.x - o0.x) / edgeLen;
      const tz = (o1.z - o0.z) / edgeLen;
      const fascia = new THREE.BoxGeometry(0.08, 0.24, edgeLen + 0.08);
      fascia.rotateY(Math.atan2(tx, tz));
      fascia.translate(
        (o0.x + o1.x) * 0.5,
        eaveY - 0.1,
        (o0.z + o1.z) * 0.5,
      );
      applyBoxUVs(fascia, 2.2);
      timberOut.push(fascia);

      // Horizontal soffit underside closing the gap between wall ring and +0.65m overhang
      const w0 = pts[i];
      const w1 = pts[j];
      const soffit = makeQuadGeo(
        [w0.x, eaveY - 0.18, w0.z],
        [o0.x, eaveY - 0.18, o0.z],
        [o1.x, eaveY - 0.18, o1.z],
        [w1.x, eaveY - 0.18, w1.z],
        edgeLen / 2.2,
        overhangM / 2.2,
        0, -1, 0,
      );
      timberOut.push(soffit);
    }

    // Raised terracotta diagonal hip ridge cap beam from eave corner to ridge corner
    const hipCap = makeBeamBetween(
      o0.x, eaveY + 0.03, o0.z,
      i0.x, eaveY + ridgeH + 0.06, i0.z,
      0.095,
      5,
    );
    if (hipCap) {
      applyBoxUVs(hipCap, 1.4);
      ridgeOut.push(hipCap);
    }
  }

  // Primary raised terracotta ridge cap spine along longest axis
  const rA = { x: cx - ux * ridgeHalf, z: cz - uz * ridgeHalf };
  const rB = { x: cx + ux * ridgeHalf, z: cz + uz * ridgeHalf };
  const spineCap = makeBeamBetween(
    rA.x, eaveY + ridgeH + 0.08, rA.z,
    rB.x, eaveY + ridgeH + 0.08, rB.z,
    0.15,
    6,
  );
  if (spineCap) {
    applyBoxUVs(spineCap, 1.4);
    ridgeOut.push(spineCap);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Builds flat roof slab + concrete parapet rim w/ coping cap + staircase bulkhead penthouse */
function buildFlatRoofGeo(
  pts: Array<{ x: number; z: number }>,
  roofY: number,
  area: number,
  seed: number,
): THREE.BufferGeometry | null {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0].x, -pts[0].z);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i].x, -pts[i].z);
  }
  shape.closePath();

  const slab = new THREE.ShapeGeometry(shape);
  slab.rotateX(-Math.PI / 2);
  slab.translate(0, roofY, 0);
  applyBoxUVs(slab, 6.0);

  const pieces: THREE.BufferGeometry[] = [slab];
  // Concrete parapet perimeter wall (0.98m tall) + overhanging coping ledge cap
  const ph = 0.98;
  const pt = 0.34;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 0.8) continue;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    const mx = (a.x + b.x) * 0.5;
    const mz = (a.z + b.z) * 0.5;

    const wall = new THREE.BoxGeometry(pt, ph, len + pt);
    wall.rotateY(yaw);
    wall.translate(mx, roofY + ph * 0.5, mz);
    applyBoxUVs(wall, 4.0);
    pieces.push(wall);

    const coping = new THREE.BoxGeometry(pt + 0.16, 0.14, len + pt + 0.14);
    coping.rotateY(yaw);
    coping.translate(mx, roofY + ph + 0.06, mz);
    applyBoxUVs(coping, 3.0);
    pieces.push(coping);
  }

  // Rooftop staircase bulkhead penthouse w/ projecting weather slab lip
  let cx = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p.x;
    cz += p.z;
  }
  cx /= pts.length;
  cz /= pts.length;
  if (area >= 48 || hashSeed(seed * 2.1) > 0.3) {
    const bw = area >= 180 ? 3.5 : 2.9;
    const bd = area >= 180 ? 2.9 : 2.5;
    const bh = 2.65;
    const bx = cx + (hashSeed(seed * 3.7) - 0.5) * 1.4;
    const bz = cz + (hashSeed(seed * 5.3) - 0.5) * 1.4;
    const box = new THREE.BoxGeometry(bw, bh, bd);
    box.translate(bx, roofY + bh * 0.5, bz);
    applyBoxUVs(box, 4.0);
    const cap = new THREE.BoxGeometry(bw + 0.45, 0.2, bd + 0.45);
    cap.translate(bx, roofY + bh + 0.1, bz);
    applyBoxUVs(cap, 3.5);
    pieces.push(box, cap);
  }

  return mergeGeoList(pieces);
}

/** Builds a ribbed black cylindrical Sintex rooftop water tank geometry */
function buildSintexTankGeo(): THREE.BufferGeometry {
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.68, 0.0),
    new THREE.Vector2(0.68, 0.22),
    new THREE.Vector2(0.73, 0.26),
    new THREE.Vector2(0.73, 0.36),
    new THREE.Vector2(0.68, 0.40),
    new THREE.Vector2(0.68, 0.62),
    new THREE.Vector2(0.73, 0.66),
    new THREE.Vector2(0.73, 0.76),
    new THREE.Vector2(0.68, 0.80),
    new THREE.Vector2(0.68, 1.05),
    new THREE.Vector2(0.72, 1.10),
    new THREE.Vector2(0.70, 1.24),
    new THREE.Vector2(0.56, 1.32),
    new THREE.Vector2(0.26, 1.36),
    new THREE.Vector2(0.26, 1.44),
    new THREE.Vector2(0.0, 1.44),
  ];
  const tank = new THREE.LatheGeometry(profile, 14);
  tank.computeVertexNormals();
  return tank;
}

/** Builds broad layered tropical rain-tree canopy geometry (Samanea saman) */
function buildRainTreeCanopyGeo(): THREE.BufferGeometry {
  const lobes: Array<[number, number, number, number, number, number]> = [
    [0, 6.4, 0, 3.6, 1.45, 3.4],
    [-2.4, 5.7, 1.1, 2.35, 1.15, 2.15],
    [2.3, 5.9, -0.8, 2.5, 1.2, 2.3],
    [0.5, 5.6, 2.2, 2.15, 1.05, 2.0],
    [-0.9, 5.8, -2.1, 2.2, 1.1, 2.05],
    [0.1, 7.25, 0.2, 2.4, 1.05, 2.25],
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const [x, y, z, sx, sy, sz] of lobes) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    parts.push(g);
  }
  return mergeGeoList(parts)!;
}

function buildRainTreeTrunkGeo(): THREE.BufferGeometry {
  const main = new THREE.CylinderGeometry(0.32, 0.52, 4.8, 7);
  main.translate(0, 2.1, 0);
  const limbs: THREE.BufferGeometry[] = [main];
  for (const [yaw, tilt, len] of [
    [0.4, 0.62, 3.2],
    [2.1, 0.68, 3.0],
    [3.8, 0.6, 3.1],
    [5.2, 0.65, 2.8],
  ]) {
    const b = new THREE.CylinderGeometry(0.11, 0.2, len, 5);
    b.translate(0, len * 0.5, 0);
    b.rotateZ(tilt);
    b.rotateY(yaw);
    b.translate(0, 3.7, 0);
    limbs.push(b);
  }
  return mergeGeoList(limbs)!;
}

/** Builds lush multi-lobe bougainvillea bush base foliage & blossom overlay */
function buildBougainvilleaGeos(): { leaf: THREE.BufferGeometry; bloom: THREE.BufferGeometry } {
  const leafParts: THREE.BufferGeometry[] = [];
  const bloomParts: THREE.BufferGeometry[] = [];
  const clusters: Array<[number, number, number, number]> = [
    [0, 0.62, 0, 0.78],
    [-0.58, 0.48, 0.28, 0.55],
    [0.56, 0.52, -0.22, 0.58],
    [0.14, 0.44, 0.56, 0.48],
    [-0.25, 0.46, -0.52, 0.5],
  ];
  for (const [x, y, z, r] of clusters) {
    const lf = new THREE.IcosahedronGeometry(r, 0);
    lf.scale(1.12, 0.85, 1.08);
    lf.translate(x, y, z);
    leafParts.push(lf);

    const bl = new THREE.DodecahedronGeometry(r * 0.58, 0);
    bl.scale(1.15, 0.72, 1.15);
    bl.translate(x * 1.08, y + r * 0.46, z * 1.08);
    bloomParts.push(bl);
  }
  return {
    leaf: mergeGeoList(leafParts)!,
    bloom: mergeGeoList(bloomParts)!,
  };
}

function findNearestRoadInfo(
  x: number,
  z: number,
  roadSegs: RoadSegment2D[],
  maxDist = 42,
): { dist: number; seg: RoadSegment2D; px: number; pz: number } | null {
  let bestDist = maxDist;
  let bestSeg: RoadSegment2D | null = null;
  let bestPx = 0;
  let bestPz = 0;
  for (let i = 0; i < roadSegs.length; i++) {
    const s = roadSegs[i];
    if (Math.abs(x - (s.ax + s.bx) * 0.5) > maxDist + 45 || Math.abs(z - (s.az + s.bz) * 0.5) > maxDist + 45) {
      continue;
    }
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const l2 = dx * dx + dz * dz;
    const t = l2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
    const px = s.ax + t * dx;
    const pz = s.az + t * dz;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestSeg = s;
      bestPx = px;
      bestPz = pz;
    }
  }
  return bestSeg ? { dist: bestDist, seg: bestSeg, px: bestPx, pz: bestPz } : null;
}

async function buildPanajiArchitecture(
  group: THREE.Group,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  roadSegs: RoadSegment2D[],
  getElevationM: (lat: number, lon: number) => number,
  loader: THREE.TextureLoader,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
  texs: THREE.Texture[],
  anim: Pick<AnimatedRefs, 'heritageWallMat' | 'modernWallMat'>,
): Promise<void> {
  let rawBuildings: BuildingFootprintRaw[] = [];
  try {
    const res = await fetch('/data/goa-buildings-panaji.json');
    if (res.ok) {
      const payload = (await res.json()) as BuildingsPayload;
      if (Array.isArray(payload.buildings) && payload.buildings.length > 0) {
        rawBuildings = payload.buildings;
      }
    }
  } catch {
    /* graceful procedural fallback below */
  }

  if (rawBuildings.length === 0) {
    rawBuildings = buildFallbackFontainhasBuildings(loc, roadSegs);
  }

  const coreLocal = loc.toLocal(PANAJI_HERO_CORE.lon, PANAJI_HERO_CORE.lat);
  const clearLocal = CLEAR_ZONES.map((z) => {
    const l = loc.toLocal(z.lon, z.lat);
    return { x: l.x, z: l.z, r: z.radiusM };
  });

  // Sort closest to Church Square / Fontainhas / Avenida waterfront & include Campal/Miramar/Altinho (up to 560)
  const scored = rawBuildings
    .filter((b) => Array.isArray(b.ring) && b.ring.length >= 3)
    .map((b, idx) => {
      const pts: Array<{ x: number; z: number; lat: number; lon: number }> = [];
      for (let i = 0; i < b.ring.length; i++) {
        const [lon, lat] = b.ring[i];
        const l = loc.toLocal(lon, lat);
        pts.push({ x: l.x, z: l.z, lat, lon });
      }
      if (
        pts.length > 3 &&
        Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 0.2
      ) {
        pts.pop();
      }
      if (signedAreaXZ(pts) > 0) pts.reverse();
      let cx = 0;
      let cz = 0;
      for (const p of pts) {
        cx += p.x;
        cz += p.z;
      }
      cx /= Math.max(1, pts.length);
      cz /= Math.max(1, pts.length);
      let radius = 0;
      for (const p of pts) {
        const d = Math.hypot(p.x - cx, p.z - cz);
        if (d > radius) radius = d;
      }
      const dist = Math.hypot(cx - coreLocal.x, cz - coreLocal.z);
      const area = Math.abs(signedAreaXZ(pts));
      return { b, pts, cx, cz, radius, area, dist, idx };
    })
    .filter((item) => {
      if (item.pts.length < 3) return false;
      if (item.area < 16 || item.area > 6500) return false;
      if (clearLocal.some((cz) => Math.hypot(item.cx - cz.x, item.cz - cz.z) < cz.r)) {
        return false;
      }
      if (isNearRoad(item.cx, item.cz, roadSegs, 1.5)) return false;
      for (const s of roadSegs) {
        const mx = (s.ax + s.bx) * 0.5;
        const mz = (s.az + s.bz) * 0.5;
        if (Math.abs(mx - item.cx) > 35 || Math.abs(mz - item.cz) > 35) continue;
        if (pointInRing(mx, mz, item.pts)) return false;
      }
      return true;
    })
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 560);

  // Materials (procedural wood/awning/solar/AC + real CC0 terracotta/concrete/laterite PBR)
  const terracottaFallback = makeTerracottaFallbackTex();
  const concreteFallback = makeConcreteFallbackTex();
  const lateriteFallback = makeLateriteFallbackTex();
  const woodTexSet = makeWoodTextures();
  const awningTex = makeStripedAwningTex();
  const solarTex = makeSolarPanelTex();
  const acTex = makeAcUnitTex();
  texs.push(
    terracottaFallback,
    concreteFallback,
    lateriteFallback,
    woodTexSet.map,
    woodTexSet.normalMap,
    woodTexSet.roughnessMap,
    awningTex,
    solarTex,
    acTex,
  );

  const tileRoofMat = new THREE.MeshStandardMaterial({
    map: terracottaFallback,
    color: 0xcc7652,
    roughness: 0.84,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  loadPbrSet(loader, 'terracotta', tileRoofMat, texs, 1, 1, 0.9);

  const ridgeTileMat = new THREE.MeshStandardMaterial({
    map: terracottaFallback,
    color: 0x8d3a23,
    roughness: 0.88,
    metalness: 0.03,
  });

  const timberTrimMat = new THREE.MeshStandardMaterial({
    map: woodTexSet.map,
    normalMap: woodTexSet.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: woodTexSet.roughnessMap,
    color: 0x4b311f, // crisp dark Goan teak fascia & soffits
    roughness: 0.82,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  const whiteTrimMat = new THREE.MeshStandardMaterial({
    color: 0xf4f0e7,
    roughness: 0.78,
    metalness: 0.02,
  });

  const lateriteMat = new THREE.MeshStandardMaterial({
    map: lateriteFallback,
    color: 0xb5583d,
    roughness: 0.92,
    metalness: 0.03,
  });
  loadPbrSet(loader, 'laterite', lateriteMat, texs, 1, 1, 0.9);

  const awningMat = new THREE.MeshStandardMaterial({
    map: awningTex,
    vertexColors: true,
    roughness: 0.74,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const flatRoofMat = new THREE.MeshStandardMaterial({
    map: concreteFallback,
    color: 0xa6aab0,
    roughness: 0.9,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  loadPbrSet(loader, 'concrete', flatRoofMat, texs, 1, 1, 0.65);

  const sintexMat = new THREE.MeshStandardMaterial({
    color: 0x16191e,
    roughness: 0.36,
    metalness: 0.1,
  });

  const solarPanelMat = new THREE.MeshStandardMaterial({
    map: solarTex,
    roughness: 0.18,
    metalness: 0.55,
    side: THREE.DoubleSide,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xb6bec6,
    roughness: 0.34,
    metalness: 0.76,
  });

  const acMat = new THREE.MeshStandardMaterial({
    map: acTex,
    roughness: 0.5,
    metalness: 0.18,
  });

  const bushLeafMat = new THREE.MeshStandardMaterial({
    color: 0x265c32,
    roughness: 0.9,
    metalness: 0.0,
  });

  const bushBloomMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
  });

  const treeTrunkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3b2c,
    roughness: 0.94,
    metalness: 0.0,
  });

  const treeCanopyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
  });

  mats.push(
    tileRoofMat,
    ridgeTileMat,
    timberTrimMat,
    whiteTrimMat,
    lateriteMat,
    awningMat,
    flatRoofMat,
    sintexMat,
    solarPanelMat,
    steelMat,
    acMat,
    bushLeafMat,
    bushBloomMat,
    treeTrunkMat,
    treeCanopyMat,
  );

  // Merged batch buckets
  const heritageWalls: THREE.BufferGeometry[] = [];
  const modernWalls: THREE.BufferGeometry[] = [];
  const tileRoofs: THREE.BufferGeometry[] = [];
  const ridgeCaps: THREE.BufferGeometry[] = [];
  const timberTrims: THREE.BufferGeometry[] = [];
  const whiteTrims: THREE.BufferGeometry[] = [];
  const lateriteGeos: THREE.BufferGeometry[] = [];
  const awningGeos: THREE.BufferGeometry[] = [];
  const flatRoofs: THREE.BufferGeometry[] = [];

  // Instanced detail arrays
  const sintexMats: THREE.Matrix4[] = [];
  const solarMats: THREE.Matrix4[] = [];
  const acMats: THREE.Matrix4[] = [];
  const bushMats: THREE.Matrix4[] = [];
  const bushCols: number[] = [];
  const treeMats: THREE.Matrix4[] = [];
  const treeCols: number[] = [];

  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const commercialRoadRe = /18th June|Mahatma Gandhi|MG Road|Pra.a da Igreja|Rua 31 de Janeiro|Rua de Our.m|Cunha Rivara/i;
  const commercialNameRe = /bank|market|residency|hotel|tower|cine|bhavan|probyk|media|store|shop|cafe|bakery|pharmacy|clinic|plaza|commercial|office|department|tax|telecom|bsnl/i;
  const civicExcludeRe = /church|temple|chapel|mandir|archbishop|school|oratory|conception|terminal|jetty/i;

  const approxLatLon = (x: number, z: number, ref: { x: number; z: number; lat: number; lon: number }) => ({
    lat: ref.lat - (z - ref.z) / 110650,
    lon: ref.lon + (x - ref.x) / 107271.9,
  });

  const hitsOtherBuilding = (px: number, pz: number, selfIdx: number, pad = 2.0): boolean => {
    for (let k = 0; k < scored.length; k++) {
      const other = scored[k];
      if (other.idx === selfIdx) continue;
      if (Math.hypot(px - other.cx, pz - other.cz) < other.radius + pad) return true;
    }
    return false;
  };

  const hitsClearZone = (px: number, pz: number, extraPad = 0): boolean =>
    clearLocal.some((cz) => Math.hypot(px - cz.x, pz - cz.z) < cz.r + extraPad);

  const TREE_COLORS = [0x2e6a32, 0x387836, 0x26582c, 0x42803a];

  for (const item of scored) {
    const { b, pts, cx, cz, area, idx } = item;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      const y = Math.max(0.2, getElevationM(p.lat, p.lon));
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const baseBottom = minY - 2.6; // firmly anchored underground on Altinho slopes!
    const rawH = typeof b.h === 'number' && Number.isFinite(b.h) ? b.h : 8.5;
    const isHeritage = b.heritage === true || b.roof === 'tile' || rawH <= 11.5;
    const bldgH = Math.max(5.2, Math.min(isHeritage ? 12.5 : 32, rawH));
    const topY = maxY + bldgH;
    const extrudeDepth = topY - baseBottom;
    const bName = b.n || '';

    const shape = new THREE.Shape();
    shape.moveTo(pts[0].x, -pts[0].z);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i].x, -pts[i].z);
    }
    shape.closePath();

    const wallGeo = new THREE.ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      bevelEnabled: false,
      curveSegments: 1,
    });
    wallGeo.rotateX(-Math.PI / 2);
    wallGeo.translate(0, baseBottom, 0);
    applyBoxUVs(wallGeo, isHeritage ? 7.6 : 12.8);

    const palette = isHeritage ? GOAN_HERITAGE_PALETTE : MODERN_PALETTE;
    const hex = palette[Math.floor(hashSeed(idx * 4.9 + pts[0].x * 0.01) * palette.length)];
    paintVertexColor(wallGeo, hex);

    const nearRoad = findNearestRoadInfo(cx, cz, roadSegs, 36);
    const isCommercial =
      !civicExcludeRe.test(bName) &&
      (commercialNameRe.test(bName) ||
        (nearRoad !== null && nearRoad.dist < 28 && commercialRoadRe.test(nearRoad.seg.name)));

    // Find best road-facing edge for balcão porches, shop awnings, and gate openings
    let frontIdx = 0;
    let bestFrontScore = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % pts.length];
      const ex = c.x - a.x;
      const ez = c.z - a.z;
      const len = Math.hypot(ex, ez);
      if (len < 2.2) continue;
      const nx = -ez / len;
      const nz = ex / len;
      let score = len * 0.45;
      if (nearRoad) {
        const mx = (a.x + c.x) * 0.5;
        const mz = (a.z + c.z) * 0.5;
        const rdx = nearRoad.px - mx;
        const rdz = nearRoad.pz - mz;
        const rlen = Math.hypot(rdx, rdz) || 1;
        const dot = (nx * rdx + nz * rdz) / rlen;
        score += dot * 8.0 - Math.hypot(rdx, rdz) * 0.1;
      }
      if (score > bestFrontScore) {
        bestFrontScore = score;
        frontIdx = i;
      }
    }

    if (isHeritage) {
      heritageWalls.push(wallGeo);

      // Compute compact ridge height from polygon bounding span
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const span = Math.min(maxX - minX, maxZ - minZ);
      const ridgeH = Math.max(1.6, Math.min(4.0, span * 0.34));
      const rg = buildPitchedHipRoofGeo(pts, topY - 0.06, ridgeH, 0.65, ridgeCaps, timberTrims);
      if (rg) tileRoofs.push(rg);

      // Crisp whitewashed corner pilasters on heritage villas & shophouses
      if (pts.length <= 8) {
        const pilH = topY - baseBottom;
        for (let i = 0; i < pts.length; i++) {
          const prev = pts[(i - 1 + pts.length) % pts.length];
          const curr = pts[i];
          const next = pts[(i + 1) % pts.length];
          const dx = next.x - prev.x;
          const dz = next.z - prev.z;
          const pil = new THREE.BoxGeometry(0.28, pilH, 0.28);
          pil.rotateY(Math.atan2(dx, dz));
          pil.translate(curr.x, baseBottom + pilH * 0.5, curr.z);
          whiteTrims.push(pil);
        }
      }

      // Authentic Goan *balcão* porch canopy + slender white Tuscan columns + laterite step/sopó benches
      if (area >= 32 && !isCommercial) {
        const a = pts[frontIdx];
        const c = pts[(frontIdx + 1) % pts.length];
        const edgeLen = Math.hypot(c.x - a.x, c.z - a.z);
        if (edgeLen >= 4.2) {
          const tx = (c.x - a.x) / edgeLen;
          const tz = (c.z - a.z) / edgeLen;
          const nx = -tz;
          const nz = tx;
          const yaw = Math.atan2(tx, tz);
          const mx = (a.x + c.x) * 0.5;
          const mz = (a.z + c.z) * 0.5;
          const pW = Math.min(5.4, Math.max(3.1, edgeLen * 0.54));
          const pD = 1.65;
          const testX = mx + nx * (pD * 0.72);
          const testZ = mz + nz * (pD * 0.72);
          const testLL = approxLatLon(testX, testZ, pts[0]);
          if (
            !isNearRoad(testX, testZ, roadSegs, 1.5) &&
            !hitsClearZone(testX, testZ, 2) &&
            !hitsOtherBuilding(testX, testZ, idx, 0.6)
          ) {
            const frontGround = Math.max(0.2, getElevationM(testLL.lat, testLL.lon));
            const floorY = Math.min(maxY + 0.55, frontGround + 0.45);
            const plinthH = Math.max(0.8, floorY - (minY - 1.8));
            const plinth = new THREE.BoxGeometry(pD, plinthH, pW);
            plinth.rotateY(yaw);
            plinth.translate(mx + nx * (pD * 0.5), floorY - plinthH * 0.5, mz + nz * (pD * 0.5));
            applyBoxUVs(plinth, 3.0);
            lateriteGeos.push(plinth);

            // Front step
            const step = new THREE.BoxGeometry(0.45, 0.24, Math.min(2.2, pW * 0.5));
            step.rotateY(yaw);
            step.translate(mx + nx * (pD + 0.2), floorY - 0.3, mz + nz * (pD + 0.2));
            applyBoxUVs(step, 2.0);
            lateriteGeos.push(step);

            // Flanking built-in *sopó* corner bench seats
            for (const side of [-1, 1]) {
              const bench = new THREE.BoxGeometry(pD - 0.25, 0.42, 0.38);
              bench.rotateY(yaw);
              bench.translate(
                mx + nx * (pD * 0.5) + tx * side * (pW * 0.5 - 0.22),
                floorY + 0.21,
                mz + nz * (pD * 0.5) + tz * side * (pW * 0.5 - 0.22),
              );
              applyBoxUVs(bench, 2.5);
              lateriteGeos.push(bench);
            }

            // Slender white Tuscan porch columns along front edge
            const colH = 2.45;
            const colPositions = pW >= 4.8 ? [-0.42, 0, 0.42] : [-0.4, 0.4];
            for (const frac of colPositions) {
              const ox = mx + nx * (pD - 0.22) + tx * (pW * frac);
              const oz = mz + nz * (pD - 0.22) + tz * (pW * frac);
              const shaft = new THREE.CylinderGeometry(0.10, 0.125, colH, 8);
              shaft.translate(ox, floorY + colH * 0.5, oz);
              const base = new THREE.BoxGeometry(0.32, 0.24, 0.32);
              base.rotateY(yaw);
              base.translate(ox, floorY + 0.12, oz);
              const cap = new THREE.BoxGeometry(0.34, 0.16, 0.34);
              cap.rotateY(yaw);
              cap.translate(ox, floorY + colH - 0.08, oz);
              whiteTrims.push(shaft, base, cap);
            }

            // White horizontal porch architrave beam
            const beam = new THREE.BoxGeometry(0.24, 0.2, pW + 0.14);
            beam.rotateY(yaw);
            beam.translate(mx + nx * (pD - 0.22), floorY + colH + 0.06, mz + nz * (pD - 0.22));
            whiteTrims.push(beam);

            // Sloped Mangalore clay-tile canopy over the *balcão* porch
            const canopyBackY = floorY + colH + 0.88;
            const canopyFrontY = floorY + colH + 0.16;
            const canopyOut = pD + 0.36;
            const hw = pW * 0.5 + 0.28;
            const bL: [number, number, number] = [mx - tx * hw, canopyBackY, mz - tz * hw];
            const bR: [number, number, number] = [mx + tx * hw, canopyBackY, mz + tz * hw];
            const fR: [number, number, number] = [mx + nx * canopyOut + tx * hw, canopyFrontY, mz + nz * canopyOut + tz * hw];
            const fL: [number, number, number] = [mx + nx * canopyOut - tx * hw, canopyFrontY, mz + nz * canopyOut - tz * hw];
            const canopy = makeQuadGeo(bL, fL, fR, bR, hw / 1.3, canopyOut / 1.8, nx * 0.32, 0.94, nz * 0.32);
            tileRoofs.push(canopy);

            // Dark timber fascia edge along front lip of porch canopy
            const pFascia = new THREE.BoxGeometry(0.07, 0.16, pW + 0.58);
            pFascia.rotateY(yaw);
            pFascia.translate(mx + nx * canopyOut, canopyFrontY - 0.06, mz + nz * canopyOut);
            applyBoxUVs(pFascia, 2.0);
            timberTrims.push(pFascia);
          }
        }
      }

      // Low red laterite compound walls with stone gate piers on larger heritage villas
      if (area >= 120 && pts.length <= 8 && !isCommercial) {
        const compPts = expandRingOutward(pts, 2.35);
        for (let i = 0; i < compPts.length; i++) {
          const pA = compPts[i];
          const pB = compPts[(i + 1) % compPts.length];
          const len = Math.hypot(pB.x - pA.x, pB.z - pA.z);
          if (len < 1.8) continue;
          const mx = (pA.x + pB.x) * 0.5;
          const mz = (pA.z + pB.z) * 0.5;
          if (
            isNearRoad(mx, mz, roadSegs, 1.9) ||
            isNearRoad(pA.x, pA.z, roadSegs, 1.6) ||
            isNearRoad(pB.x, pB.z, roadSegs, 1.6) ||
            hitsClearZone(mx, mz, 3) ||
            hitsOtherBuilding(mx, mz, idx, 1.2)
          ) {
            continue;
          }
          const llA = approxLatLon(pA.x, pA.z, pts[0]);
          const llB = approxLatLon(pB.x, pB.z, pts[0]);
          const gY = Math.min(
            Math.max(0.2, getElevationM(llA.lat, llA.lon)),
            Math.max(0.2, getElevationM(llB.lat, llB.lon)),
          );
          const wallTop = gY + 1.15;
          const wallH = wallTop - (gY - 2.0);
          const yaw = Math.atan2(pB.x - pA.x, pB.z - pA.z);
          const tx = (pB.x - pA.x) / len;
          const tz = (pB.z - pA.z) / len;

          if (i === frontIdx && len >= 5.2) {
            // Leave a clean 2.6m centered gateway flanked by twin stone piers
            const gateW = 2.6;
            const sideLen = (len - gateW) * 0.5;
            for (const sgn of [-1, 1]) {
              const smx = mx + tx * sgn * (gateW * 0.5 + sideLen * 0.5);
              const smz = mz + tz * sgn * (gateW * 0.5 + sideLen * 0.5);
              const seg = new THREE.BoxGeometry(0.36, wallH, sideLen);
              seg.rotateY(yaw);
              seg.translate(smx, wallTop - wallH * 0.5, smz);
              applyBoxUVs(seg, 3.2);
              lateriteGeos.push(seg);

              const cap = new THREE.BoxGeometry(0.46, 0.12, sideLen + 0.06);
              cap.rotateY(yaw);
              cap.translate(smx, wallTop + 0.05, smz);
              whiteTrims.push(cap);

              // Gate pier with white stepped coping cap
              const gx = mx + tx * sgn * (gateW * 0.5 + 0.25);
              const gz = mz + tz * sgn * (gateW * 0.5 + 0.25);
              const pierH = 1.72 + 2.0;
              const pier = new THREE.BoxGeometry(0.58, pierH, 0.58);
              pier.rotateY(yaw);
              pier.translate(gx, gY + 1.72 - pierH * 0.5, gz);
              applyBoxUVs(pier, 2.2);
              lateriteGeos.push(pier);

              const pCap = new THREE.BoxGeometry(0.72, 0.16, 0.72);
              pCap.rotateY(yaw);
              pCap.translate(gx, gY + 1.79, gz);
              const pTop = new THREE.BoxGeometry(0.48, 0.12, 0.48);
              pTop.rotateY(yaw);
              pTop.translate(gx, gY + 1.92, gz);
              whiteTrims.push(pCap, pTop);
            }
          } else {
            const seg = new THREE.BoxGeometry(0.36, wallH, len + 0.16);
            seg.rotateY(yaw);
            seg.translate(mx, wallTop - wallH * 0.5, mz);
            applyBoxUVs(seg, 3.2);
            lateriteGeos.push(seg);

            const cap = new THREE.BoxGeometry(0.46, 0.12, len + 0.22);
            cap.rotateY(yaw);
            cap.translate(mx, wallTop + 0.05, mz);
            whiteTrims.push(cap);
          }
        }
      }

      // Lush bougainvillea bushes flanking heritage homes & Fontainhas/Church Square corners
      if (bushMats.length < 280 && hashSeed(idx * 6.7) > 0.32) {
        const a = pts[frontIdx];
        const c = pts[(frontIdx + 1) % pts.length];
        const edgeLen = Math.hypot(c.x - a.x, c.z - a.z);
        if (edgeLen > 2.5) {
          const tx = (c.x - a.x) / edgeLen;
          const tz = (c.z - a.z) / edgeLen;
          const nx = -tz;
          const nz = tx;
          const side = hashSeed(idx * 9.3) > 0.5 ? 1 : -1;
          const bx = (a.x + c.x) * 0.5 + tx * side * (edgeLen * 0.42) + nx * 1.45;
          const bz = (a.z + c.z) * 0.5 + tz * side * (edgeLen * 0.42) + nz * 1.45;
          if (
            !isNearRoad(bx, bz, roadSegs, 1.3) &&
            !hitsClearZone(bx, bz, 1) &&
            !hitsOtherBuilding(bx, bz, idx, 0.5)
          ) {
            const bll = approxLatLon(bx, bz, pts[0]);
            const by = Math.max(0.2, getElevationM(bll.lat, bll.lon));
            const sc = 0.85 + hashSeed(idx * 11.1) * 0.65;
            tmpQuat.setFromAxisAngle(up, hashSeed(idx * 2.3) * Math.PI * 2);
            tmpPos.set(bx, by, bz);
            tmpScale.set(sc, sc, sc);
            tmpMat.compose(tmpPos, tmpQuat, tmpScale);
            bushMats.push(tmpMat.clone());
            bushCols.push(BOUGAINVILLEA_PALETTE[Math.floor(hashSeed(idx * 14.3) * BOUGAINVILLEA_PALETTE.length)]);
          }
        }
      }
    } else {
      modernWalls.push(wallGeo);
      const fg = buildFlatRoofGeo(pts, topY, area, idx);
      if (fg) flatRoofs.push(fg);

      // Instanced black ribbed Sintex overhead water tanks (1–3 per flat roof)
      const tankCount = area >= 220 ? 3 : area >= 90 ? 2 : 1;
      for (let t = 0; t < tankCount && sintexMats.length < 260; t++) {
        const ang = hashSeed(idx * 3.1 + t * 2.7) * Math.PI * 2;
        const rad = 1.6 + t * 1.55;
        const tx = cx + Math.cos(ang) * Math.min(rad, item.radius * 0.36);
        const tz = cz + Math.sin(ang) * Math.min(rad, item.radius * 0.36);
        tmpQuat.identity();
        tmpPos.set(tx, topY, tz);
        const sc = 0.9 + hashSeed(idx * 5.9 + t) * 0.25;
        tmpScale.set(sc, sc, sc);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        sintexMats.push(tmpMat.clone());
      }

      // Instanced angled blue solar water-heater panels (tilted South toward -Z!)
      if (area >= 60 && solarMats.length < 180) {
        const sCount = area >= 240 ? 2 : 1;
        for (let s = 0; s < sCount && solarMats.length < 180; s++) {
          const sx = cx + (s === 0 ? -1.8 : 2.1);
          const sz = cz + (s === 0 ? 1.7 : -1.5);
          tmpQuat.setFromAxisAngle(up, Math.PI + (hashSeed(idx * 7.1 + s) - 0.5) * 0.16);
          tmpPos.set(sx, topY, sz);
          tmpScale.set(1, 1, 1);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          solarMats.push(tmpMat.clone());
        }
      }
    }

    // Colorful ground-floor shop awnings along 18th June Rd, MG Road, Church Square & Fontainhas
    if (isCommercial) {
      const a = pts[frontIdx];
      const c = pts[(frontIdx + 1) % pts.length];
      const edgeLen = Math.hypot(c.x - a.x, c.z - a.z);
      if (edgeLen >= 3.2) {
        const tx = (c.x - a.x) / edgeLen;
        const tz = (c.z - a.z) / edgeLen;
        const nx = -tz;
        const nz = tx;
        const yaw = Math.atan2(tx, tz);
        const mx = (a.x + c.x) * 0.5;
        const mz = (a.z + c.z) * 0.5;
        const awD = 1.55;
        const awW = Math.min(5.6, Math.max(2.6, edgeLen * 0.72));
        const ox = mx + nx * (awD * 0.9);
        const oz = mz + nz * (awD * 0.9);
        if (!isNearRoad(ox, oz, roadSegs, 0.85)) {
          const aLL = approxLatLon(mx, mz, pts[0]);
          const gy = Math.max(0.2, getElevationM(aLL.lat, aLL.lon));
          const topAy = gy + 3.2;
          const frontAy = gy + 2.55;
          const hw = awW * 0.5;
          const slope = makeQuadGeo(
            [mx - tx * hw, topAy, mz - tz * hw],
            [mx + nx * awD - tx * hw, frontAy, mz + nz * awD - tz * hw],
            [mx + nx * awD + tx * hw, frontAy, mz + nz * awD + tz * hw],
            [mx + tx * hw, topAy, mz + tz * hw],
            1,
            1,
            nx * 0.36,
            0.93,
            nz * 0.36,
          );
          const valance = makeQuadGeo(
            [mx + nx * awD - tx * hw, frontAy - 0.28, mz + nz * awD - tz * hw],
            [mx + nx * awD + tx * hw, frontAy - 0.28, mz + nz * awD + tz * hw],
            [mx + nx * awD + tx * hw, frontAy, mz + nz * awD + tz * hw],
            [mx + nx * awD - tx * hw, frontAy, mz + nz * awD - tz * hw],
            1,
            0.22,
            nx,
            0,
            nz,
          );
          const awColor = AWNING_PALETTE[Math.floor(hashSeed(idx * 8.3 + mx * 0.02) * AWNING_PALETTE.length)];
          paintVertexColor(slope, awColor);
          paintVertexColor(valance, awColor);
          awningGeos.push(slope, valance);

          // Tiny dark timber/iron side support brackets under awning
          for (const side of [-1, 1]) {
            const br = new THREE.BoxGeometry(awD * 0.85, 0.06, 0.06);
            br.rotateY(yaw);
            br.translate(
              mx + nx * (awD * 0.42) + tx * side * (hw - 0.14),
              frontAy - 0.02,
              mz + nz * (awD * 0.42) + tz * side * (hw - 0.14),
            );
            timberTrims.push(br);
          }
        }
      }
    }

    // Split-AC condenser boxes mounted cleanly on side walls of modern apartments & commercial blocks
    if ((!isHeritage || isCommercial) && bldgH >= 6.8 && acMats.length < 800) {
      const sideEdgeIdx = (frontIdx + 1) % pts.length;
      const sa = pts[sideEdgeIdx];
      const sb = pts[(sideEdgeIdx + 1) % pts.length];
      const sLen = Math.hypot(sb.x - sa.x, sb.z - sa.z);
      if (sLen >= 4.2) {
        const tx = (sb.x - sa.x) / sLen;
        const tz = (sb.z - sa.z) / sLen;
        const nx = -tz;
        const nz = tx;
        const acYaw = Math.atan2(nx, nz);
        const stories = Math.min(5, Math.floor((bldgH - 2.0) / 3.2));
        const cols = sLen >= 9 ? 2 : 1;
        for (let st = 0; st < stories && acMats.length < 800; st++) {
          for (let cl = 0; cl < cols && acMats.length < 800; cl++) {
            if (hashSeed(idx * 17 + st * 5 + cl * 11) < 0.35) continue;
            const frac = cols === 1 ? 0.5 : cl === 0 ? 0.32 : 0.68;
            const ax = sa.x + (sb.x - sa.x) * frac + nx * 0.24;
            const az = sa.z + (sb.z - sa.z) * frac + nz * 0.24;
            const ay = maxY + 2.85 + st * 3.2;
            tmpQuat.setFromAxisAngle(up, acYaw);
            tmpPos.set(ax, ay, az);
            tmpScale.set(1, 1, 1);
            tmpMat.compose(tmpPos, tmpQuat, tmpScale);
            acMats.push(tmpMat.clone());
          }
        }
      }
    }
  }

  // Lush shade rain-trees (Samanea saman) along Campal, DB Marg, Miramar park edge, Church Square & villa courtyards
  const treeAnchorZones: Array<{ lat0: number; lat1: number; lon0: number; lon1: number; count: number }> = [
    // Campal / DB Marg green avenue belt
    { lat0: 15.4905, lat1: 15.4995, lon0: 73.8168, lon1: 73.8225, count: 42 },
    // Church Square perimeter / Municipal Garden (Azad Maidan)
    { lat0: 15.4976, lat1: 15.5008, lon0: 73.8272, lon1: 73.8308, count: 28 },
    // Fontainhas / Altinho hillside courtyards
    { lat0: 15.4935, lat1: 15.4995, lon0: 73.8302, lon1: 73.8368, count: 32 },
  ];
  let treeSeed = 1;
  for (const zone of treeAnchorZones) {
    let placed = 0;
    for (let attempt = 0; attempt < zone.count * 6 && placed < zone.count && treeMats.length < 110; attempt++) {
      treeSeed++;
      const tLat = zone.lat0 + hashSeed(treeSeed * 3.7) * (zone.lat1 - zone.lat0);
      const tLon = zone.lon0 + hashSeed(treeSeed * 5.9) * (zone.lon1 - zone.lon0);
      const lp = loc.toLocal(tLon, tLat);
      if (isNearRoad(lp.x, lp.z, roadSegs, 3.0)) continue;
      if (hitsClearZone(lp.x, lp.z, 2.5)) continue;
      if (scored.some((it) => Math.hypot(lp.x - it.cx, lp.z - it.cz) < it.radius + 3.2)) continue;
      const gy = Math.max(0.25, getElevationM(tLat, tLon));
      const sc = 0.85 + hashSeed(treeSeed * 8.1) * 0.55;
      tmpQuat.setFromAxisAngle(up, hashSeed(treeSeed * 2.9) * Math.PI * 2);
      tmpPos.set(lp.x, gy - 0.35, lp.z);
      tmpScale.set(sc, sc * (0.9 + hashSeed(treeSeed * 4.3) * 0.25), sc);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      treeMats.push(tmpMat.clone());
      treeCols.push(TREE_COLORS[treeSeed % TREE_COLORS.length]);
      placed++;
    }
  }

  // Emit tightly batched merged meshes (frustumCulled = false on all!)
  const pushMerged = (list: THREE.BufferGeometry[], mat: THREE.Material, withColor = false) => {
    const merged = mergeGeoList(list, withColor);
    if (merged) {
      geos.push(merged);
      group.add(noCull(new THREE.Mesh(merged, mat)));
    }
  };
  pushMerged(heritageWalls, anim.heritageWallMat, true);
  pushMerged(modernWalls, anim.modernWallMat, true);
  pushMerged(tileRoofs, tileRoofMat);
  pushMerged(ridgeCaps, ridgeTileMat);
  pushMerged(timberTrims, timberTrimMat);
  pushMerged(whiteTrims, whiteTrimMat);
  pushMerged(lateriteGeos, lateriteMat);
  pushMerged(awningGeos, awningMat, true);
  pushMerged(flatRoofs, flatRoofMat);

  // Emit instanced rooftop details & tropical courtyard foliage
  const pushInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matsArr: THREE.Matrix4[],
    cols?: number[],
  ) => {
    if (matsArr.length === 0) {
      geo.dispose();
      return;
    }
    geos.push(geo);
    const inst = noCull(new THREE.InstancedMesh(geo, mat, matsArr.length));
    const col = new THREE.Color();
    matsArr.forEach((m, i) => {
      inst.setMatrixAt(i, m);
      if (cols) inst.setColorAt(i, col.setHex(cols[i]));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  };

  // Black ribbed Sintex overhead water tanks
  pushInst(buildSintexTankGeo(), sintexMat, sintexMats);

  // Angled blue solar water-heater panels + steel A-frame & horizontal cylinder drum
  if (solarMats.length > 0) {
    const sPanel = new THREE.BoxGeometry(1.75, 0.08, 1.35);
    sPanel.rotateX(0.46);
    sPanel.translate(0, 0.68, 0.2);

    const frameLegL = new THREE.BoxGeometry(0.08, 1.15, 0.08);
    frameLegL.translate(-0.78, 0.56, -0.45);
    const frameLegR = new THREE.BoxGeometry(0.08, 1.15, 0.08);
    frameLegR.translate(0.78, 0.56, -0.45);
    const frontFootL = new THREE.BoxGeometry(0.08, 0.42, 0.08);
    frontFootL.translate(-0.78, 0.2, 0.72);
    const frontFootR = new THREE.BoxGeometry(0.08, 0.42, 0.08);
    frontFootR.translate(0.78, 0.2, 0.72);
    const hotDrum = new THREE.CylinderGeometry(0.24, 0.24, 1.82, 10);
    hotDrum.rotateZ(Math.PI / 2);
    hotDrum.translate(0, 1.24, -0.46);
    const sFrame = mergeGeoList([frameLegL, frameLegR, frontFootL, frontFootR, hotDrum])!;

    pushInst(sPanel, solarPanelMat, solarMats);
    pushInst(sFrame, steelMat, solarMats);
  }

  // Split-AC condenser boxes mounted along apartment & commercial walls
  pushInst(new THREE.BoxGeometry(0.76, 0.52, 0.34), acMat, acMats);

  // Lush bougainvillea bushes & shade rain-tree crowns
  if (bushMats.length > 0) {
    const bGeos = buildBougainvilleaGeos();
    pushInst(bGeos.leaf, bushLeafMat, bushMats);
    pushInst(bGeos.bloom, bushBloomMat, bushMats, bushCols);
  }
  if (treeMats.length > 0) {
    pushInst(buildRainTreeTrunkGeo(), treeTrunkMat, treeMats);
    pushInst(buildRainTreeCanopyGeo(), treeCanopyMat, treeMats, treeCols);
  }
}

/* -------------------------------------------------------------------------- */
/*  3. Goan Beaches: Miramar, Calangute, Baga, Palolem                        */
/* -------------------------------------------------------------------------- */

interface BeachAnchor {
  name: string;
  lat: number;
  lon: number;
  /** Direction facing the Arabian Sea in degrees (0=N, 270=W) */
  seaFacingDeg: number;
  spreadM: number;
  shacks: number;
  umbrellas: number;
  towers: number;
  canoes: number;
}

const BEACHES: BeachAnchor[] = [
  { name: 'Miramar', lat: 15.4796, lon: 73.8062, seaFacingDeg: 256, spreadM: 320, shacks: 3, umbrellas: 12, towers: 2, canoes: 3 },
  { name: 'Calangute', lat: 15.5424, lon: 73.7551, seaFacingDeg: 252, spreadM: 420, shacks: 5, umbrellas: 14, towers: 2, canoes: 3 },
  { name: 'Baga', lat: 15.5575, lon: 73.7501, seaFacingDeg: 262, spreadM: 340, shacks: 4, umbrellas: 12, towers: 1, canoes: 3 },
  { name: 'Palolem', lat: 15.0087, lon: 74.0203, seaFacingDeg: 245, spreadM: 340, shacks: 4, umbrellas: 10, towers: 1, canoes: 2 },
];

function buildGoanBeaches(
  group: THREE.Group,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  getElevationM: (lat: number, lon: number) => number,
  _loader: THREE.TextureLoader,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
  texs: THREE.Texture[],
  anim: Pick<AnimatedRefs, 'shackFairyMat'>,
): Array<{ id: string; obj: THREE.Group; x: number; z: number }> {
  const woodTex = makeWoodTextures();
  const thatchTex = makeThatchTex();
  const umbTex = makeUmbrellaStripeTex();
  texs.push(woodTex.map, woodTex.normalMap, woodTex.roughnessMap, thatchTex, umbTex);

  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex.map,
    normalMap: woodTex.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: woodTex.roughnessMap,
    color: 0xcab090,
    roughness: 0.86,
    metalness: 0.04,
  });

  const thatchMat = new THREE.MeshStandardMaterial({
    map: thatchTex,
    color: 0xe6d4aa,
    roughness: 0.96,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const bambooMat = new THREE.MeshStandardMaterial({
    color: 0x9b8052,
    roughness: 0.85,
    metalness: 0.02,
  });

  const umbrellaMat = new THREE.MeshStandardMaterial({
    map: umbTex,
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const towelMat = new THREE.MeshStandardMaterial({
    color: 0xf4efe4,
    roughness: 0.9,
    metalness: 0.0,
  });

  const guardRedMat = new THREE.MeshStandardMaterial({
    color: 0xd93829,
    roughness: 0.56,
    metalness: 0.08,
  });

  const guardYellowMat = new THREE.MeshStandardMaterial({
    color: 0xf2c12e,
    roughness: 0.52,
    metalness: 0.06,
  });

  const canoeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.05,
  });

  mats.push(woodMat, thatchMat, bambooMat, umbrellaMat, towelMat, guardRedMat, guardYellowMat, canoeMat);

  // Build reusable single-shack merged parts (centered at local deck surface y=0)
  const shackDeck = new THREE.BoxGeometry(7.2, 1.0, 5.4);
  shackDeck.translate(0, -0.15, 0);
  const shackCounter = new THREE.BoxGeometry(4.2, 1.05, 0.75);
  shackCounter.translate(0, 0.88, 1.45);
  const shackBackWall = new THREE.BoxGeometry(6.2, 2.3, 0.25);
  shackBackWall.translate(0, 1.5, -2.15);
  const shackWoodGeo = mergeGeoList([shackDeck, shackCounter, shackBackWall])!;

  const postGeos: THREE.BufferGeometry[] = [];
  for (const [px, pz] of [[-3.1, -2.1], [0, -2.1], [3.1, -2.1], [-3.1, 2.1], [0, 2.1], [3.1, 2.1]]) {
    const post = new THREE.CylinderGeometry(0.11, 0.13, 3.0, 7);
    post.translate(px, 1.8, pz);
    postGeos.push(post);
  }
  const shackPostGeo = mergeGeoList(postGeos)!;

  const shackRoofGeo = new THREE.ConeGeometry(5.55, 2.15, 4);
  shackRoofGeo.rotateY(Math.PI / 4);
  shackRoofGeo.scale(1.04, 1, 0.86);
  shackRoofGeo.translate(0, 4.15, 0);

  const fairyGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const t = -0.9 + (i / 5) * 1.8;
    const bF = new THREE.SphereGeometry(0.11, 6, 5);
    bF.translate(t * 3.5, 3.08, 2.8);
    const bL = new THREE.SphereGeometry(0.1, 6, 5);
    bL.translate(-3.8, 3.08, t * 2.2);
    const bR = new THREE.SphereGeometry(0.1, 6, 5);
    bR.translate(3.8, 3.08, t * 2.2);
    fairyGeos.push(bF, bL, bR);
  }
  const shackFairyGeo = mergeGeoList(fairyGeos)!;

  // Umbrella + Sunbed geometries
  const umbCanopyGeo = new THREE.ConeGeometry(1.55, 0.56, 8);
  umbCanopyGeo.translate(0, 2.15, 0);
  const umbPoleGeo = new THREE.CylinderGeometry(0.045, 0.055, 2.4, 6);
  umbPoleGeo.translate(0, 1.0, 0);

  const bedGeos: THREE.BufferGeometry[] = [];
  const towelGeos: THREE.BufferGeometry[] = [];
  for (const bx of [-0.95, 0.95]) {
    const frame = new THREE.BoxGeometry(0.76, 0.24, 1.95);
    frame.translate(bx, 0.26, 0.4);
    const back = new THREE.BoxGeometry(0.76, 0.14, 0.72);
    back.rotateX(-0.55);
    back.translate(bx, 0.52, -0.35);
    bedGeos.push(frame, back);

    const towel = new THREE.BoxGeometry(0.68, 0.06, 1.45);
    towel.translate(bx, 0.4, 0.52);
    towelGeos.push(towel);
  }
  const sunbedGeo = mergeGeoList(bedGeos)!;
  const towelGeo = mergeGeoList(towelGeos)!;

  // Lifeguard watchtower (Drishti Marine Goa style!)
  const tStilts: THREE.BufferGeometry[] = [];
  for (const [sx, sz] of [[-1.0, -1.0], [1.0, -1.0], [-1.0, 1.0], [1.0, 1.0]]) {
    const st = new THREE.BoxGeometry(0.16, 4.2, 0.16);
    st.translate(sx, 1.5, sz);
    tStilts.push(st);
  }
  const deck = new THREE.BoxGeometry(2.5, 0.2, 2.5);
  deck.translate(0, 3.05, 0);
  const ladderL = new THREE.BoxGeometry(0.1, 3.6, 0.1);
  ladderL.rotateX(0.32);
  ladderL.translate(-0.35, 1.5, -1.45);
  const ladderR = new THREE.BoxGeometry(0.1, 3.6, 0.1);
  ladderR.rotateX(0.32);
  ladderR.translate(0.35, 1.5, -1.45);
  const towerWoodGeo = mergeGeoList([...tStilts, deck, ladderL, ladderR])!;

  const rRailF = new THREE.BoxGeometry(2.5, 0.9, 0.1);
  rRailF.translate(0, 3.6, 1.18);
  const rRailL = new THREE.BoxGeometry(0.1, 0.9, 2.4);
  rRailL.translate(-1.18, 3.6, 0);
  const rRailR = new THREE.BoxGeometry(0.1, 0.9, 2.4);
  rRailR.translate(1.18, 3.6, 0);
  const towerYellowGeo = mergeGeoList([rRailF, rRailL, rRailR])!;

  const rPostGeos: THREE.BufferGeometry[] = [];
  for (const [sx, sz] of [[-1.08, -1.08], [1.08, -1.08], [-1.08, 1.08], [1.08, 1.08]]) {
    const rp = new THREE.BoxGeometry(0.11, 2.1, 0.11);
    rp.translate(sx, 4.25, sz);
    rPostGeos.push(rp);
  }
  const rRoof = new THREE.BoxGeometry(3.0, 0.18, 3.1);
  rRoof.rotateX(0.14);
  rRoof.translate(0, 5.38, 0.1);
  const towerRedGeo = mergeGeoList([...rPostGeos, rRoof])!;

  // Traditional Goan fishing outrigger canoe
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, -3.4);
  hullShape.quadraticCurveTo(0.68, -1.4, 0.72, 0);
  hullShape.quadraticCurveTo(0.68, 1.6, 0, 3.6);
  hullShape.quadraticCurveTo(-0.68, 1.6, -0.72, 0);
  hullShape.quadraticCurveTo(-0.68, -1.4, 0, -3.4);
  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.72, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 1 });
  hullGeo.rotateX(-Math.PI / 2);
  hullGeo.translate(0, -0.1, 0);
  const outrigger = new THREE.CylinderGeometry(0.11, 0.13, 4.2, 6);
  outrigger.rotateX(Math.PI / 2);
  outrigger.translate(2.05, 0.18, 0);
  const beam1 = new THREE.CylinderGeometry(0.05, 0.05, 2.25, 5);
  beam1.rotateZ(Math.PI / 2);
  beam1.translate(1.05, 0.42, -1.1);
  const beam2 = new THREE.CylinderGeometry(0.05, 0.05, 2.25, 5);
  beam2.rotateZ(Math.PI / 2);
  beam2.translate(1.05, 0.42, 1.1);
  const canoeGeo = mergeGeoList([hullGeo, outrigger, beam1, beam2])!;

  geos.push(
    shackWoodGeo, shackPostGeo, shackRoofGeo, shackFairyGeo,
    umbCanopyGeo, umbPoleGeo, sunbedGeo, towelGeo,
    towerWoodGeo, towerYellowGeo, towerRedGeo, canoeGeo,
  );

  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const beachZones: Array<{ id: string; obj: THREE.Group; x: number; z: number }> = [];
  let seed = 1;
  for (const beach of BEACHES) {
    const shackMatrices: THREE.Matrix4[] = [];
    const umbMatrices: THREE.Matrix4[] = [];
    const umbColors: number[] = [];
    const towerMatrices: THREE.Matrix4[] = [];
    const canoeMatrices: THREE.Matrix4[] = [];
    const canoeColors: number[] = [];

    const beachGroup = new THREE.Group();
    beachGroup.name = `zone-beach-${beach.name.toLowerCase()}`;

    const center = loc.toLocal(beach.lon, beach.lat);
    const seaRad = THREE.MathUtils.degToRad(beach.seaFacingDeg);
    const seaX = Math.sin(seaRad);
    const seaZ = Math.cos(seaRad);
    // Shoreline tangent perpendicular to sea-facing vector
    const alongX = -seaZ;
    const alongZ = seaX;

    const toLatLon = (lx: number, lz: number) => ({
      lat: beach.lat + (lz - center.z) / 110650,
      lon: beach.lon + (lx - center.x) / 107271.9,
    });

    // Shacks tucked back from water edge
    for (let i = 0; i < beach.shacks; i++) {
      seed++;
      const frac = beach.shacks === 1 ? 0 : i / (beach.shacks - 1) - 0.5;
      const lx = center.x + alongX * frac * beach.spreadM - seaX * 26;
      const lz = center.z + alongZ * frac * beach.spreadM - seaZ * 26;
      const ll = toLatLon(lx, lz);
      const y = Math.max(0.55, getElevationM(ll.lat, ll.lon));
      tmpQuat.setFromAxisAngle(up, seaRad + (hashSeed(seed) - 0.5) * 0.14);
      tmpPos.set(lx, y, lz);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      shackMatrices.push(tmpMat.clone());
    }

    // Umbrella + twin wooden sunbed pairs along mid-beach
    for (let i = 0; i < beach.umbrellas; i++) {
      seed++;
      const frac = i / Math.max(1, beach.umbrellas - 1) - 0.5;
      const row = i % 2 === 0 ? 4 : -6;
      const lx = center.x + alongX * frac * beach.spreadM * 0.92 + seaX * row;
      const lz = center.z + alongZ * frac * beach.spreadM * 0.92 + seaZ * row;
      const ll = toLatLon(lx, lz);
      const y = Math.max(0.42, getElevationM(ll.lat, ll.lon));
      tmpQuat.setFromAxisAngle(up, seaRad + (hashSeed(seed * 2) - 0.5) * 0.25);
      tmpPos.set(lx, y, lz);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      umbMatrices.push(tmpMat.clone());
      umbColors.push(UMBRELLA_PALETTE[i % UMBRELLA_PALETTE.length]);
    }

    // Red/Yellow Drishti lifeguard watchtowers
    for (let i = 0; i < beach.towers; i++) {
      seed++;
      const frac = beach.towers === 1 ? 0.15 : i === 0 ? -0.34 : 0.34;
      const lx = center.x + alongX * frac * beach.spreadM + seaX * 8;
      const lz = center.z + alongZ * frac * beach.spreadM + seaZ * 8;
      const ll = toLatLon(lx, lz);
      const y = Math.max(0.45, getElevationM(ll.lat, ll.lon));
      tmpQuat.setFromAxisAngle(up, seaRad);
      tmpPos.set(lx, y, lz);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      towerMatrices.push(tmpMat.clone());
    }

    // Traditional fishing outrigger canoes drawn up near surf line
    const cPalette = [0x225d94, 0xc24833, 0x2f7d59, 0xefeae0];
    for (let i = 0; i < beach.canoes; i++) {
      seed++;
      const frac = beach.canoes === 1 ? 0 : i / (beach.canoes - 1) - 0.5;
      const lx = center.x + alongX * (frac * beach.spreadM * 0.7 + 16) + seaX * 19;
      const lz = center.z + alongZ * (frac * beach.spreadM * 0.7 + 16) + seaZ * 19;
      const ll = toLatLon(lx, lz);
      const y = Math.max(0.32, getElevationM(ll.lat, ll.lon));
      tmpQuat.setFromAxisAngle(up, seaRad + (hashSeed(seed * 4) - 0.5) * 0.45);
      tmpPos.set(lx, y, lz);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      canoeMatrices.push(tmpMat.clone());
      canoeColors.push(cPalette[(i + seed) % cPalette.length]);
    }

    const addInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      matsArr: THREE.Matrix4[],
      cols?: number[],
    ) => {
      if (matsArr.length === 0) return;
      const inst = noCull(new THREE.InstancedMesh(geo, mat, matsArr.length));
      const col = new THREE.Color();
      matsArr.forEach((m, i) => {
        inst.setMatrixAt(i, m);
        if (cols) inst.setColorAt(i, col.setHex(cols[i]));
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      beachGroup.add(inst);
    };

    addInst(shackWoodGeo, woodMat, shackMatrices);
    addInst(shackPostGeo, bambooMat, shackMatrices);
    addInst(shackRoofGeo, thatchMat, shackMatrices);
    addInst(shackFairyGeo, anim.shackFairyMat, shackMatrices);

    addInst(umbCanopyGeo, umbrellaMat, umbMatrices, umbColors);
    addInst(umbPoleGeo, bambooMat, umbMatrices);
    addInst(sunbedGeo, woodMat, umbMatrices);
    addInst(towelGeo, towelMat, umbMatrices);

    addInst(towerWoodGeo, woodMat, towerMatrices);
    addInst(towerYellowGeo, guardYellowMat, towerMatrices);
    addInst(towerRedGeo, guardRedMat, towerMatrices);

    addInst(canoeGeo, canoeMat, canoeMatrices, canoeColors);

    group.add(beachGroup);
    beachZones.push({
      id: `beach-${beach.name.toLowerCase()}`,
      obj: beachGroup,
      x: center.x,
      z: center.z,
    });
  }

  return beachZones;
}

/* -------------------------------------------------------------------------- */
/*  4. Iconic Extras: Chapora Fort & Mormugao / Vasco Port                    */
/* -------------------------------------------------------------------------- */

function buildChaporaFort(
  group: THREE.Group,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  getElevationM: (lat: number, lon: number) => number,
  loader: THREE.TextureLoader,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
  texs: THREE.Texture[],
): void {
  const lat = 15.6063;
  const lon = 73.7365;
  const center = loc.toLocal(lon, lat);
  const gy = getElevationM(lat, lon);

  const lateriteFallback = makeLateriteFallbackTex();
  const pavingFallback = makePavingFallbackTex();
  texs.push(lateriteFallback, pavingFallback);

  const latMat = new THREE.MeshStandardMaterial({
    map: lateriteFallback,
    color: 0xc27054,
    roughness: 0.94,
    metalness: 0.03,
  });
  loadPbrSet(loader, 'laterite', latMat, texs, 1, 1, 1.0);

  const courtMat = new THREE.MeshStandardMaterial({
    map: pavingFallback,
    color: 0x9c826e,
    roughness: 0.92,
    metalness: 0.02,
  });
  loadPbrSet(loader, 'paving', courtMat, texs, 1, 1, 0.7);
  mats.push(latMat, courtMat);

  const fortGroup = new THREE.Group();
  fortGroup.name = 'chapora-fort';
  fortGroup.position.set(center.x, gy, center.z);

  // Iconic irregular coastal bastion polygon overlooking Vagator beach & Chapora mouth
  const rim: Array<[number, number]> = [
    [-26, 22],
    [12, 28],
    [34, 14],
    [28, -22],
    [-4, -30],
    [-32, -16],
    [-38, 6],
  ];

  const latPieces: THREE.BufferGeometry[] = [];
  const wallH = 7.4;
  const skirtDepth = 9.0; // anchors securely on steep Vagator cliff!
  for (let i = 0; i < rim.length; i++) {
    const [ax, az] = rim[i];
    const [bx, bz] = rim[(i + 1) % rim.length];
    const len = Math.hypot(bx - ax, bz - az);
    const yaw = Math.atan2(bx - ax, bz - az);
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;

    const wall = new THREE.BoxGeometry(3.4, wallH + skirtDepth, len + 2.8);
    wall.rotateY(yaw);
    wall.translate(mx, (wallH - skirtDepth) * 0.5, mz);
    applyBoxUVs(wall, 5.5);
    latPieces.push(wall);

    // Merlons / crenellations along top walkway
    const merlonCount = Math.max(2, Math.floor(len / 4.2));
    for (let k = 0; k < merlonCount; k++) {
      const t = (k + 0.5) / merlonCount;
      const m = new THREE.BoxGeometry(1.4, 1.35, 1.7);
      m.rotateY(yaw);
      m.translate(ax + (bx - ax) * t, wallH + 0.65, az + (bz - az) * t);
      applyBoxUVs(m, 3.0);
      latPieces.push(m);
    }

    // Rounded bastion turret at each vertex (prominent Dil Chahta Hai lookout!)
    const turret = new THREE.CylinderGeometry(i === 6 || i === 0 ? 5.6 : 4.2, 6.2, wallH + skirtDepth + 1.0, 12);
    turret.translate(ax, (wallH + 1.0 - skirtDepth) * 0.5, az);
    applyBoxUVs(turret, 5.0);
    latPieces.push(turret);
  }

  // Portuguese arched gatehouse recess on eastern inland approach
  const gate = new THREE.BoxGeometry(6.8, 8.8, 5.8);
  gate.translate(31, 4.4 - 2.0, -4);
  applyBoxUVs(gate, 4.5);
  latPieces.push(gate);

  // Inner courtyard paving
  const courtShape = new THREE.Shape();
  courtShape.moveTo(rim[0][0], -rim[0][1]);
  for (let i = 1; i < rim.length; i++) courtShape.lineTo(rim[i][0], -rim[i][1]);
  courtShape.closePath();
  const courtGeo = new THREE.ShapeGeometry(courtShape);
  courtGeo.rotateX(-Math.PI / 2);
  courtGeo.translate(0, 1.2, 0);
  applyBoxUVs(courtGeo, 6.0);

  // Ruined low chapel interior arc walls inside Chapora
  const ruinA = new THREE.BoxGeometry(12, 3.8, 1.4);
  ruinA.rotateY(0.25);
  ruinA.translate(-6, 3.1, 4);
  applyBoxUVs(ruinA, 4.0);
  const ruinB = new THREE.BoxGeometry(1.4, 3.4, 9.5);
  ruinB.rotateY(0.25);
  ruinB.translate(-11.5, 2.9, 1);
  applyBoxUVs(ruinB, 4.0);
  latPieces.push(ruinA, ruinB);

  const mLat = mergeGeoList(latPieces);
  if (mLat) {
    geos.push(mLat);
    fortGroup.add(noCull(new THREE.Mesh(mLat, latMat)));
  }
  geos.push(courtGeo);
  fortGroup.add(noCull(new THREE.Mesh(courtGeo, courtMat)));
  group.add(fortGroup);
}

function buildMormugaoPort(
  group: THREE.Group,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  loader: THREE.TextureLoader,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
  texs: THREE.Texture[],
  anim: Pick<AnimatedRefs, 'portBeaconMat' | 'shipLightMat' | 'shipGroup' | 'shipBaseY'>,
): void {
  const berthLat = 15.4129;
  const berthLon = 73.7992;
  const center = loc.toLocal(berthLon, berthLat);

  const concreteFallback = makeConcreteFallbackTex();
  texs.push(concreteFallback);

  const quayMat = new THREE.MeshStandardMaterial({
    map: concreteFallback,
    color: 0xaab0b6,
    roughness: 0.9,
    metalness: 0.05,
  });
  loadPbrSet(loader, 'concrete', quayMat, texs, 1, 1, 0.7);

  const craneRedMat = new THREE.MeshStandardMaterial({
    color: 0xd94b2e,
    roughness: 0.45,
    metalness: 0.62,
  });
  const craneWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xe6e8ea,
    roughness: 0.42,
    metalness: 0.55,
  });
  const steelDarkMat = new THREE.MeshStandardMaterial({
    color: 0x2f363f,
    roughness: 0.48,
    metalness: 0.78,
  });
  const siloMat = new THREE.MeshStandardMaterial({
    color: 0xd9dee2,
    roughness: 0.42,
    metalness: 0.48,
  });
  const containerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.58,
    metalness: 0.35,
  });
  const hullNavyMat = new THREE.MeshStandardMaterial({
    color: 0x1c2c42,
    roughness: 0.52,
    metalness: 0.38,
  });
  const hullOxideMat = new THREE.MeshStandardMaterial({
    color: 0x872d24,
    roughness: 0.68,
    metalness: 0.25,
  });
  mats.push(quayMat, craneRedMat, craneWhiteMat, steelDarkMat, siloMat, containerMat, hullNavyMat, hullOxideMat);

  const port = new THREE.Group();
  port.name = 'mormugao-port';
  port.position.set(center.x, 0, center.z);

  // Solid concrete harbor quay apron seated deep into Zuari seabed (-5m to +4.2m)
  const quayGeo = new THREE.BoxGeometry(270, 9.2, 108);
  quayGeo.translate(0, -0.4, -38);
  applyBoxUVs(quayGeo, 14.0);
  geos.push(quayGeo);
  port.add(noCull(new THREE.Mesh(quayGeo, quayMat)));

  // 4 Tall Painted Ship-to-Shore Gantry Container Cranes
  const legGeos: THREE.BufferGeometry[] = [];
  const topGeos: THREE.BufferGeometry[] = [];
  const boomGeos: THREE.BufferGeometry[] = [];
  const beaconPos: Array<[number, number, number]> = [];

  for (let i = 0; i < 4; i++) {
    const cx = -96 + i * 64;
    const baseY = 4.2;
    // Four inclined steel gantry legs
    for (const [lx, lz, tilt] of [
      [-6.5, -10, 0.14],
      [6.5, -10, 0.14],
      [-6.5, 10, -0.14],
      [6.5, 10, -0.14],
    ]) {
      const leg = new THREE.BoxGeometry(1.5, 42, 1.5);
      leg.rotateX(tilt);
      leg.translate(cx + lx, baseY + 20.5, lz);
      legGeos.push(leg);
    }
    // Cross tie beams
    for (const hy of [14, 29]) {
      const tie = new THREE.BoxGeometry(14.5, 1.6, 17);
      tie.translate(cx, baseY + hy, 0);
      legGeos.push(tie);
    }
    // Cantilevered horizontal ship-to-shore boom extending out over water (+Z = North!)
    const boom = new THREE.BoxGeometry(4.2, 2.4, 58);
    boom.translate(cx, baseY + 34, 18);
    boomGeos.push(boom);
    // Overhead operator cab
    const cab = new THREE.BoxGeometry(3.4, 2.6, 3.8);
    cab.translate(cx + 2.8, baseY + 31.2, 22);
    topGeos.push(cab);
    // Apex pylon mast
    const mastL = new THREE.BoxGeometry(1.2, 18, 1.2);
    mastL.rotateX(0.32);
    mastL.translate(cx - 3.6, baseY + 46, -2);
    const mastR = new THREE.BoxGeometry(1.2, 18, 1.2);
    mastR.rotateX(0.32);
    mastR.translate(cx + 3.6, baseY + 46, -2);
    topGeos.push(mastL, mastR);
    beaconPos.push([cx, baseY + 55.2, -5.0]);
  }

  const mLegs = mergeGeoList(legGeos);
  if (mLegs) {
    geos.push(mLegs);
    port.add(noCull(new THREE.Mesh(mLegs, craneRedMat)));
  }
  const mTops = mergeGeoList(topGeos);
  if (mTops) {
    geos.push(mTops);
    port.add(noCull(new THREE.Mesh(mTops, craneWhiteMat)));
  }
  const mBooms = mergeGeoList(boomGeos);
  if (mBooms) {
    geos.push(mBooms);
    port.add(noCull(new THREE.Mesh(mBooms, craneRedMat)));
  }

  const bGeo = new THREE.SphereGeometry(0.65, 8, 6);
  geos.push(bGeo);
  for (const [bx, by, bz] of beaconPos) {
    const m = noCull(new THREE.Mesh(bGeo, anim.portBeaconMat));
    m.position.set(bx, by, bz);
    port.add(m);
  }

  // Storage silos / coastal fuel tanks south side of quay
  const siloGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const cyl = new THREE.CylinderGeometry(9.5, 9.5, 19, 16);
    cyl.translate(-86 + i * 24, 4.2 + 9.5, -62);
    const dome = new THREE.SphereGeometry(9.5, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45);
    dome.scale(1, 0.35, 1);
    dome.translate(-86 + i * 24, 4.2 + 19, -62);
    siloGeos.push(cyl, dome);
  }
  const mSilos = mergeGeoList(siloGeos);
  if (mSilos) {
    geos.push(mSilos);
    port.add(noCull(new THREE.Mesh(mSilos, siloMat)));
  }

  // Instanced shipping containers stacked in port yard & aboard moored vessel
  const contGeo = new THREE.BoxGeometry(12.2, 2.7, 2.5);
  geos.push(contGeo);
  const contMats: THREE.Matrix4[] = [];
  const contCols: number[] = [];
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpP = new THREE.Vector3();
  const tmpS = new THREE.Vector3(1, 1, 1);

  for (let bay = 0; bay < 6; bay++) {
    for (let row = 0; row < 4; row++) {
      const stackH = 1 + Math.floor(hashSeed(bay * 7 + row * 13) * 3.2);
      for (let tier = 0; tier < stackH; tier++) {
        tmpP.set(22 + bay * 15, 4.2 + 1.35 + tier * 2.72, -48 - row * 4.2);
        tmpM.compose(tmpP, tmpQ, tmpS);
        contMats.push(tmpM.clone());
        contCols.push(CONTAINER_PALETTE[(bay * 5 + row * 3 + tier) % CONTAINER_PALETTE.length]);
      }
    }
  }
  if (contMats.length > 0) {
    const inst = noCull(new THREE.InstancedMesh(contGeo, containerMat, contMats.length));
    const col = new THREE.Color();
    contMats.forEach((m, i) => {
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, col.setHex(contCols[i]));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    port.add(inst);
  }

  // Moored 116m Cargo Container Ship sitting on water alongside quay (+Z side = Zuari mouth)
  const ship = anim.shipGroup;
  ship.position.set(16, anim.shipBaseY, 34);

  const hullShape = new THREE.Shape();
  hullShape.moveTo(-58, -9.5);
  hullShape.lineTo(42, -9.5);
  hullShape.quadraticCurveTo(58, -6.5, 62, 0);
  hullShape.quadraticCurveTo(58, 6.5, 42, 9.5);
  hullShape.lineTo(-58, 9.5);
  hullShape.closePath();

  const lowerHull = new THREE.ExtrudeGeometry(hullShape, { depth: 4.4, bevelEnabled: false });
  lowerHull.rotateX(-Math.PI / 2);
  lowerHull.translate(0, -1.8, 0);
  const upperHull = new THREE.ExtrudeGeometry(hullShape, { depth: 7.4, bevelEnabled: false });
  upperHull.rotateX(-Math.PI / 2);
  upperHull.translate(0, 2.6, 0);
  geos.push(lowerHull, upperHull);
  ship.add(noCull(new THREE.Mesh(lowerHull, hullOxideMat)));
  ship.add(noCull(new THREE.Mesh(upperHull, hullNavyMat)));

  // Aft bridge superstructure + funnel + illuminated bridge deck windows
  const aftBlock = new THREE.BoxGeometry(16, 17, 16);
  aftBlock.translate(-42, 18.5, 0);
  const bridgeWing = new THREE.BoxGeometry(8, 3.2, 22);
  bridgeWing.translate(-40, 25.5, 0);
  const funnel = new THREE.CylinderGeometry(2.6, 3.1, 7.5, 10);
  funnel.translate(-47, 29.5, 0);
  const mAft = mergeGeoList([aftBlock, bridgeWing])!;
  geos.push(mAft, funnel);
  ship.add(noCull(new THREE.Mesh(mAft, craneWhiteMat)));
  ship.add(noCull(new THREE.Mesh(funnel, craneRedMat)));

  const bridgeGlow = new THREE.BoxGeometry(8.2, 1.3, 18);
  bridgeGlow.translate(-39.6, 25.8, 0);
  geos.push(bridgeGlow);
  ship.add(noCull(new THREE.Mesh(bridgeGlow, anim.shipLightMat)));

  // Containers loaded on ship deck
  const shipContMats: THREE.Matrix4[] = [];
  const shipContCols: number[] = [];
  for (let bx = 0; bx < 5; bx++) {
    for (let rz = 0; rz < 4; rz++) {
      const tiers = 2 + Math.floor(hashSeed(bx * 11 + rz * 19) * 2);
      for (let t = 0; t < tiers; t++) {
        tmpP.set(-22 + bx * 14.5, 11.4 + t * 2.72, -5.8 + rz * 3.85);
        tmpM.compose(tmpP, tmpQ, tmpS);
        shipContMats.push(tmpM.clone());
        shipContCols.push(CONTAINER_PALETTE[(bx * 3 + rz * 7 + t) % CONTAINER_PALETTE.length]);
      }
    }
  }
  const shipContInst = noCull(new THREE.InstancedMesh(contGeo, containerMat, shipContMats.length));
  const sc = new THREE.Color();
  shipContMats.forEach((m, i) => {
    shipContInst.setMatrixAt(i, m);
    shipContInst.setColorAt(i, sc.setHex(shipContCols[i]));
  });
  shipContInst.instanceMatrix.needsUpdate = true;
  if (shipContInst.instanceColor) shipContInst.instanceColor.needsUpdate = true;
  ship.add(shipContInst);

  port.add(ship);
  group.add(port);
}

/* -------------------------------------------------------------------------- */
/*  Public Loader Entrypoint                                                  */
/* -------------------------------------------------------------------------- */

export async function loadGoaDistricts3D(
  getElevationM: (lat: number, lon: number) => number,
  sampleBridgeDeckHeight?: (lat: number, lon: number) => number | null,
): Promise<GoaDistrictsController> {
  const loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const group = new THREE.Group();
  group.name = 'goa-districts-3d';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const loader = new THREE.TextureLoader();

  // Shared animated materials
  const lampPoolTex = makeLampPoolTex();
  const hFacade = makeHeritageFacadeTextures();
  const mFacade = makeModernFacadeTextures();
  texs.push(lampPoolTex, hFacade.map, hFacade.emissiveMap, mFacade.map, mFacade.emissiveMap);

  const anim: AnimatedRefs = {
    lampGlowMat: new THREE.MeshStandardMaterial({
      color: 0xfff5d1,
      emissive: 0xffbe54,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    }),
    lampPoolMat: new THREE.MeshBasicMaterial({
      map: lampPoolTex,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
    heritageWallMat: new THREE.MeshStandardMaterial({
      map: hFacade.map,
      emissive: 0xffc66e,
      emissiveMap: hFacade.emissiveMap,
      emissiveIntensity: 0.45,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.03,
    }),
    modernWallMat: new THREE.MeshStandardMaterial({
      map: mFacade.map,
      emissive: 0xffd085,
      emissiveMap: mFacade.emissiveMap,
      emissiveIntensity: 0.42,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.06,
    }),
    shackFairyMat: new THREE.MeshStandardMaterial({
      color: 0xfff2c9,
      emissive: 0xffb347,
      emissiveIntensity: 1.1,
      roughness: 0.3,
    }),
    portBeaconMat: new THREE.MeshStandardMaterial({
      color: 0xff4040,
      emissive: 0xff2211,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    }),
    shipLightMat: new THREE.MeshStandardMaterial({
      color: 0xfff0c4,
      emissive: 0xffbe5e,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    }),
    shipGroup: new THREE.Group(),
    shipBaseY: 0.22,
    poolMeshes: [],
  };
  anim.shipGroup.name = 'mormugao-cargo-ship';
  mats.push(
    anim.lampGlowMat,
    anim.lampPoolMat,
    anim.heritageWallMat,
    anim.modernWallMat,
    anim.shackFairyMat,
    anim.portBeaconMat,
    anim.shipLightMat,
  );

  // Subtle plaster PBR normal/roughness on building walls while preserving crisp facade maps!
  loadPbrSet(loader, 'plaster', anim.heritageWallMat, texs, 2, 2, 0.45, true);
  loadPbrSet(loader, 'plaster', anim.modernWallMat, texs, 2, 2, 0.35, true);

  // Load real road data & metadata in parallel
  let meta: GoaMeta | null = null;
  let roads: MajorRoad[] = [];
  try {
    const [mRes, rRes] = await Promise.all([
      fetch('/data/goa-meta.json'),
      fetch('/data/goa-roads-major.json'),
    ]);
    if (mRes.ok) meta = (await mRes.json()) as GoaMeta;
    if (rRes.ok) roads = (await rRes.json()) as MajorRoad[];
  } catch (err) {
    console.warn('goaDistricts3D road load fallback:', err);
  }

  const zones: DistrictZone[] = [];
  const registerZone = (
    id: string,
    obj: THREE.Group,
    lat: number,
    lon: number,
    showR: number,
    hideR: number,
    minZoom: number,
    hideZoom: number,
  ): DistrictZone => {
    const p = loc.toLocal(lon, lat);
    const z: DistrictZone = { id, obj, x: p.x, z: p.z, showR, hideR, minZoom, hideZoom, active: true };
    zones.push(z);
    return z;
  };

  const waterfrontGroup = new THREE.Group();
  waterfrontGroup.name = 'zone-panaji-waterfront';
  group.add(waterfrontGroup);

  let roadSegs: RoadSegment2D[] = [];
  if (meta && roads.length > 0) {
    roadSegs = buildPanajiWaterfrontCorridor(
      waterfrontGroup,
      meta,
      roads,
      loc,
      getElevationM,
      sampleBridgeDeckHeight,
      loader,
      geos,
      mats,
      texs,
      anim,
    );
    registerZone('waterfront', waterfrontGroup, 15.4995, 73.8295, 6500, 8500, 11.0, 10.2);
  }

  const panajiGroup = new THREE.Group();
  panajiGroup.name = 'zone-panaji-buildings';
  group.add(panajiGroup);
  await buildPanajiArchitecture(
    panajiGroup,
    loc,
    roadSegs,
    getElevationM,
    loader,
    geos,
    mats,
    texs,
    anim,
  );
  registerZone('panaji', panajiGroup, 15.4945, 73.8290, 6500, 8500, 11.2, 10.4);

  const beachZones = buildGoanBeaches(group, loc, getElevationM, loader, geos, mats, texs, anim);
  for (const bz of beachZones) {
    zones.push({
      id: bz.id,
      obj: bz.obj,
      x: bz.x,
      z: bz.z,
      showR: 6000,
      hideR: 8000,
      minZoom: 11.4,
      hideZoom: 10.6,
      active: true,
    });
  }

  const chaporaGroup = new THREE.Group();
  chaporaGroup.name = 'zone-chapora-fort';
  group.add(chaporaGroup);
  buildChaporaFort(chaporaGroup, loc, getElevationM, loader, geos, mats, texs);
  registerZone('chapora-fort', chaporaGroup, 15.6063, 73.7365, 11000, 13500, 10.8, 10.0);

  const mormugaoGroup = new THREE.Group();
  mormugaoGroup.name = 'zone-mormugao-port';
  group.add(mormugaoGroup);
  buildMormugaoPort(mormugaoGroup, loc, loader, geos, mats, texs, anim);
  const mormugaoZone = registerZone(
    'mormugao-port',
    mormugaoGroup,
    15.4129,
    73.7992,
    12000,
    14500,
    10.6,
    9.9,
  );

  let lastTod: TimeOfDay | null = null;

  const update = (
    elapsed: number,
    tod: TimeOfDay,
    playerWorldX: number,
    playerWorldZ: number,
    camZoom?: number,
    isVectorMode = false,
  ): void => {
    // Gate Panaji phototextured buildings & corridor cleanly in Vector mode (zero Z-fighting with buildings-3d-vector)
    if (isVectorMode) {
      group.visible = false;
      return;
    }

    group.visible = true;

    const camX = Number.isFinite(playerWorldX) ? playerWorldX : 0;
    const camZ = Number.isFinite(playerWorldZ) ? playerWorldZ : 0;
    const hasZoom = typeof camZoom === 'number' && Number.isFinite(camZoom);

    let anyActive = false;
    for (const z of zones) {
      const dist = Math.hypot(camX - z.x, camZ - z.z);
      const canShow = dist <= z.showR && (!hasZoom || camZoom >= z.minZoom);
      const shouldHide = dist > z.hideR || (hasZoom && camZoom < z.hideZoom);
      if (z.active && shouldHide) z.active = false;
      else if (!z.active && canShow) z.active = true;
      z.obj.visible = z.active;
      if (z.active) anyActive = true;
    }

    if (!anyActive) return;

    if (tod !== lastTod) {
      lastTod = tod;
      const isNight = tod === 'night';
      const isSunset = tod === 'sunset';
      const isDawn = tod === 'dawn';

      anim.lampGlowMat.emissiveIntensity = isNight ? 3.2 : isSunset ? 1.85 : isDawn ? 1.35 : 0.1;
      const poolOpacity = isNight ? 0.56 : isSunset ? 0.34 : isDawn ? 0.22 : 0.0;
      anim.lampPoolMat.opacity = poolOpacity;
      for (const pm of anim.poolMeshes) pm.visible = poolOpacity > 0.01;

      anim.heritageWallMat.emissiveIntensity = isNight ? 1.15 : isSunset ? 0.48 : isDawn ? 0.25 : 0.02;
      anim.modernWallMat.emissiveIntensity = isNight ? 1.05 : isSunset ? 0.42 : isDawn ? 0.22 : 0.02;
      anim.shackFairyMat.emissiveIntensity = isNight ? 2.6 : isSunset ? 1.45 : isDawn ? 0.85 : 0.1;
      anim.shipLightMat.emissiveIntensity = isNight ? 2.1 : isSunset ? 0.95 : isDawn ? 0.65 : 0.08;
    }

    // Skip harbor cargo ship & beacon animation when Mormugao zone is culled
    if (mormugaoZone.active) {
      anim.shipGroup.position.y = anim.shipBaseY + Math.sin(elapsed * 0.55) * 0.16;
      anim.shipGroup.rotation.x = Math.sin(elapsed * 0.38) * 0.008;
      anim.portBeaconMat.emissiveIntensity =
        (tod === 'night' ? 2.4 : 1.1) * (0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * 2.8), 2));
    }
  };

  const dispose = (): void => {
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of texs) t.dispose();
    group.clear();
  };

  return { group, update, dispose };
}
