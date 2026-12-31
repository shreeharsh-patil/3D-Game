import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { VehicleId } from '../types/goa';

export type VehicleSmokeKind = 'tire' | 'sand' | 'exhaust';

export interface VehicleRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelSteer: THREE.Object3D[];
  headlights: THREE.SpotLight[];
  headlightMats: THREE.MeshStandardMaterial[];
  brakeLights: THREE.MeshStandardMaterial;
  headlightBeamMat?: THREE.MeshBasicMaterial;
  headlightPoolMat?: THREE.MeshBasicMaterial;
  headlightFlareMat?: THREE.MeshBasicMaterial;
  taillightGlowMat?: THREE.MeshBasicMaterial;
  headlightBeams?: THREE.Group;
  taillightGlows?: THREE.Group;
  contactShadowGroup?: THREE.Group;
  /** Exhaust mouth positions in `rig.root` local space (pass through `rig.root.localToWorld`). */
  exhaustTips?: THREE.Vector3[];
  wheelRadius: number;
  wheelSpinSign: number;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  boostMult: number;
  rideHeight: number;
  isRealGlb?: boolean;
}

export interface VehicleFxSystem {
  group: THREE.Group;
  emitSmoke: (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    kind: VehicleSmokeKind,
  ) => void;
  addSkidMark: (
    x: number,
    y: number,
    z: number,
    yaw: number,
    width: number,
    opacity: number,
  ) => void;
  update: (dt: number) => void;
  dispose: () => void;
}

const FERRARI_GLB_URL = '/models/ferrari.glb';
let cachedFerrariPromise: Promise<THREE.Group> | null = null;
let sharedDracoLoader: DRACOLoader | null = null;

// Cached lightweight procedural PBR & lighting textures (created once per session)
let cachedFlakeRoughTex: THREE.CanvasTexture | null = null;
let cachedCarbonBumpTex: THREE.CanvasTexture | null = null;
let cachedCarbonRoughTex: THREE.CanvasTexture | null = null;
let cachedBeamRibbonTex: THREE.CanvasTexture | null = null;
let cachedHeadlightPoolTex: THREE.CanvasTexture | null = null;
let cachedHeadlightFlareTex: THREE.CanvasTexture | null = null;
let cachedTaillightFlareTex: THREE.CanvasTexture | null = null;
let cachedChassisOuterShadowTex: THREE.CanvasTexture | null = null;
let cachedChassisCoreShadowTex: THREE.CanvasTexture | null = null;
let cachedTirePatchShadowTex: THREE.CanvasTexture | null = null;
let cachedSmokePuffTex: THREE.CanvasTexture | null = null;
let cachedExhaustFlashTex: THREE.CanvasTexture | null = null;
let cachedSkidMarkTex: THREE.CanvasTexture | null = null;
let cachedGaugeTex: THREE.CanvasTexture | null = null;
let cachedSpareCoverTex: THREE.CanvasTexture | null = null;
let cachedSurfboardTex: THREE.CanvasTexture | null = null;
const cachedPlateTextures = new Map<string, THREE.CanvasTexture>();

function getDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath('/draco/');
    sharedDracoLoader.preload();
  }
  return sharedDracoLoader;
}

function loadFerrariTemplate(): Promise<THREE.Group> {
  if (!cachedFerrariPromise) {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    cachedFerrariPromise = new Promise<THREE.Group>((resolve, reject) => {
      loader.load(
        FERRARI_GLB_URL,
        (gltf) => {
          resolve(gltf.scene as THREE.Group);
        },
        undefined,
        (err) => {
          cachedFerrariPromise = null;
          reject(err);
        },
      );
    });
  }
  return cachedFerrariPromise;
}

function getMetallicFlakeRoughnessMap(): THREE.CanvasTexture {
  if (cachedFlakeRoughTex) return cachedFlakeRoughTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    // Micro metallic flake modulation centered ~0.22 roughness (56/255) beneath smooth clearcoat
    const spark = rand() > 0.92 ? 26 : 0;
    const v = Math.min(255, Math.max(0, Math.round(48 + rand() * 20 + spark)));
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  cachedFlakeRoughTex = tex;
  return tex;
}

function getCarbonWeaveMaps(): { bump: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  if (cachedCarbonBumpTex && cachedCarbonRoughTex) {
    return { bump: cachedCarbonBumpTex, rough: cachedCarbonRoughTex };
  }
  const size = 64;
  const cb = document.createElement('canvas');
  cb.width = size;
  cb.height = size;
  const ctxB = cb.getContext('2d')!;
  const cr = document.createElement('canvas');
  cr.width = size;
  cr.height = size;
  const ctxR = cr.getContext('2d')!;
  const step = 8;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const twill = ((x / step + y / step) % 4) < 2;
      ctxB.fillStyle = twill ? '#c8c8c8' : '#3a3a3a';
      ctxB.fillRect(x, y, step, step);
      ctxR.fillStyle = twill ? '#525252' : '#787878';
      ctxR.fillRect(x, y, step, step);
    }
  }
  const bump = new THREE.CanvasTexture(cb);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(18, 18);
  const rough = new THREE.CanvasTexture(cr);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(18, 18);
  cachedCarbonBumpTex = bump;
  cachedCarbonRoughTex = rough;
  return { bump, rough };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Smooth radial-and-axial Gaussian falloff ribbon texture with strict zero-alpha border margins
 * so volumetric headlight beams never exhibit visible polygon or triangle edges.
 */
function getBeamRibbonTexture(): THREE.CanvasTexture {
  if (cachedBeamRibbonTex) return cachedBeamRibbonTex;
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    // v=0 at top of canvas (emitter nose), v=1 at bottom (far tip)
    const v = y / (h - 1);
    const noseRamp = smoothstep(0.0, 0.085, v);
    const tailFade = Math.pow(Math.max(0, 1 - smoothstep(0.02, 0.94, v)), 2.25);
    const axial = noseRamp * tailFade;
    const sigma = 0.085 + v * 0.21;
    for (let x = 0; x < w; x++) {
      const u = Math.abs(x / (w - 1) - 0.5);
      const gaussian = Math.exp(-(u * u) / (2 * sigma * sigma));
      const borderFade = 1 - smoothstep(0.28, 0.45, u);
      const a = Math.min(1, axial * gaussian * borderFade * 0.72);
      const idx = (y * w + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 247;
      img.data[idx + 2] = 224;
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedBeamRibbonTex = tex;
  return tex;
}

function getHeadlightPoolTexture(): THREE.CanvasTexture {
  if (cachedHeadlightPoolTex) return cachedHeadlightPoolTex;
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    // v=0 near bumper, v=1 far down road
    const v = y / (h - 1);
    const lenFade = smoothstep(0.0, 0.12, v) * Math.pow(Math.max(0, 1 - smoothstep(0.04, 0.95, v)), 1.9);
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1) - 0.5;
      const au = Math.abs(u);
      // Dual overlapping headlamp throw hotspots widening smoothly forward
      const sep = 0.11 + v * 0.095;
      const spread = 0.068 + v * 0.145;
      const d1 = u - sep;
      const d2 = u + sep;
      const dual =
        Math.exp(-(d1 * d1) / (2 * spread * spread)) +
        Math.exp(-(d2 * d2) / (2 * spread * spread));
      const borderFade = 1 - smoothstep(0.3, 0.46, au);
      const a = Math.min(1, dual * 0.56 * lenFade * borderFade);
      const idx = (y * w + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 244;
      img.data[idx + 2] = 212;
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedHeadlightPoolTex = tex;
  return tex;
}

/** Soft circular radial lens-flare sprite texture with a whisper of horizontal anamorphic bloom. */
function getHeadlightFlareTexture(): THREE.CanvasTexture {
  if (cachedHeadlightFlareTex) return cachedHeadlightFlareTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const dy = (y / (size - 1) - 0.5) * 2;
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1) - 0.5) * 2;
      const r2 = dx * dx + dy * dy;
      const core = Math.exp(-r2 / 0.032);
      const halo = Math.exp(-r2 / 0.22) * 0.52;
      const streak = Math.exp(-(dx * dx) / 0.26 - (dy * dy) / 0.008) * 0.34;
      const edge = 1 - smoothstep(0.72, 0.96, Math.sqrt(r2));
      const a = Math.min(1, (core + halo + streak) * edge);
      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = Math.round(248 - halo * 10);
      img.data[idx + 2] = Math.round(230 - halo * 28);
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedHeadlightFlareTex = tex;
  return tex;
}

function getTaillightFlareTexture(): THREE.CanvasTexture {
  if (cachedTaillightFlareTex) return cachedTaillightFlareTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const dy = (y / (size - 1) - 0.5) * 2;
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1) - 0.5) * 2;
      const r = Math.sqrt(dx * dx + dy * dy);
      const r2 = dx * dx + dy * dy;
      const core = Math.exp(-r2 / 0.045);
      const halo = Math.exp(-r2 / 0.26) * 0.62;
      const streak = Math.exp(-(dx * dx) / 0.28 - (dy * dy) / 0.015) * 0.24;
      const edge = 1 - smoothstep(0.7, 0.96, r);
      const a = Math.min(1, (core + halo + streak) * edge);
      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = Math.round(core * 155 + halo * 28);
      img.data[idx + 2] = Math.round(core * 145 + halo * 24);
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedTaillightFlareTex = tex;
  return tex;
}

/**
 * Rounded-rectangle signed distance field falloff texture for realistic soft ambient occlusion
 * skirts under vehicle bumpers, sills, and floorpans.
 */
function buildRoundedRectShadowTex(
  halfW: number,
  halfH: number,
  radius: number,
  softness: number,
  maxAlpha: number,
): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const py = y / (h - 1) - 0.5;
    for (let x = 0; x < w; x++) {
      const px = x / (w - 1) - 0.5;
      const qx = Math.abs(px) - (halfW - radius);
      const qy = Math.abs(py) - (halfH - radius);
      const outX = Math.max(qx, 0);
      const outY = Math.max(qy, 0);
      const dist = Math.sqrt(outX * outX + outY * outY) + Math.min(Math.max(qx, qy), 0) - radius;
      const falloff = 1 - smoothstep(-0.02, softness, dist);
      // Slight elliptical fade near outer canvas border to guarantee zero clipping line
      const border = (1 - smoothstep(0.41, 0.495, Math.abs(px))) * (1 - smoothstep(0.42, 0.495, Math.abs(py)));
      const a = Math.max(0, Math.min(1, falloff * falloff * border * maxAlpha));
      const idx = (y * w + x) * 4;
      img.data[idx] = 6;
      img.data[idx + 1] = 8;
      img.data[idx + 2] = 12;
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

function getChassisOuterShadowTexture(): THREE.CanvasTexture {
  if (!cachedChassisOuterShadowTex) {
    cachedChassisOuterShadowTex = buildRoundedRectShadowTex(0.28, 0.34, 0.12, 0.19, 0.54);
  }
  return cachedChassisOuterShadowTex;
}

function getChassisCoreShadowTexture(): THREE.CanvasTexture {
  if (!cachedChassisCoreShadowTex) {
    cachedChassisCoreShadowTex = buildRoundedRectShadowTex(0.30, 0.37, 0.11, 0.11, 0.68);
  }
  return cachedChassisCoreShadowTex;
}

function getTirePatchShadowTexture(): THREE.CanvasTexture {
  if (cachedTirePatchShadowTex) return cachedTirePatchShadowTex;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(4, 6, 10, 0.88)');
  grad.addColorStop(0.45, 'rgba(6, 8, 12, 0.58)');
  grad.addColorStop(0.78, 'rgba(6, 8, 12, 0.16)');
  grad.addColorStop(1, 'rgba(6, 8, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  cachedTirePatchShadowTex = new THREE.CanvasTexture(c);
  return cachedTirePatchShadowTex;
}

interface TirePatchSpec {
  x: number;
  z: number;
  width: number;
  length: number;
  opacity?: number;
}

/**
 * Multi-layered grounded contact shadow + soft AO skirt + individual tire contact patches
 * tucked cleanly at y = 0.025..0.04 so every vehicle sits firmly planted on asphalt and sand.
 */
function makeGroundedContactShadow(opts: {
  outerWidth: number;
  outerLength: number;
  coreWidth: number;
  coreLength: number;
  centerZ?: number;
  tirePatches: TirePatchSpec[];
}): THREE.Group {
  const g = new THREE.Group();
  const cz = opts.centerZ ?? 0;

  const outerMat = new THREE.MeshBasicMaterial({
    map: getChassisOuterShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.96,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(opts.outerWidth, opts.outerLength), outerMat);
  outer.rotation.x = -Math.PI / 2;
  outer.position.set(0, 0.025, cz);
  outer.renderOrder = 0;

  const coreMat = new THREE.MeshBasicMaterial({
    map: getChassisCoreShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const core = new THREE.Mesh(new THREE.PlaneGeometry(opts.coreWidth, opts.coreLength), coreMat);
  core.rotation.x = -Math.PI / 2;
  core.position.set(0, 0.032, cz);
  core.renderOrder = 1;

  g.add(outer, core);

  const patchTex = getTirePatchShadowTexture();
  for (const tp of opts.tirePatches) {
    const pMat = new THREE.MeshBasicMaterial({
      map: patchTex,
      transparent: true,
      depthWrite: false,
      opacity: tp.opacity ?? 0.82,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(tp.width, tp.length), pMat);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(tp.x, 0.039, tp.z);
    patch.renderOrder = 2;
    g.add(patch);
  }

  return g;
}

/** Authentic Indian HSRP Goa registration plate CanvasTexture with blue IND hologram band. */
function getGoaPlateTexture(regText: string, scheme: 'white' | 'yellow' = 'white'): THREE.CanvasTexture {
  const key = `${scheme}:${regText}`;
  const existing = cachedPlateTextures.get(key);
  if (existing) return existing;

  const w = 256;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Base HSRP plate metal finish
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  if (scheme === 'yellow') {
    bg.addColorStop(0, '#f9d438');
    bg.addColorStop(1, '#e5b214');
  } else {
    bg.addColorStop(0, '#fafbfd');
    bg.addColorStop(1, '#e5e9ef');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Outer raised border
  ctx.strokeStyle = '#181c22';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  // Left Indian IND blue band
  const bandW = 30;
  ctx.fillStyle = '#1242a8';
  ctx.fillRect(4, 4, bandW, h - 8);

  // Miniature Ashoka hologram chakra dot
  ctx.strokeStyle = '#8ec5ff';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(4 + bandW / 2, 21, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#d7e9ff';
  ctx.beginPath();
  ctx.arc(4 + bandW / 2, 21, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // IND lettering
  ctx.fillStyle = '#eef5ff';
  ctx.font = '700 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IND', 4 + bandW / 2, 43);

  // Corner snap rivets
  ctx.fillStyle = '#6c7480';
  for (const [rx, ry] of [[42, 10], [w - 12, 10], [42, h - 10], [w - 12, h - 10]]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Embossed registration code
  ctx.fillStyle = '#111419';
  ctx.font = '800 30px "Arial Narrow", Impact, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(regText, bandW + 4 + (w - bandW - 8) / 2, h / 2 + 1);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedPlateTextures.set(key, tex);
  return tex;
}

function makeLicensePlate(
  regText: string,
  width: number,
  height: number,
  scheme: 'white' | 'yellow' = 'white',
): THREE.Group {
  const g = new THREE.Group();
  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.024, height + 0.02, 0.018),
    new THREE.MeshStandardMaterial({ color: 0x161a20, roughness: 0.6, metalness: 0.35 }),
  );
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({
      map: getGoaPlateTexture(regText, scheme),
      roughness: 0.32,
      metalness: 0.12,
      envMapIntensity: 0.9,
    }),
  );
  face.position.z = 0.011;
  g.add(bezel, face);
  return g;
}

/** Faint glowing Ferrari digital cockpit & analog tachometer hint visible through dark glass. */
function getCockpitGaugeTexture(): THREE.CanvasTexture {
  if (cachedGaugeTex) return cachedGaugeTex;
  const w = 256;
  const h = 96;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#090b0f';
  ctx.fillRect(0, 0, w, h);

  // Left amber nav/telemetry screen
  ctx.strokeStyle = 'rgba(255, 165, 65, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 16, 62, 62);
  ctx.fillStyle = 'rgba(255, 145, 45, 0.45)';
  ctx.fillRect(20, 32, 46, 8);
  ctx.fillRect(20, 48, 32, 6);
  ctx.fillRect(20, 62, 40, 5);

  // Center yellow-rimmed Ferrari tachometer dial
  const cx = 128;
  const cy = 50;
  const r = 34;
  ctx.fillStyle = '#f2c11d';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#241b05';
  ctx.beginPath();
  ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
  ctx.fill();

  // Glow arc + needle
  ctx.strokeStyle = '#ff412c';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 9, -Math.PI * 0.25, Math.PI * 0.15);
  ctx.stroke();
  ctx.strokeStyle = '#fff3d1';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 18, cy - 16);
  ctx.stroke();

  // Right TFT speed / gear display
  ctx.strokeStyle = 'rgba(255, 195, 120, 0.48)';
  ctx.lineWidth = 2;
  ctx.strokeRect(182, 16, 62, 62);
  ctx.fillStyle = '#ffe5b0';
  ctx.font = '700 24px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('4', 213, 40);
  ctx.fillStyle = '#ff7b45';
  ctx.font = '700 13px monospace';
  ctx.fillText('AUTO', 213, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGaugeTex = tex;
  return tex;
}

/** Custom circular rear spare tire cover texture for the Goan beach 4x4 SUV. */
function getSpareCoverTexture(): THREE.CanvasTexture {
  if (cachedSpareCoverTex) return cachedSpareCoverTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#181d22';
  ctx.fillRect(0, 0, size, size);

  const cx = 128;
  const cy = 128;
  // Subtle leatherette tire cover vignette
  const base = ctx.createRadialGradient(cx, cy, 18, cx, cy, 122);
  base.addColorStop(0, '#262d34');
  base.addColorStop(0.75, '#191f25');
  base.addColorStop(1, '#101418');
  ctx.fillStyle = base;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.fill();

  // Outer stitched gold/cream ring
  ctx.strokeStyle = '#d9b578';
  ctx.lineWidth = 3;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.arc(cx, cy, 108, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Warm sunset disk
  const sun = ctx.createLinearGradient(cx, cy - 58, cx, cy + 12);
  sun.addColorStop(0, '#f59e0b');
  sun.addColorStop(1, '#dc4c24');
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(cx, cy - 16, 46, Math.PI, 0);
  ctx.closePath();
  ctx.fill();

  // Stylized palm silhouette
  ctx.strokeStyle = '#14191e';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy - 16);
  ctx.quadraticCurveTo(cx - 2, cy - 38, cx + 6, cy - 54);
  ctx.stroke();
  ctx.lineWidth = 3;
  for (const ang of [-2.4, -1.8, -1.1, -0.5, 0.2]) {
    ctx.beginPath();
    ctx.moveTo(cx + 6, cy - 54);
    ctx.quadraticCurveTo(
      cx + 6 + Math.cos(ang) * 18,
      cy - 54 + Math.sin(ang) * 12,
      cx + 6 + Math.cos(ang) * 26,
      cy - 44 + Math.sin(ang) * 14,
    );
    ctx.stroke();
  }

  // Stylized sea waves
  ctx.strokeStyle = '#2dd4bf';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 64, cy - 6);
  ctx.quadraticCurveTo(cx - 32, cy - 14, cx, cy - 6);
  ctx.quadraticCurveTo(cx + 32, cy + 2, cx + 64, cy - 6);
  ctx.stroke();

  // Bold GOA 4x4 label
  ctx.fillStyle = '#f8f2e4';
  ctx.font = '800 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GOA', cx, cy + 28);
  ctx.fillStyle = '#f59e0b';
  ctx.font = '800 22px system-ui, sans-serif';
  ctx.fillText('4×4', cx, cy + 56);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedSpareCoverTex = tex;
  return tex;
}

/** Coastal striped surfboard texture for the beach SUV roof rack. */
function getSurfboardTexture(): THREE.CanvasTexture {
  if (cachedSurfboardTex) return cachedSurfboardTex;
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0e9b8f';
  ctx.fillRect(0, 0, w, h);
  // Warm sand & coral retro deck bands
  ctx.fillStyle = '#f7efe0';
  ctx.fillRect(0, 72, w, 46);
  ctx.fillStyle = '#e85d35';
  ctx.fillRect(0, 102, w, 20);
  ctx.fillStyle = '#f5c242';
  ctx.fillRect(0, 122, w, 10);
  // Subtle wood center stringer
  ctx.fillStyle = '#6c4928';
  ctx.fillRect(w / 2 - 2, 0, 4, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedSurfboardTex = tex;
  return tex;
}

interface LightFXRig {
  beamGroup: THREE.Group;
  beamMat: THREE.MeshBasicMaterial;
  poolMat: THREE.MeshBasicMaterial;
  flareMat: THREE.MeshBasicMaterial;
  tailGroup: THREE.Group;
  tailMat: THREE.MeshBasicMaterial;
}

/**
 * Smooth volumetric headlight cones + asphalt light spill pools + circular radial lens-flare
 * glow clusters on headlights and taillights. Zero triangle borders or harsh overlapping seams.
 */
function buildHeadAndTailFX(opts: {
  headPositions: Array<[number, number, number]>;
  tailPositions: Array<[number, number, number]>;
  beamColor: number;
  beamLength: number;
  beamWidth: number;
  poolWidth: number;
  poolLength: number;
  poolStartZ: number;
  flareSize: number;
  headFlareSize?: number;
}): LightFXRig {
  const beamGroup = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({
    map: getBeamRibbonTexture(),
    color: opts.beamColor,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Two gentle angled Gaussian ribbons per headlamp (zero hard cylinder edges, silky soft crossfade)
  const ribbonAngles = [0.22, -0.22];
  const ribbonGeo = new THREE.PlaneGeometry(opts.beamWidth, opts.beamLength);
  // Shift plane so top canvas row (emitter nose) sits at z=0 and extends forward along +Z
  ribbonGeo.translate(0, -opts.beamLength / 2, 0);
  ribbonGeo.rotateX(-Math.PI / 2);

  // Soft circular radial lens flare right at each headlamp lens (synced smoothly to beamMat.opacity)
  const flareMat = new THREE.MeshBasicMaterial({
    map: getHeadlightFlareTexture(),
    color: opts.beamColor,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const headFlareDim = opts.headFlareSize ?? opts.flareSize * 1.15;
  const headFlareGeo = new THREE.PlaneGeometry(headFlareDim, headFlareDim);

  for (const [hx, hy, hz] of opts.headPositions) {
    const lampPivot = new THREE.Group();
    lampPivot.position.set(hx, hy, hz);
    lampPivot.rotation.x = 0.105;
    for (const rAngle of ribbonAngles) {
      const m = new THREE.Mesh(ribbonGeo, beamMat);
      m.rotation.z = rAngle;
      m.frustumCulled = false;
      lampPivot.add(m);
    }
    beamGroup.add(lampPivot);

    // Crossed radial lens-flare cluster (works from chase, 3/4 orbit, and hood without camera.matrixWorld)
    const flarePivot = new THREE.Group();
    flarePivot.position.set(hx, hy, hz + 0.045);
    const fFront = new THREE.Mesh(headFlareGeo, flareMat);
    const fLeft = new THREE.Mesh(headFlareGeo, flareMat);
    fLeft.rotation.y = 0.65;
    const fRight = new THREE.Mesh(headFlareGeo, flareMat);
    fRight.rotation.y = -0.65;
    fFront.frustumCulled = false;
    fLeft.frustumCulled = false;
    fRight.frustumCulled = false;
    // Automatically track beamMat.opacity so flares illuminate cleanly at dawn/sunset/night
    fFront.onBeforeRender = () => {
      flareMat.opacity = Math.min(0.88, beamMat.opacity * 2.15);
    };
    flarePivot.add(fFront, fLeft, fRight);
    beamGroup.add(flarePivot);
  }

  // Soft road-surface dual headlight spill pool
  const poolMat = new THREE.MeshBasicMaterial({
    map: getHeadlightPoolTexture(),
    color: opts.beamColor,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const poolGeo = new THREE.PlaneGeometry(opts.poolWidth, opts.poolLength);
  poolGeo.translate(0, -opts.poolLength / 2, 0);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMesh = new THREE.Mesh(poolGeo, poolMat);
  poolMesh.position.set(0, 0.052, opts.poolStartZ);
  poolMesh.frustumCulled = false;
  beamGroup.add(poolMesh);

  // Subtle radial optical taillight / brake glow flares (crossed + asphalt spill)
  const tailGroup = new THREE.Group();
  const tailMat = new THREE.MeshBasicMaterial({
    map: getTaillightFlareTexture(),
    color: 0xff2b24,
    transparent: true,
    opacity: 0.08,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const flareGeo = new THREE.PlaneGeometry(opts.flareSize, opts.flareSize);
  for (const [tx, ty, tz] of opts.tailPositions) {
    const backFlare = new THREE.Mesh(flareGeo, tailMat);
    backFlare.position.set(tx, ty, tz - 0.055);
    backFlare.frustumCulled = false;

    const sideFlare = new THREE.Mesh(flareGeo, tailMat);
    sideFlare.position.set(tx, ty, tz - 0.055);
    sideFlare.rotation.y = tx >= 0 ? -0.58 : 0.58;
    sideFlare.scale.set(0.85, 0.85, 1);
    sideFlare.frustumCulled = false;

    const roadGlow = new THREE.Mesh(flareGeo, tailMat);
    roadGlow.rotation.x = -Math.PI / 2;
    roadGlow.position.set(tx, Math.max(0.055, ty * 0.12), tz - 0.58);
    roadGlow.scale.set(1.45, 1.85, 1);
    roadGlow.frustumCulled = false;
    tailGroup.add(backFlare, sideFlare, roadGlow);
  }

  return { beamGroup, beamMat, poolMat, flareMat, tailGroup, tailMat };
}

function makeAlloyWheel(radius: number, width: number): THREE.Group {
  const g = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x15181d,
    roughness: 0.88,
    metalness: 0.06,
    envMapIntensity: 0.45,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xe6ecf2,
    metalness: 0.95,
    roughness: 0.14,
    envMapIntensity: 1.9,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    metalness: 0.72,
    roughness: 0.32,
    envMapIntensity: 1.25,
  });
  const caliperMat = new THREE.MeshPhysicalMaterial({
    color: 0xc92a2a,
    metalness: 0.45,
    roughness: 0.28,
    clearcoat: 0.75,
    envMapIntensity: 1.3,
  });

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 28), tireMat);
  tire.rotation.z = Math.PI / 2;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.68, radius * 0.68, width + 0.014, 24), hubMat);
  barrel.rotation.z = Math.PI / 2;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, width * 0.55, 20), rimMat);
  disc.rotation.z = Math.PI / 2;
  const caliper = new THREE.Mesh(new THREE.BoxGeometry(width * 0.7, radius * 0.32, radius * 0.22), caliperMat);
  caliper.position.set(0, radius * 0.24, radius * 0.32);
  g.add(tire, barrel, disc, caliper);

  // Twin-5-spoke alloy pattern
  const spokeGeo = new THREE.BoxGeometry(width + 0.025, radius * 1.24, radius * 0.08);
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.Mesh(spokeGeo, rimMat);
    spoke.rotation.x = (i * Math.PI) / 5;
    g.add(spoke);
  }
  return g;
}

function attachRealFerrari(rig: VehicleRig, placeholder: THREE.Object3D, onModelReady?: () => void): void {
  loadFerrariTemplate()
    .then((template) => {
      // Avoid mutating if rig was detached while loading
      if (!rig.root.parent && rig.isRealGlb) return;
      const car = template.clone(true);
      const flakeRough = getMetallicFlakeRoughnessMap();
      const carbonMaps = getCarbonWeaveMaps();

      // True vibrant Rosso Corsa paint with subtle micro-flake + crisp controlled clearcoat reflections
      // (avoids bright noon sky HDRI washing steep 74° roof/hood angles out to mirror-silver)
      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: 0xd41414,
        emissive: 0x220202,
        emissiveIntensity: 0.55,
        metalness: 0.18,
        roughness: 1.0,
        roughnessMap: flakeRough,
        clearcoat: 0.85,
        clearcoatRoughness: 0.085,
        reflectivity: 0.65,
        envMapIntensity: 0.45,
      });
      const detailMat = new THREE.MeshStandardMaterial({
        color: 0x1b2028,
        metalness: 0.76,
        roughness: 0.36,
        envMapIntensity: 1.25,
      });
      const rimMetalMat = new THREE.MeshStandardMaterial({
        color: 0xe3e9f0,
        metalness: 0.96,
        roughness: 0.14,
        envMapIntensity: 1.95,
      });
      const carbonMat = new THREE.MeshPhysicalMaterial({
        color: 0x14171d,
        metalness: 0.38,
        roughness: 0.65,
        roughnessMap: carbonMaps.rough,
        bumpMap: carbonMaps.bump,
        bumpScale: 0.008,
        clearcoat: 0.65,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.3,
      });
      // Avoid `transmission` inside MapLibre's shared WebGL context (avoids extra opaque pass / FBO clobber)
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0x0f1f2e,
        metalness: 0.2,
        roughness: 0.04,
        transparent: true,
        opacity: 0.6,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMapIntensity: 2.3,
      });
      const chromeMat = new THREE.MeshStandardMaterial({
        color: 0xf4f7fb,
        metalness: 0.98,
        roughness: 0.08,
        envMapIntensity: 2.25,
      });
      const tireMat = new THREE.MeshStandardMaterial({
        color: 0x12151a,
        metalness: 0.06,
        roughness: 0.86,
        envMapIntensity: 0.42,
      });
      const headlightMat = new THREE.MeshStandardMaterial({
        color: 0xfffdf2,
        emissive: 0xfff1c2,
        emissiveIntensity: 1.45,
        roughness: 0.1,
        metalness: 0.25,
        envMapIntensity: 1.6,
      });
      const yellowTrimMat = new THREE.MeshPhysicalMaterial({
        color: 0xf8c916,
        metalness: 0.45,
        roughness: 0.24,
        clearcoat: 0.8,
        clearcoatRoughness: 0.1,
        envMapIntensity: 1.45,
      });
      const redLeatherMat = new THREE.MeshStandardMaterial({
        color: 0x6b1414,
        metalness: 0.05,
        roughness: 0.72,
        envMapIntensity: 0.55,
      });

      const foundWheels: THREE.Object3D[] = [];
      const foundSteer: THREE.Object3D[] = [];

      car.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const nm = mesh.name.toLowerCase();
          const newMats = mats.map((m) => {
            const matName = (m?.name || '').toLowerCase();
            if (matName.includes('body_color') || nm === 'body') return bodyMat;
            if (matName.includes('taillight') || nm === 'lights_red') return rig.brakeLights;
            if (matName.includes('projector') || nm === 'lights') return headlightMat;
            if (matName.includes('turn_signal')) return headlightMat;
            if (matName.includes('glass')) return glassMat;
            if (matName.includes('chrome')) return chromeMat;
            if (matName.includes('carbon')) return carbonMat;
            if (matName.includes('tire')) return tireMat;
            if (matName.includes('leather_red')) return redLeatherMat;
            if (matName.includes('ferrari_yellow') || nm === 'yellow_trim') return yellowTrimMat;
            if (nm.startsWith('rim') || nm === 'brake' || nm === 'centre' || nm === 'nuts') return rimMetalMat;
            if (matName.includes('metal_gray') || matName.includes('plastic_gray') || nm === 'trim') return detailMat;
            if (m && 'clone' in m) {
              const cloned = m.clone();
              if ('envMapIntensity' in cloned) {
                (cloned as THREE.MeshStandardMaterial).envMapIntensity = 1.35;
              }
              return cloned;
            }
            return m;
          });
          mesh.material = Array.isArray(mesh.material) ? newMats : newMats[0];
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      // The GLB car faces -Z; rotate 180 deg so nose points +Z to match compass yaw!
      const glbWrapper = new THREE.Group();
      glbWrapper.rotation.y = Math.PI;
      glbWrapper.add(car);

      // Compute grounded vertical placement so tire bottoms rest flush on y=0
      glbWrapper.updateMatrixWorld(true);
      const bbox = new THREE.Box3().setFromObject(glbWrapper);
      if (Number.isFinite(bbox.min.y)) {
        glbWrapper.position.y -= bbox.min.y;
      }
      glbWrapper.updateMatrixWorld(true);

      const carBounds = new THREE.Box3().setFromObject(glbWrapper);
      const rearZ = Number.isFinite(carBounds.min.z) ? carBounds.min.z : -2.26;
      const frontZ = Number.isFinite(carBounds.max.z) ? carBounds.max.z : 2.26;
      const bodyCenterZ = (rearZ + frontZ) * 0.5;
      const carWidth = Number.isFinite(carBounds.max.x) ? carBounds.max.x - carBounds.min.x : 2.2;

      // Align volumetric beams & taillight flares to the exact real Ferrari 458 projector/taillight bounds!
      let headX = 0.72;
      let headY = 0.68;
      let headZ = 2.1;
      let tailX = 0.68;
      let tailY = 0.8;
      let tailZ = -2.14;
      const headObj = car.getObjectByName('lights');
      if (headObj) {
        const hb = new THREE.Box3().setFromObject(headObj);
        if (Number.isFinite(hb.max.z)) {
          headX = Math.max(0.5, Math.min(0.9, (hb.max.x - hb.min.x) * 0.42));
          headY = (hb.min.y + hb.max.y) * 0.5;
          headZ = hb.max.z;
        }
      }
      const tailObj = car.getObjectByName('lights_red');
      if (tailObj) {
        const tb = new THREE.Box3().setFromObject(tailObj);
        if (Number.isFinite(tb.min.z)) {
          tailX = Math.max(0.45, Math.min(0.88, (tb.max.x - tb.min.x) * 0.43));
          tailY = (tb.min.y + tb.max.y) * 0.5;
          tailZ = tb.min.z;
        }
      }

      // Wire real Ferrari wheel nodes for rolling + steering & gather exact wheel contact patches
      const wheelNames = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
      const wheelPatches: TirePatchSpec[] = [];
      for (const wn of wheelNames) {
        const wNode = car.getObjectByName(wn);
        if (wNode) {
          const wb = new THREE.Box3().setFromObject(wNode);
          if (Number.isFinite(wb.min.x)) {
            wheelPatches.push({
              x: (wb.min.x + wb.max.x) * 0.5,
              z: (wb.min.z + wb.max.z) * 0.5,
              width: Math.max(0.38, (wb.max.x - wb.min.x) * 1.45),
              length: Math.max(0.75, (wb.max.z - wb.min.z) * 0.92),
              opacity: 0.88,
            });
          }
          foundWheels.push(wNode);
          if (wn === 'wheel_fl' || wn === 'wheel_fr') {
            // Add parent steer pivot without shifting local wheel transform
            const pivot = new THREE.Group();
            pivot.position.copy(wNode.position);
            wNode.position.set(0, 0, 0);
            if (wNode.parent) {
              wNode.parent.add(pivot);
              pivot.add(wNode);
              foundSteer.push(pivot);
            }
          }
        }
      }

      // Authentic Goa HSRP registration plates (front & rear)
      const rearPlate = makeLicensePlate('GA-01-G-0458', 0.5, 0.125, 'white');
      rearPlate.position.set(0, 0.58, rearZ - 0.012);
      rearPlate.rotation.y = Math.PI;

      const frontPlate = makeLicensePlate('GA-01-G-0458', 0.4, 0.1, 'white');
      frontPlate.position.set(0, 0.31, frontZ + 0.01);
      frontPlate.rotation.x = -0.08;

      // Subtle twin titanium exhaust tailpipe tips inside lower rear diffuser
      const tipMat = new THREE.MeshStandardMaterial({
        color: 0xbac3ce,
        metalness: 0.94,
        roughness: 0.22,
        envMapIntensity: 1.75,
      });
      const sootMat = new THREE.MeshStandardMaterial({ color: 0x0c0e11, roughness: 0.95, metalness: 0.1 });
      const exhaustGroup = new THREE.Group();
      const exhaustTips: THREE.Vector3[] = [];
      for (const ex of [-0.115, 0.115]) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.14, 16), tipMat);
        pipe.rotation.x = Math.PI / 2;
        pipe.position.set(ex, 0.245, rearZ + 0.025);
        const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.025, 14), sootMat);
        bore.rotation.x = Math.PI / 2;
        bore.position.set(ex, 0.245, rearZ - 0.042);
        exhaustGroup.add(pipe, bore);
        exhaustTips.push(new THREE.Vector3(ex, 0.245, rearZ - 0.055));
      }

      // Faint glowing cockpit gauge cluster & subtle warm cabin accent behind steering wheel
      let gaugeX = 0.35;
      let gaugeY = 0.84;
      let gaugeZ = 0.54;
      const swNode = car.getObjectByName('steering_wheel');
      if (swNode) {
        const swBox = new THREE.Box3().setFromObject(swNode);
        if (Number.isFinite(swBox.max.z)) {
          gaugeX = (swBox.min.x + swBox.max.x) * 0.5;
          gaugeY = (swBox.min.y + swBox.max.y) * 0.5 + 0.035;
          gaugeZ = swBox.max.z + 0.18;
        }
      }
      const gaugeMat = new THREE.MeshBasicMaterial({
        map: getCockpitGaugeTexture(),
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const gaugePanel = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.11), gaugeMat);
      gaugePanel.position.set(gaugeX, gaugeY, gaugeZ);
      gaugePanel.rotation.y = Math.PI;
      gaugePanel.rotation.x = 0.18;
      // Subtle ambient amber instrument glow hovering inside the cockpit binnacle
      const cabinGlowMat = new THREE.MeshBasicMaterial({
        map: getHeadlightFlareTexture(),
        color: 0xff8f40,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const cabinGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.38), cabinGlowMat);
      cabinGlow.position.set(gaugeX, gaugeY - 0.03, gaugeZ - 0.08);
      cabinGlow.rotation.x = -Math.PI / 2;

      // Remove procedural fallback meshes and mount real Ferrari 458 Italia
      rig.bodyTilt.remove(placeholder);
      if (rig.headlightBeams) rig.bodyTilt.remove(rig.headlightBeams);
      if (rig.taillightGlows) rig.bodyTilt.remove(rig.taillightGlows);
      if (rig.contactShadowGroup) rig.root.remove(rig.contactShadowGroup);
      rig.wheels.forEach((w) => rig.root.remove(w));
      rig.wheels.length = 0;
      rig.frontWheelSteer.length = 0;
      rig.headlightMats.length = 0;

      // Re-fit precision multi-layer grounded shadow + exact wheel patches under real Ferrari
      const fittedShadow = makeGroundedContactShadow({
        outerWidth: carWidth + 1.15,
        outerLength: frontZ - rearZ + 1.35,
        coreWidth: carWidth + 0.12,
        coreLength: frontZ - rearZ + 0.25,
        centerZ: bodyCenterZ,
        tirePatches:
          wheelPatches.length === 4
            ? wheelPatches
            : [
                { x: -0.84, z: 1.16, width: 0.44, length: 0.78 },
                { x: 0.84, z: 1.16, width: 0.44, length: 0.78 },
                { x: -0.82, z: -1.49, width: 0.46, length: 0.82 },
                { x: 0.82, z: -1.49, width: 0.46, length: 0.82 },
              ],
      });
      rig.root.add(fittedShadow);
      rig.contactShadowGroup = fittedShadow;

      const fx = buildHeadAndTailFX({
        headPositions: [[-headX, headY, headZ], [headX, headY, headZ]],
        tailPositions: [[-tailX, tailY, tailZ], [tailX, tailY, tailZ]],
        beamColor: 0xfff5e0,
        beamLength: 10.5,
        beamWidth: 2.35,
        poolWidth: 5.4,
        poolLength: 12.5,
        poolStartZ: headZ + 0.1,
        flareSize: 0.74,
        headFlareSize: 0.92,
      });

      rig.bodyTilt.add(glbWrapper, rearPlate, frontPlate, exhaustGroup, gaugePanel, cabinGlow, fx.beamGroup, fx.tailGroup);
      rig.headlightBeams = fx.beamGroup;
      rig.headlightBeamMat = fx.beamMat;
      rig.headlightPoolMat = fx.poolMat;
      rig.headlightFlareMat = fx.flareMat;
      rig.taillightGlows = fx.tailGroup;
      rig.taillightGlowMat = fx.tailMat;
      rig.exhaustTips = exhaustTips;
      rig.wheels.push(...foundWheels);
      rig.frontWheelSteer.push(...foundSteer);
      rig.headlightMats.push(headlightMat);
      rig.wheelRadius = 0.36;
      rig.wheelSpinSign = -1; // GLB is rotated PI around Y so local -X spin rolls forward
      rig.isRealGlb = true;
      onModelReady?.();
    })
    .catch((err) => {
      console.warn('Could not load /models/ferrari.glb, keeping fallback model:', err);
    });
}

export function buildVehicle(id: VehicleId, onModelReady?: () => void): VehicleRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);
  const wheels: THREE.Object3D[] = [];
  const frontWheelSteer: THREE.Object3D[] = [];
  const headlights: THREE.SpotLight[] = [];
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const brakeLights = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.75,
    roughness: 0.2,
    metalness: 0.32,
    envMapIntensity: 1.5,
  });

  if (id === 'scooter') {
    const shadow = makeGroundedContactShadow({
      outerWidth: 1.85,
      outerLength: 3.35,
      coreWidth: 1.05,
      coreLength: 2.35,
      centerZ: 0.02,
      tirePatches: [
        { x: 0, z: 0.86, width: 0.34, length: 0.7, opacity: 0.86 },
        { x: 0, z: -0.82, width: 0.36, length: 0.72, opacity: 0.86 },
      ],
    });
    root.add(shadow);

    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x0f766e,
      metalness: 0.42,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.7,
    });
    const cream = new THREE.MeshPhysicalMaterial({
      color: 0xf5efe2,
      metalness: 0.08,
      roughness: 0.28,
      clearcoat: 0.65,
      envMapIntensity: 1.2,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.84, envMapIntensity: 0.45 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x5c3420, roughness: 0.78, envMapIntensity: 0.5 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, metalness: 0.96, roughness: 0.1, envMapIntensity: 2.15 });
    const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0xdbeafe, metalness: 1.0, roughness: 0.04, envMapIntensity: 2.4 });
    const headLampMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfff1a8, emissiveIntensity: 1.6, envMapIntensity: 1.5 });
    headlightMats.push(headLampMat);

    // Classic Vespa-inspired curved monocoque apron & side cowl
    const profile = new THREE.Shape();
    profile.moveTo(-1.05, 0.42);
    profile.lineTo(0.45, 0.36);
    profile.quadraticCurveTo(0.76, 0.64, 0.72, 1.08);
    profile.quadraticCurveTo(0.84, 1.32, 0.56, 1.42);
    profile.lineTo(0.32, 0.62);
    profile.lineTo(-0.08, 0.62);
    profile.quadraticCurveTo(-0.24, 1.08, -0.78, 1.02);
    profile.quadraticCurveTo(-1.14, 0.96, -1.05, 0.42);
    profile.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(profile, {
      depth: 0.62,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.06,
      bevelSegments: 4,
    });
    bodyGeo.translate(0, 0, -0.31);
    bodyGeo.rotateY(Math.PI / 2);
    bodyTilt.add(new THREE.Mesh(bodyGeo, paint));

    const fenderF = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.28, 20, 1, false, 0, Math.PI),
      paint,
    );
    fenderF.rotation.z = Math.PI / 2;
    fenderF.rotation.y = Math.PI / 2;
    fenderF.position.set(0, 0.48, 0.84);

    const apronTrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.52, 0.08), cream);
    apronTrim.position.set(0, 0.96, 0.81);
    apronTrim.rotation.x = -0.18;

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.17, 0.98), leather);
    seat.position.set(0, 1.08, -0.45);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.98, 14), chrome);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.46, 0.56);

    // Rubber handlebar grips & brake levers
    for (const gx of [-0.44, 0.44]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.18, 12), dark);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(gx, 1.46, 0.56);
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.018, 0.02), chrome);
      lever.position.set(gx * 0.88, 1.45, 0.63);
      lever.rotation.y = gx > 0 ? -0.18 : 0.18;
      bodyTilt.add(grip, lever);
    }

    const headLampBezel = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.022, 12, 24), chrome);
    headLampBezel.position.set(0, 1.42, 0.775);
    const headLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.12, 20), headLampMat);
    headLamp.rotation.x = Math.PI / 2;
    headLamp.position.set(0, 1.42, 0.72);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.08), brakeLights);
    tail.position.set(0, 0.9, -1.16);
    const grabRail = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.025, 10, 18, Math.PI), chrome);
    grabRail.rotation.x = Math.PI / 2;
    grabRail.position.set(0, 1.08, -0.96);

    // Chrome mirrors with reflective faces
    for (const sx of [-0.46, 0.46]) {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.25, 8), chrome);
      stalk.position.set(sx, 1.58, 0.56);
      stalk.rotation.z = sx > 0 ? -0.34 : 0.34;
      const mir = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 14), chrome);
      mir.scale.set(1.25, 0.88, 0.36);
      mir.position.set(sx * 1.13, 1.7, 0.56);
      const mirFace = new THREE.Mesh(new THREE.CircleGeometry(0.068, 16), mirrorGlass);
      mirFace.scale.set(1.18, 0.82, 1);
      mirFace.position.set(sx * 1.13, 1.7, 0.53);
      mirFace.rotation.y = Math.PI;
      bodyTilt.add(stalk, mir, mirFace);
    }

    // Stylized coastal seated rider silhouette (linen shirt, indigo jeans, sneakers, hands on grips, open-face helmet)
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0xf4ece0, roughness: 0.86, envMapIntensity: 0.4 });
    const shirtCollarMat = new THREE.MeshStandardMaterial({ color: 0xd9cbb5, roughness: 0.9 });
    const jeansMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.88, envMapIntensity: 0.35 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc98f69, roughness: 0.68, envMapIntensity: 0.45 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x1c1614, roughness: 0.92 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.78 });
    const helmetShellMat = new THREE.MeshPhysicalMaterial({
      color: 0xe45a1e,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.8,
    });

    const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.18, 6, 12), jeansMat);
    hips.rotation.z = Math.PI / 2;
    hips.position.set(0, 1.2, -0.34);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.46, 8, 14), shirtMat);
    torso.position.set(0, 1.56, -0.2);
    torso.rotation.x = 0.2;
    torso.scale.set(1.06, 1, 0.84);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.06, 14), shirtCollarMat);
    collar.position.set(0, 1.82, -0.14);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.14, 12), skinMat);
    neck.position.set(0, 1.89, -0.12);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 16), skinMat);
    head.position.set(0, 2.02, -0.09);
    const hairNape = new THREE.Mesh(new THREE.SphereGeometry(0.175, 14, 12, 0, Math.PI * 2, 0.55, 1.9), hairMat);
    hairNape.position.set(0, 1.98, -0.13);

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.215, 20, 18, 0, Math.PI * 2, 0, Math.PI * 0.68),
      helmetShellMat,
    );
    helmet.position.set(0, 2.05, -0.1);
    helmet.rotation.x = -0.12;
    const helmetStripe = new THREE.Mesh(
      new THREE.TorusGeometry(0.212, 0.022, 8, 20, Math.PI * 0.82),
      cream,
    );
    helmetStripe.position.set(0, 2.05, -0.1);
    helmetStripe.rotation.order = 'YXZ';
    helmetStripe.rotation.set(0, Math.PI / 2, 0.28);
    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.216, 0.216, 0.11, 18, 1, true, -0.82, 1.64),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.9, roughness: 0.06, envMapIntensity: 2.1, side: THREE.DoubleSide }),
    );
    visor.position.set(0, 2.03, -0.09);
    visor.rotation.y = Math.PI * 0.0;

    // Legs (thighs -> knees -> calves -> canvas shoes on foot deck) + arms reaching grips
    for (const sx of [-1, 1]) {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.34, 6, 10), jeansMat);
      thigh.position.set(sx * 0.17, 1.07, -0.04);
      thigh.rotation.x = 1.24;
      thigh.rotation.z = sx * -0.08;

      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.34, 6, 10), jeansMat);
      shin.position.set(sx * 0.19, 0.77, 0.24);
      shin.rotation.x = -0.24;

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.22), shoeMat);
      shoe.position.set(sx * 0.19, 0.51, 0.31);

      const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.26, 6, 10), shirtMat);
      upperArm.position.set(sx * 0.27, 1.66, 0.02);
      upperArm.rotation.x = 0.88;
      upperArm.rotation.z = sx * -0.24;

      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.32, 6, 10), skinMat);
      forearm.position.set(sx * 0.36, 1.54, 0.32);
      forearm.rotation.x = 1.26;
      forearm.rotation.z = sx * -0.18;

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), skinMat);
      hand.position.set(sx * 0.42, 1.47, 0.54);

      bodyTilt.add(thigh, shin, shoe, upperArm, forearm, hand);
    }

    const footDeck = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.8), dark);
    footDeck.position.set(0, 0.44, 0.14);
    const muffler = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.68, 12), chrome);
    muffler.rotation.x = Math.PI / 2 - 0.12;
    muffler.position.set(0.38, 0.48, -0.78);
    const heatShield = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.088, 0.38, 10, 1, true, 0, Math.PI), dark);
    heatShield.rotation.x = Math.PI / 2 - 0.12;
    heatShield.rotation.z = Math.PI / 2;
    heatShield.position.set(0.4, 0.49, -0.76);
    const rearRack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.34), chrome);
    rearRack.position.set(0, 1.02, -1.18);

    // Iconic Goan yellow rental scooter plate (rear + mini front badge)
    const rearPlate = makeLicensePlate('GA-07-S-2025', 0.34, 0.16, 'yellow');
    rearPlate.position.set(0, 0.66, -1.21);
    rearPlate.rotation.y = Math.PI;
    const frontPlate = makeLicensePlate('GA-07-S-2025', 0.24, 0.072, 'yellow');
    frontPlate.position.set(0, 0.68, 0.86);
    frontPlate.rotation.x = -0.14;

    bodyTilt.add(
      fenderF,
      apronTrim,
      seat,
      bar,
      headLampBezel,
      headLamp,
      tail,
      grabRail,
      hips,
      torso,
      collar,
      neck,
      head,
      hairNape,
      helmet,
      helmetStripe,
      visor,
      footDeck,
      muffler,
      heatShield,
      rearRack,
      rearPlate,
      frontPlate,
    );

    const fx = buildHeadAndTailFX({
      headPositions: [[0, 1.42, 0.8]],
      tailPositions: [[0, 0.9, -1.2]],
      beamColor: 0xffe4a8,
      beamLength: 7.5,
      beamWidth: 1.75,
      poolWidth: 3.1,
      poolLength: 8.6,
      poolStartZ: 0.86,
      flareSize: 0.56,
      headFlareSize: 0.78,
    });
    bodyTilt.add(fx.beamGroup, fx.tailGroup);

    const wF = makeAlloyWheel(0.36, 0.18);
    const steerF = new THREE.Group();
    steerF.position.set(0, 0.36, 0.86);
    steerF.add(wF);
    const wR = makeAlloyWheel(0.36, 0.21);
    wR.position.set(0, 0.36, -0.82);
    wheels.push(wF, wR);
    frontWheelSteer.push(steerF);
    root.add(steerF, wR);

    root.scale.setScalar(1.35);
    return {
      root,
      bodyTilt,
      wheels,
      frontWheelSteer,
      headlights,
      headlightMats,
      brakeLights,
      headlightBeams: fx.beamGroup,
      headlightBeamMat: fx.beamMat,
      headlightPoolMat: fx.poolMat,
      headlightFlareMat: fx.flareMat,
      taillightGlows: fx.tailGroup,
      taillightGlowMat: fx.tailMat,
      contactShadowGroup: shadow,
      exhaustTips: [new THREE.Vector3(0.38, 0.44, -1.16)],
      wheelRadius: 0.36,
      wheelSpinSign: 1,
      maxSpeed: 34, // ~122 km/h (135 km/h boosted)
      accel: 18,
      turnRate: 2.2,
      boostMult: 1.1,
      rideHeight: 0,
    };
  }

  if (id === 'suv') {
    const shadow = makeGroundedContactShadow({
      outerWidth: 3.55,
      outerLength: 6.1,
      coreWidth: 2.45,
      coreLength: 4.9,
      centerZ: 0.0,
      tirePatches: [
        { x: -1.12, z: 1.38, width: 0.62, length: 1.05, opacity: 0.88 },
        { x: 1.12, z: 1.38, width: 0.62, length: 1.05, opacity: 0.88 },
        { x: -1.12, z: -1.36, width: 0.62, length: 1.05, opacity: 0.88 },
        { x: 1.12, z: -1.36, width: 0.62, length: 1.05, opacity: 0.88 },
      ],
    });
    root.add(shadow);

    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x384b3c,
      metalness: 0.48,
      roughness: 0.26,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.65,
    });
    const matte = new THREE.MeshStandardMaterial({ color: 0x1a1f24, roughness: 0.86, metalness: 0.16, envMapIntensity: 0.45 });
    const brushedAlu = new THREE.MeshStandardMaterial({ color: 0xd0d7e0, metalness: 0.88, roughness: 0.32, envMapIntensity: 1.5 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe6edf4, metalness: 0.95, roughness: 0.12, envMapIntensity: 2.05 });
    const strapMat = new THREE.MeshStandardMaterial({ color: 0xd9532f, roughness: 0.82, metalness: 0.06 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0d2130,
      metalness: 0.35,
      roughness: 0.05,
      transparent: true,
      opacity: 0.72,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.2,
    });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xffe49e, emissiveIntensity: 1.8, envMapIntensity: 1.5 });
    headlightMats.push(lampMat);

    // Extruded rugged 4x4 Defender/Thar-inspired silhouette with beveled edges
    const profile = new THREE.Shape();
    profile.moveTo(-2.22, 0.62);
    profile.lineTo(2.24, 0.62);
    profile.lineTo(2.22, 1.38);
    profile.quadraticCurveTo(2.12, 1.48, 1.12, 1.5);
    profile.lineTo(0.76, 2.24);
    profile.quadraticCurveTo(0.68, 2.32, -2.02, 2.32);
    profile.quadraticCurveTo(-2.2, 2.24, -2.22, 1.98);
    profile.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(profile, {
      depth: 1.92,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.08,
      bevelSegments: 3,
    });
    bodyGeo.translate(0, 0, -0.96);
    bodyGeo.rotateY(Math.PI / 2);
    bodyTilt.add(new THREE.Mesh(bodyGeo, paint));

    // Contrast hard-top roof & vertical windshield + side glazing
    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.12, 2.75), matte);
    roofCap.position.set(0, 2.36, -0.68);
    const ws = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.68, 0.08), glass);
    ws.position.set(0, 1.88, 0.96);
    ws.rotation.x = -0.36;
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.56, 2.48), glass);
    sideGlass.position.set(0, 1.88, -0.78);
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.56, 0.08), glass);
    rearGlass.position.set(0, 1.88, -2.22);

    // 7-slot grille, sculpted skid plate with cooling vents & steel bumpers
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.54, 0.08), matte);
    grille.position.set(0, 1.08, 2.3);
    for (let s = -3; s <= 3; s++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.09), chrome);
      slat.position.set(s * 0.17, 1.08, 2.32);
      bodyTilt.add(slat);
    }
    const skid = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.18, 0.42), brushedAlu);
    skid.position.set(0, 0.54, 2.18);
    skid.rotation.x = 0.28;
    for (const vx of [-0.42, -0.14, 0.14, 0.42]) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.08), matte);
      slot.position.set(vx, 0.55, 2.35);
      slot.rotation.x = 0.28;
      bodyTilt.add(slot);
    }

    // Flared wheel arches, side running boards & rear mudflaps
    const archGeo = new THREE.TorusGeometry(0.66, 0.11, 10, 18, Math.PI);
    for (const [fx, fz] of [[-1.08, 1.38], [1.08, 1.38], [-1.08, -1.36], [1.08, -1.36]]) {
      const arch = new THREE.Mesh(archGeo, matte);
      arch.rotation.y = Math.PI / 2;
      arch.scale.set(1.06, 0.92, 1.15);
      arch.position.set(fx, 0.62, fz);
      const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.04), matte);
      mudflap.position.set(fx, 0.36, fz - 0.65);
      bodyTilt.add(arch, mudflap);
    }
    for (const sx of [-1.14, 1.14]) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 1.72), matte);
      step.position.set(sx, 0.5, 0.0);
      bodyTilt.add(step);
    }

    // Raised beach snorkel on passenger A-pillar
    const snorkelShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.95, 10), matte);
    snorkelShaft.position.set(-1.11, 1.78, 0.92);
    snorkelShaft.rotation.x = -0.18;
    const snorkelHead = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.18), matte);
    snorkelHead.position.set(-1.11, 2.26, 0.85);

    // Rear spare tire with custom GOA 4x4 cover
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.51, 0.32, 26), matte);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, 1.34, -2.36);
    const spareFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.49, 28),
      new THREE.MeshStandardMaterial({
        map: getSpareCoverTexture(),
        roughness: 0.72,
        metalness: 0.08,
        envMapIntensity: 0.65,
      }),
    );
    spareFace.position.set(0, 1.34, -2.525);
    spareFace.rotation.y = Math.PI;

    // Roof rails, crossbars, coastal surfboard & dual tie-down straps with chrome buckles
    for (const rx of [-0.82, 0.82]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 2.46), matte);
      rail.position.set(rx, 2.44, -0.68);
      bodyTilt.add(rail);
    }
    for (const cz of [0.16, -1.36]) {
      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.06, 0.09), matte);
      crossbar.position.set(0, 2.48, cz);
      bodyTilt.add(crossbar);
    }
    const board = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.24, 2.55, 10, 16),
      new THREE.MeshPhysicalMaterial({
        map: getSurfboardTexture(),
        roughness: 0.16,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.75,
      }),
    );
    board.rotation.x = Math.PI / 2;
    board.scale.set(1.42, 1, 0.24);
    board.position.set(0.22, 2.57, -0.42);
    // Subtle twin surf skeg fins on rear underside
    for (const fx of [0.09, 0.35]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.11, 0.16), matte);
      fin.position.set(fx, 2.49, -1.62);
      bodyTilt.add(fin);
    }
    // Dual woven tie-down straps wrapping surfboard to crossbars + chrome buckles
    for (const sz of [0.16, -1.36]) {
      const strapTop = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.028, 0.065), strapMat);
      strapTop.position.set(0.22, 2.635, sz);
      for (const sd of [-0.39, 0.39]) {
        const drop = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.16, 0.065), strapMat);
        drop.position.set(0.22 + sd, 2.56, sz);
        drop.rotation.z = sd < 0 ? -0.22 : 0.22;
        bodyTilt.add(drop);
      }
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.085), chrome);
      buckle.position.set(0.58, 2.6, sz);
      bodyTilt.add(strapTop, buckle);
    }

    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.28, 0.36), matte);
    bumperF.position.set(0, 0.66, 2.26);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.28, 0.32), matte);
    bumperR.position.set(0, 0.66, -2.26);
    const hookMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.5, roughness: 0.3, envMapIntensity: 1.1 });
    const exhaustTips: THREE.Vector3[] = [];
    for (const sx of [-0.62, 0.62]) {
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.18), hookMat);
      hook.position.set(sx, 0.66, 2.44);
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.28, 12), chrome);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(sx * 1.15, 0.52, -2.38);
      bodyTilt.add(hook, ex);
      exhaustTips.push(new THREE.Vector3(sx * 1.15, 0.52, -2.53));
    }
    for (const mx of [-1.22, 1.22]) {
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.14), matte);
      mirror.position.set(mx, 1.62, 0.78);
      bodyTilt.add(mirror);
    }
    const lightBarFrame = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.16), matte);
    lightBarFrame.position.set(0, 2.42, 0.64);
    const lightBarLens = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.07, 0.04), lampMat);
    lightBarLens.position.set(0, 2.42, 0.73);

    // Authentic Goa registration plates (front & rear)
    const plateR = makeLicensePlate('GA-03-K-4004', 0.54, 0.14, 'white');
    plateR.position.set(-0.68, 0.88, -2.44);
    plateR.rotation.y = Math.PI;
    const plateF = makeLicensePlate('GA-03-K-4004', 0.5, 0.125, 'white');
    plateF.position.set(0, 0.66, 2.45);

    for (const lx of [-0.72, 0.72]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 20), lampMat);
      l.rotation.x = Math.PI / 2;
      l.position.set(lx, 1.12, 2.31);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.08), brakeLights);
      t.position.set(lx * 1.24, 1.2, -2.28);
      bodyTilt.add(l, t);
    }
    bodyTilt.add(
      roofCap,
      ws,
      sideGlass,
      rearGlass,
      grille,
      skid,
      snorkelShaft,
      snorkelHead,
      spare,
      spareFace,
      board,
      bumperF,
      bumperR,
      lightBarFrame,
      lightBarLens,
      plateR,
      plateF,
    );

    const fx = buildHeadAndTailFX({
      headPositions: [[-0.72, 1.12, 2.36], [0.72, 1.12, 2.36]],
      tailPositions: [[-0.89, 1.2, -2.33], [0.89, 1.2, -2.33]],
      beamColor: 0xffe9bd,
      beamLength: 10.5,
      beamWidth: 2.55,
      poolWidth: 5.8,
      poolLength: 13.0,
      poolStartZ: 2.4,
      flareSize: 0.78,
      headFlareSize: 1.0,
    });
    bodyTilt.add(fx.beamGroup, fx.tailGroup);

    for (const [wx, wy, wz] of [[-1.12, 0.56, 1.38], [1.12, 0.56, 1.38], [-1.12, 0.56, -1.36], [1.12, 0.56, -1.36]]) {
      const w = makeAlloyWheel(0.56, 0.4);
      if (wz > 0) {
        const pivot = new THREE.Group();
        pivot.position.set(wx, wy, wz);
        pivot.add(w);
        frontWheelSteer.push(pivot);
        root.add(pivot);
      } else {
        w.position.set(wx, wy, wz);
        root.add(w);
      }
      wheels.push(w);
    }

    root.scale.setScalar(1.18);
    return {
      root,
      bodyTilt,
      wheels,
      frontWheelSteer,
      headlights,
      headlightMats,
      brakeLights,
      headlightBeams: fx.beamGroup,
      headlightBeamMat: fx.beamMat,
      headlightPoolMat: fx.poolMat,
      headlightFlareMat: fx.flareMat,
      taillightGlows: fx.tailGroup,
      taillightGlowMat: fx.tailMat,
      contactShadowGroup: shadow,
      exhaustTips,
      wheelRadius: 0.56,
      wheelSpinSign: 1,
      maxSpeed: 54, // ~194 km/h (218 km/h boosted)
      accel: 24,
      turnRate: 1.85,
      boostMult: 1.12,
      rideHeight: 0,
    };
  }

  // Hero Vehicle: Real Ferrari 458 Italia GLB (Draco-compressed, MIT from Three.js)
  // Mount an immediate sculpted deep Rosso Corsa placeholder while /models/ferrari.glb decodes (<150ms)
  const placeholderShadow = makeGroundedContactShadow({
    outerWidth: 3.35,
    outerLength: 5.95,
    coreWidth: 2.25,
    coreLength: 4.85,
    centerZ: -0.1,
    tirePatches: [
      { x: -0.86, z: 1.16, width: 0.44, length: 0.78 },
      { x: 0.86, z: 1.16, width: 0.44, length: 0.78 },
      { x: -0.84, z: -1.49, width: 0.46, length: 0.82 },
      { x: 0.84, z: -1.49, width: 0.46, length: 0.82 },
    ],
  });
  root.add(placeholderShadow);
  const placeholder = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0xb50d0d,
    metalness: 0.34,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    reflectivity: 1.0,
    envMapIntensity: 1.05,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x102233,
    metalness: 0.35,
    roughness: 0.06,
    clearcoat: 1.0,
    envMapIntensity: 2.1,
  });
  const side = new THREE.Shape();
  side.moveTo(-2.26, 0.36);
  side.lineTo(2.24, 0.3);
  side.quadraticCurveTo(2.34, 0.65, 1.98, 0.86);
  side.quadraticCurveTo(1.22, 1.0, 0.56, 1.04);
  side.lineTo(-1.05, 1.06);
  side.quadraticCurveTo(-1.95, 1.1, -2.26, 0.9);
  side.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(side, { depth: 1.76, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.08, bevelSegments: 3 });
  hullGeo.translate(0, 0, -0.88);
  hullGeo.rotateY(Math.PI / 2);
  placeholder.add(new THREE.Mesh(hullGeo, paint));
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.42, 1.75), glass);
  canopy.position.set(0, 1.16, -0.18);
  placeholder.add(canopy);
  bodyTilt.add(placeholder);

  const fx = buildHeadAndTailFX({
    headPositions: [[-0.72, 0.68, 2.15], [0.72, 0.68, 2.15]],
    tailPositions: [[-0.68, 0.8, -2.18], [0.68, 0.8, -2.18]],
    beamColor: 0xfff5e0,
    beamLength: 10.5,
    beamWidth: 2.35,
    poolWidth: 5.4,
    poolLength: 12.5,
    poolStartZ: 2.2,
    flareSize: 0.74,
    headFlareSize: 0.92,
  });
  bodyTilt.add(fx.beamGroup, fx.tailGroup);

  for (const [wx, wy, wz] of [[-0.86, 0.36, 1.16], [0.86, 0.36, 1.16], [-0.84, 0.36, -1.49], [0.84, 0.36, -1.49]]) {
    const w = makeAlloyWheel(0.36, 0.26);
    w.position.set(wx, wy, wz);
    wheels.push(w);
    root.add(w);
  }

  root.scale.setScalar(1.22);
  const rig: VehicleRig = {
    root,
    bodyTilt,
    wheels,
    frontWheelSteer,
    headlights,
    headlightMats,
    brakeLights,
    headlightBeams: fx.beamGroup,
    headlightBeamMat: fx.beamMat,
    headlightPoolMat: fx.poolMat,
    headlightFlareMat: fx.flareMat,
    taillightGlows: fx.tailGroup,
    taillightGlowMat: fx.tailMat,
    contactShadowGroup: placeholderShadow,
    exhaustTips: [new THREE.Vector3(-0.115, 0.245, -2.31), new THREE.Vector3(0.115, 0.245, -2.31)],
    wheelRadius: 0.36,
    wheelSpinSign: 1,
    maxSpeed: 76, // ~274 km/h (323 km/h boosted — true Ferrari 458 top speed!)
    accel: 34,
    turnRate: 2.05,
    boostMult: 1.18,
    rideHeight: 0,
    isRealGlb: false,
  };

  // Asynchronously swap in the real Ferrari 458 Italia 3D model!
  attachRealFerrari(rig, placeholder, onModelReady);
  return rig;
}

// ============================================================================
// Live Tire Skid-Marks + Tire Smoke / Drift Dust + Exhaust Backfire FX System
// ============================================================================

function getSmokePuffTexture(): THREE.CanvasTexture {
  if (cachedSmokePuffTex) return cachedSmokePuffTex;
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const dy = (y / (size - 1) - 0.5) * 2;
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1) - 0.5) * 2;
      const r = Math.sqrt(dx * dx + dy * dy);
      // Organic billowy radial falloff strictly reaching zero before quad border
      const wobble = 0.08 * Math.sin(dx * 5.2 + dy * 3.1) * Math.cos(dy * 4.4 - dx * 2.5);
      const a = Math.max(0, 1 - smoothstep(0.05, 0.88, r + wobble));
      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 255;
      img.data[idx + 2] = 255;
      img.data[idx + 3] = Math.round(a * a * 235);
    }
  }
  ctx.putImageData(img, 0, 0);
  cachedSmokePuffTex = new THREE.CanvasTexture(c);
  return cachedSmokePuffTex;
}

function getExhaustFlashTexture(): THREE.CanvasTexture {
  if (cachedExhaustFlashTex) return cachedExhaustFlashTex;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 250, 225, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 175, 58, 0.92)');
  grad.addColorStop(0.62, 'rgba(255, 76, 20, 0.36)');
  grad.addColorStop(1, 'rgba(200, 30, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedExhaustFlashTex = tex;
  return tex;
}

function getSkidMarkTexture(): THREE.CanvasTexture {
  if (cachedSkidMarkTex) return cachedSkidMarkTex;
  const w = 64;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lenFade = smoothstep(0.0, 0.24, v) * (1 - smoothstep(0.76, 1.0, v));
    for (let x = 0; x < w; x++) {
      const u = Math.abs(x / (w - 1) - 0.5);
      // Realistic twin-ribbed tread mark fading softly sideways & end-to-end
      const sideFade = 1 - smoothstep(0.22, 0.48, u);
      const tread = 0.72 + 0.28 * Math.cos(u * 26);
      const a = Math.max(0, Math.min(1, sideFade * lenFade * tread));
      const idx = (y * w + x) * 4;
      img.data[idx] = 16;
      img.data[idx + 1] = 18;
      img.data[idx + 2] = 22;
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  cachedSkidMarkTex = new THREE.CanvasTexture(c);
  return cachedSkidMarkTex;
}

/**
 * 3-plane orthogonal crossed puff geometry so smoke/dust/backfire particles read volumetrically
 * from low chase, hood, and top-down aerial angles without relying on `camera.matrixWorld`
 * (which MapLibre custom 3D layers leave as identity).
 */
function createCrossedPuffGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    // Plane 1 (XY)
    -0.5, -0.5, 0,  0.5, -0.5, 0,  0.5, 0.5, 0,
    -0.5, -0.5, 0,  0.5, 0.5, 0,  -0.5, 0.5, 0,
    // Plane 2 (ZY)
    0, -0.5, -0.5,  0, -0.5, 0.5,  0, 0.5, 0.5,
    0, -0.5, -0.5,  0, 0.5, 0.5,   0, 0.5, -0.5,
    // Plane 3 (XZ)
    -0.5, 0, -0.5,  0.5, 0, -0.5,  0.5, 0, 0.5,
    -0.5, 0, -0.5,  0.5, 0, 0.5,  -0.5, 0, 0.5,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1,  0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,  0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,  0, 0, 1, 1, 0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

function createInstancedParticleMaterial(
  map: THREE.CanvasTexture,
  blending: THREE.Blending,
  polygonOffset = false,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      attribute vec3 aTint;
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vTint;
      void main() {
        vUv = uv;
        vAlpha = aAlpha;
        vTint = aTint;
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vTint;
      void main() {
        if (vAlpha <= 0.002) discard;
        vec4 tex = texture2D(uMap, vUv);
        float a = tex.a * vAlpha;
        if (a <= 0.002) discard;
        gl_FragColor = vec4(tex.rgb * vTint, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending,
    polygonOffset,
    polygonOffsetFactor: polygonOffset ? -3 : 0,
    polygonOffsetUnits: polygonOffset ? -3 : 0,
  });
}

const MAX_SMOKE = 96;
const MAX_EXHAUST = 32;
const MAX_SKIDS = 240;

interface PuffSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startSize: number;
  endSize: number;
  peakAlpha: number;
  rotY: number;
  rotZ: number;
  spin: number;
  drag: number;
  buoyancy: number;
}

interface SkidSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  length: number;
  age: number;
  life: number;
  peakAlpha: number;
}

/**
 * Pooled lightweight FX controller for tire skid-marks, drift tire smoke, beach sand plumes,
 * and Ferrari/turbo exhaust backfire pops. Zero per-frame allocations & MapLibre-safe (`frustumCulled = false`).
 */
export function createVehicleFxSystem(scene: THREE.Scene): VehicleFxSystem {
  const group = new THREE.Group();
  group.frustumCulled = false;

  // Smoke & sand dust pool (normal alpha blending, volumetric 3-plane crossed puffs)
  const smokeGeo = createCrossedPuffGeometry();
  const smokeAlphaArr = new Float32Array(MAX_SMOKE);
  const smokeTintArr = new Float32Array(MAX_SMOKE * 3);
  const smokeAlphaAttr = new THREE.InstancedBufferAttribute(smokeAlphaArr, 1);
  const smokeTintAttr = new THREE.InstancedBufferAttribute(smokeTintArr, 3);
  smokeGeo.setAttribute('aAlpha', smokeAlphaAttr);
  smokeGeo.setAttribute('aTint', smokeTintAttr);
  const smokeMat = createInstancedParticleMaterial(getSmokePuffTexture(), THREE.NormalBlending);
  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
  smokeMesh.frustumCulled = false;
  smokeMesh.renderOrder = 6;

  // Exhaust backfire flash pool (additive blending, ultra-fast warm flame pops)
  const exhaustGeo = createCrossedPuffGeometry();
  const exhaustAlphaArr = new Float32Array(MAX_EXHAUST);
  const exhaustTintArr = new Float32Array(MAX_EXHAUST * 3);
  const exhaustAlphaAttr = new THREE.InstancedBufferAttribute(exhaustAlphaArr, 1);
  const exhaustTintAttr = new THREE.InstancedBufferAttribute(exhaustTintArr, 3);
  exhaustGeo.setAttribute('aAlpha', exhaustAlphaAttr);
  exhaustGeo.setAttribute('aTint', exhaustTintAttr);
  const exhaustMat = createInstancedParticleMaterial(getExhaustFlashTexture(), THREE.AdditiveBlending);
  const exhaustMesh = new THREE.InstancedMesh(exhaustGeo, exhaustMat, MAX_EXHAUST);
  exhaustMesh.frustumCulled = false;
  exhaustMesh.renderOrder = 7;

  // Ground skid-mark decal ring buffer (max 240 soft rubber tread quads)
  const skidGeo = new THREE.PlaneGeometry(1, 1);
  skidGeo.rotateX(-Math.PI / 2);
  const skidAlphaArr = new Float32Array(MAX_SKIDS);
  const skidTintArr = new Float32Array(MAX_SKIDS * 3);
  for (let i = 0; i < MAX_SKIDS; i++) {
    skidTintArr[i * 3] = 1;
    skidTintArr[i * 3 + 1] = 1;
    skidTintArr[i * 3 + 2] = 1;
  }
  const skidAlphaAttr = new THREE.InstancedBufferAttribute(skidAlphaArr, 1);
  const skidTintAttr = new THREE.InstancedBufferAttribute(skidTintArr, 3);
  skidGeo.setAttribute('aAlpha', skidAlphaAttr);
  skidGeo.setAttribute('aTint', skidTintAttr);
  const skidMat = createInstancedParticleMaterial(getSkidMarkTexture(), THREE.NormalBlending, true);
  const skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKIDS);
  skidMesh.frustumCulled = false;
  skidMesh.renderOrder = 3;

  // Reusable scratch math objects (zero allocations in update / emit / addSkidMark)
  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Hide all slots at scale 0 before first emission
  tmpScale.set(0, 0, 0);
  tmpMat.compose(tmpPos, tmpQuat, tmpScale);
  for (let i = 0; i < MAX_SMOKE; i++) smokeMesh.setMatrixAt(i, tmpMat);
  for (let i = 0; i < MAX_EXHAUST; i++) exhaustMesh.setMatrixAt(i, tmpMat);
  for (let i = 0; i < MAX_SKIDS; i++) skidMesh.setMatrixAt(i, tmpMat);
  smokeMesh.instanceMatrix.needsUpdate = true;
  exhaustMesh.instanceMatrix.needsUpdate = true;
  skidMesh.instanceMatrix.needsUpdate = true;

  const smokeSlots: PuffSlot[] = Array.from({ length: MAX_SMOKE }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 1,
    startSize: 0.4,
    endSize: 1.8,
    peakAlpha: 0.35,
    rotY: 0,
    rotZ: 0,
    spin: 0,
    drag: 2.2,
    buoyancy: 0.5,
  }));
  const exhaustSlots: PuffSlot[] = Array.from({ length: MAX_EXHAUST }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 0.18,
    startSize: 0.25,
    endSize: 0.9,
    peakAlpha: 0.85,
    rotY: 0,
    rotZ: 0,
    spin: 0,
    drag: 5.5,
    buoyancy: 0.2,
  }));
  const skidSlots: SkidSlot[] = Array.from({ length: MAX_SKIDS }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    width: 0.35,
    length: 1.0,
    age: 0,
    life: 18,
    peakAlpha: 0.45,
  }));

  let smokeCursor = 0;
  let exhaustCursor = 0;
  let skidCursor = 0;
  let rngState = 0x51a7c3;
  const nextRand = () => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  group.add(skidMesh, smokeMesh, exhaustMesh);
  scene.add(group);

  const emitSmoke = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    kind: VehicleSmokeKind,
  ): void => {
    if (kind === 'exhaust') {
      const idx = exhaustCursor;
      exhaustCursor = (exhaustCursor + 1) % MAX_EXHAUST;
      const s = exhaustSlots[idx];
      s.active = true;
      s.x = x;
      s.y = y;
      s.z = z;
      s.vx = vx;
      s.vy = vy;
      s.vz = vz;
      s.age = 0;
      s.life = 0.14 + nextRand() * 0.1;
      s.startSize = 0.26 + nextRand() * 0.12;
      s.endSize = 0.85 + nextRand() * 0.35;
      s.peakAlpha = 0.9;
      s.rotY = nextRand() * Math.PI * 2;
      s.rotZ = nextRand() * Math.PI * 2;
      s.spin = (nextRand() - 0.5) * 8;
      s.drag = 6.0;
      s.buoyancy = 0.35;

      // Subtle hot amber/orange exhaust pop tint (occasional blue-white ignition tip)
      const hotCore = nextRand() > 0.7;
      exhaustTintArr[idx * 3] = hotCore ? 0.92 : 1.0;
      exhaustTintArr[idx * 3 + 1] = hotCore ? 0.94 : 0.72 + nextRand() * 0.2;
      exhaustTintArr[idx * 3 + 2] = hotCore ? 1.0 : 0.35;
      exhaustTintAttr.needsUpdate = true;
      return;
    }

    const idx = smokeCursor;
    smokeCursor = (smokeCursor + 1) % MAX_SMOKE;
    const s = smokeSlots[idx];
    s.active = true;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx + (nextRand() - 0.5) * 0.45;
    s.vy = vy + (kind === 'sand' ? 0.35 : 0.2) + nextRand() * 0.3;
    s.vz = vz + (nextRand() - 0.5) * 0.45;
    s.age = 0;
    if (kind === 'sand') {
      s.life = 0.65 + nextRand() * 0.42;
      s.startSize = 0.48 + nextRand() * 0.18;
      s.endSize = 2.05 + nextRand() * 0.75;
      s.peakAlpha = 0.34;
      s.drag = 2.4;
      s.buoyancy = -0.35;
      // Warm Goan coastal beach sand dust
      const tone = 0.9 + nextRand() * 0.14;
      smokeTintArr[idx * 3] = Math.min(1, 0.89 * tone);
      smokeTintArr[idx * 3 + 1] = Math.min(1, 0.74 * tone);
      smokeTintArr[idx * 3 + 2] = Math.min(1, 0.52 * tone);
    } else {
      s.life = 0.95 + nextRand() * 0.48;
      s.startSize = 0.42 + nextRand() * 0.18;
      s.endSize = 2.25 + nextRand() * 0.85;
      s.peakAlpha = 0.3;
      s.drag = 1.9;
      s.buoyancy = 0.55;
      // Soft light-cool rubber tire smoke
      const grey = 0.85 + nextRand() * 0.12;
      smokeTintArr[idx * 3] = grey;
      smokeTintArr[idx * 3 + 1] = grey * 1.01;
      smokeTintArr[idx * 3 + 2] = Math.min(1, grey * 1.04);
    }
    s.rotY = nextRand() * Math.PI * 2;
    s.rotZ = nextRand() * Math.PI * 2;
    s.spin = (nextRand() - 0.5) * 1.9;
    smokeTintAttr.needsUpdate = true;
  };

  const addSkidMark = (
    x: number,
    y: number,
    z: number,
    yaw: number,
    width: number,
    opacity: number,
  ): void => {
    const idx = skidCursor;
    skidCursor = (skidCursor + 1) % MAX_SKIDS;
    const s = skidSlots[idx];
    s.active = true;
    s.x = x;
    s.y = y + 0.044;
    s.z = z;
    s.yaw = yaw;
    s.width = Math.max(0.16, width);
    s.length = Math.max(0.65, s.width * 2.8);
    s.age = 0;
    s.life = 18;
    s.peakAlpha = Math.max(0, Math.min(0.85, opacity));

    tmpPos.set(s.x, s.y, s.z);
    tmpEuler.set(0, s.yaw, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(s.width, 1, s.length);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    skidMesh.setMatrixAt(idx, tmpMat);
    skidAlphaArr[idx] = s.peakAlpha;
    skidMesh.instanceMatrix.needsUpdate = true;
    skidAlphaAttr.needsUpdate = true;
  };

  const stepPuffPool = (
    slots: PuffSlot[],
    mesh: THREE.InstancedMesh,
    alphaArr: Float32Array,
    alphaAttr: THREE.InstancedBufferAttribute,
    dt: number,
  ): void => {
    let dirty = false;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        alphaArr[i] = 0;
        tmpScale.set(0, 0, 0);
        tmpPos.set(0, 0, 0);
        tmpQuat.identity();
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        mesh.setMatrixAt(i, tmpMat);
        continue;
      }
      const t = s.age / s.life;
      const damp = Math.exp(-s.drag * dt);
      s.vx *= damp;
      s.vz *= damp;
      s.vy = (s.vy + s.buoyancy * dt) * damp;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rotY += s.spin * dt * 0.45;
      s.rotZ += s.spin * dt;

      const size = s.startSize + (s.endSize - s.startSize) * (1 - (1 - t) * (1 - t));
      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = Math.pow(Math.max(0, 1 - t), 1.6);
      alphaArr[i] = s.peakAlpha * fadeIn * fadeOut;

      tmpPos.set(s.x, s.y, s.z);
      tmpEuler.set(0, s.rotY, s.rotZ);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(size, size, size);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      mesh.setMatrixAt(i, tmpMat);
    }
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
      alphaAttr.needsUpdate = true;
    }
  };

  const update = (dt: number): void => {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    if (safeDt === 0) return;

    stepPuffPool(smokeSlots, smokeMesh, smokeAlphaArr, smokeAlphaAttr, safeDt);
    stepPuffPool(exhaustSlots, exhaustMesh, exhaustAlphaArr, exhaustAlphaAttr, safeDt);

    let skidDirty = false;
    for (let i = 0; i < skidSlots.length; i++) {
      const s = skidSlots[i];
      if (!s.active) continue;
      skidDirty = true;
      s.age += safeDt;
      if (s.age >= s.life) {
        s.active = false;
        skidAlphaArr[i] = 0;
        tmpScale.set(0, 0, 0);
        tmpPos.set(0, 0, 0);
        tmpQuat.identity();
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        skidMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      // Stay crisp for the first half of lifetime, then gently fade into asphalt
      const fade = 1 - smoothstep(0.45, 1.0, s.age / s.life);
      skidAlphaArr[i] = s.peakAlpha * fade;
    }
    if (skidDirty) {
      skidMesh.instanceMatrix.needsUpdate = true;
      skidAlphaAttr.needsUpdate = true;
    }
  };

  const dispose = (): void => {
    scene.remove(group);
    smokeGeo.dispose();
    smokeMat.dispose();
    exhaustGeo.dispose();
    exhaustMat.dispose();
    skidGeo.dispose();
    skidMat.dispose();
  };

  return { group, emitSmoke, addSkidMark, update, dispose };
}
