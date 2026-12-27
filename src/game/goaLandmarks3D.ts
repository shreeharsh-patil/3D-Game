import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import type { GoaPlace, TimeOfDay } from '../types/goa';

export interface BridgeSpanData {
  id: number;
  name: string;
  style: 'atal_setu' | 'new_zuari' | 'concrete_viaduct' | 'concrete_girder';
  pts: Array<[number, number]>; // [lon, lat]
}

export interface GoaLandmarksController {
  lng: number;
  lat: number;
  altM: number;
  scene: THREE.Scene;
  sampleBridgeDeckHeight: (lat: number, lon: number) => number | null;
  getBridgeSpawnPoint: (nameQuery: string) => { lat: number; lon: number; yaw: number; altM: number } | null;
  update: (elapsed: number, tod: TimeOfDay) => void;
  dispose: () => void;
}

interface BridgeDeckSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ay: number;
  by: number;
  halfW: number;
  lenSq: number;
}

interface Vec2Point {
  x: number; // East meters
  z: number; // North meters (maps to Mercator -Y after rotX(+PI/2))
  lon: number;
  lat: number;
  dist: number; // cumulative meters
}

interface BridgeInstanceBuckets {
  stanchions: THREE.Matrix4[];
  joints: THREE.Matrix4[];
  lampPoles: THREE.Matrix4[];
  lampArms: THREE.Matrix4[];
  lampHeads: THREE.Matrix4[];
  lampBulbs: THREE.Matrix4[];
  lampPools: THREE.Matrix4[];
  lampHalos: THREE.Matrix4[];
  beaconHalos: THREE.Matrix4[];
  obsHalos: THREE.Matrix4[];
  hazardBollards: THREE.Matrix4[];
  hazardPanels: THREE.Matrix4[];
  cablesWhite: THREE.Matrix4[];
  cableAnchors: THREE.Matrix4[];
  cableAccents: THREE.Matrix4[];
  pierCols: THREE.Matrix4[];
  pierCaps: THREE.Matrix4[];
  cutwaters: THREE.Matrix4[];
  wetCollars: THREE.Matrix4[];
  tideBands: THREE.Matrix4[];
  pierWaterAO: THREE.Matrix4[];
}

interface RibbonCollector {
  pos: number[];
  uv: number[];
  idx: number[];
}

function createRibbonCollector(): RibbonCollector {
  return { pos: [], uv: [], idx: [] };
}

function createInstanceBuckets(): BridgeInstanceBuckets {
  return {
    stanchions: [],
    joints: [],
    lampPoles: [],
    lampArms: [],
    lampHeads: [],
    lampBulbs: [],
    lampPools: [],
    lampHalos: [],
    beaconHalos: [],
    obsHalos: [],
    hazardBollards: [],
    hazardPanels: [],
    cablesWhite: [],
    cableAnchors: [],
    cableAccents: [],
    pierCols: [],
    pierCaps: [],
    cutwaters: [],
    wetCollars: [],
    tideBands: [],
    pierWaterAO: [],
  };
}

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

// Reusable temp math objects for matrix generation
const _up = new THREE.Vector3(0, 1, 0);
const _tmpDir = new THREE.Vector3();
const _tmpMid = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();

function segmentMatrix(a: THREE.Vector3, b: THREE.Vector3, radiusX: number, radiusZ = radiusX): THREE.Matrix4 {
  _tmpDir.subVectors(b, a);
  const len = Math.max(0.001, _tmpDir.length());
  _tmpMid.copy(a).addScaledVector(_tmpDir, 0.5);
  _tmpDir.multiplyScalar(1 / len);
  _tmpQuat.setFromUnitVectors(_up, _tmpDir);
  _tmpScale.set(radiusX, len, radiusZ);
  return new THREE.Matrix4().compose(_tmpMid, _tmpQuat, _tmpScale);
}

function boxMatrix(
  px: number,
  py: number,
  pz: number,
  sx: number,
  sy: number,
  sz: number,
  rotY = 0,
  rotX = 0,
  rotZ = 0,
): THREE.Matrix4 {
  _tmpEuler.set(rotX, rotY, rotZ, 'YXZ');
  _tmpQuat.setFromEuler(_tmpEuler);
  _tmpMid.set(px, py, pz);
  _tmpScale.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_tmpMid, _tmpQuat, _tmpScale);
}

function drawRoadMarkingsOnCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  lanes: 2 | 3,
  includeRumble: boolean,
): void {
  // Subtle tire-wear darkening along lane centers for weathered highway realism
  const laneCount = lanes;
  const usableLeft = Math.round(w * 0.08);
  const usableW = w - usableLeft * 2;
  const laneW = usableW / laneCount;

  for (let l = 0; l < laneCount; l++) {
    const cx = usableLeft + (l + 0.5) * laneW;
    for (const trackOff of [-laneW * 0.21, laneW * 0.21]) {
      const grad = ctx.createLinearGradient(cx + trackOff - 22, 0, cx + trackOff + 22, 0);
      grad.addColorStop(0, 'rgba(10,12,15,0)');
      grad.addColorStop(0.5, 'rgba(10,12,15,0.28)');
      grad.addColorStop(1, 'rgba(10,12,15,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx + trackOff - 22, 0, 44, h);
    }
  }

  // Slight dusty curb margin darkening on very outer shoulders
  const leftDust = ctx.createLinearGradient(0, 0, usableLeft, 0);
  leftDust.addColorStop(0, 'rgba(128,122,110,0.22)');
  leftDust.addColorStop(1, 'rgba(128,122,110,0)');
  ctx.fillStyle = leftDust;
  ctx.fillRect(0, 0, usableLeft, h);
  const rightDust = ctx.createLinearGradient(w, 0, w - usableLeft, 0);
  rightDust.addColorStop(0, 'rgba(128,122,110,0.22)');
  rightDust.addColorStop(1, 'rgba(128,122,110,0)');
  ctx.fillStyle = rightDust;
  ctx.fillRect(w - usableLeft, 0, usableLeft, h);

  // Shoulder rumble strip grooves outside edge lines
  if (includeRumble) {
    ctx.fillStyle = 'rgba(15,17,20,0.45)';
    for (let y = 0; y < h; y += 16) {
      ctx.fillRect(8, y + 3, 18, 5);
      ctx.fillRect(w - 26, y + 3, 18, 5);
    }
  }

  // Crisp slightly weathered white outer shoulder edge lines
  ctx.fillStyle = 'rgba(232,235,238,0.92)';
  ctx.fillRect(usableLeft - 6, 0, 8, h);
  ctx.fillRect(w - usableLeft - 2, 0, 8, h);

  // Inner edge subtle yellow strip on left shoulder (Indian NH-66 carriageway median side feel)
  if (lanes === 2) {
    ctx.fillStyle = 'rgba(226,184,78,0.68)';
    ctx.fillRect(usableLeft + 6, 0, 4, h);
  }

  // Dashed white lane dividers
  ctx.fillStyle = 'rgba(236,240,244,0.88)';
  for (let l = 1; l < laneCount; l++) {
    const lx = usableLeft + l * laneW - 3;
    for (let y = 0; y < h; y += 96) {
      ctx.fillRect(lx, y + 14, 6, 44);
    }
  }
}

function makeAsphaltFallbackCanvas(lanes: 2 | 3): {
  diffCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
} {
  const w = 512;
  const h = 512;
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = w;
  diffCanvas.height = h;
  const dctx = diffCanvas.getContext('2d')!;
  dctx.fillStyle = '#383b40';
  dctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 14000; i++) {
    const v = 42 + Math.floor(Math.random() * 34);
    dctx.fillStyle = `rgb(${v},${v + 1},${v + 2})`;
    dctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  drawRoadMarkingsOnCanvas(dctx, w, h, lanes, true);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#dcdcdc';
  rctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 6000; i++) {
    const v = 195 + Math.floor(Math.random() * 55);
    rctx.fillStyle = `rgb(${v},${v},${v})`;
    rctx.fillRect(Math.random() * w, Math.random() * h, 3, 3);
  }
  return { diffCanvas, roughCanvas };
}

function makeAsphaltTextureSet(
  lanes: 2 | 3,
  disposables: THREE.Texture[],
): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  applyLoadedDiff: (img: HTMLImageElement) => void;
  applyLoadedRough: (img: HTMLImageElement) => void;
} {
  const { diffCanvas, roughCanvas } = makeAsphaltFallbackCanvas(lanes);
  const map = new THREE.CanvasTexture(diffCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  disposables.push(map, roughnessMap);

  const applyLoadedDiff = (img: HTMLImageElement) => {
    const ctx = diffCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, diffCanvas.width, diffCanvas.height);
    // Tile 2x2 across carriageway width so aggregate stays crisp at close driving range
    const halfW = diffCanvas.width / 2;
    const halfH = diffCanvas.height / 2;
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        ctx.drawImage(img, tx * halfW, ty * halfH, halfW, halfH);
      }
    }
    // Slightly deepen albedo from Poly Haven mean [90,89,85] to weathered sunlit NH-66 tarmac
    ctx.fillStyle = 'rgba(20, 22, 26, 0.34)';
    ctx.fillRect(0, 0, diffCanvas.width, diffCanvas.height);
    drawRoadMarkingsOnCanvas(ctx, diffCanvas.width, diffCanvas.height, lanes, true);
    map.needsUpdate = true;
  };

  const applyLoadedRough = (img: HTMLImageElement) => {
    const ctx = roughCanvas.getContext('2d')!;
    const halfW = roughCanvas.width / 2;
    const halfH = roughCanvas.height / 2;
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        ctx.drawImage(img, tx * halfW, ty * halfH, halfW, halfH);
      }
    }
    // Subtle polished wheel tracks catch warm sunset sheen realistically
    const usableLeft = Math.round(roughCanvas.width * 0.08);
    const laneW = (roughCanvas.width - usableLeft * 2) / lanes;
    for (let l = 0; l < lanes; l++) {
      const cx = usableLeft + (l + 0.5) * laneW;
      for (const off of [-laneW * 0.21, laneW * 0.21]) {
        const grad = ctx.createLinearGradient(cx + off - 20, 0, cx + off + 20, 0);
        grad.addColorStop(0, 'rgba(130,130,130,0)');
        grad.addColorStop(0.5, 'rgba(120,120,120,0.45)');
        grad.addColorStop(1, 'rgba(130,130,130,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(cx + off - 20, 0, 40, roughCanvas.height);
      }
    }
    roughnessMap.needsUpdate = true;
  };

  return { map, roughnessMap, applyLoadedDiff, applyLoadedRough };
}

function makeConcreteFallbackTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d4d8dc';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const v = 195 + Math.floor(Math.random() * 40);
    ctx.fillStyle = `rgb(${v},${v},${v - 2})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  ctx.strokeStyle = 'rgba(120,124,130,0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 126);
  ctx.strokeRect(1, 129, 254, 126);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  disposables.push(tex);
  return tex;
}

function loadImageAsync(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

function loadBridgePBRTextures(
  asphalt2: ReturnType<typeof makeAsphaltTextureSet>,
  asphalt3: ReturnType<typeof makeAsphaltTextureSet>,
  asphaltMats: THREE.MeshStandardMaterial[],
  concreteMats: THREE.MeshStandardMaterial[],
  disposables: THREE.Texture[],
  isDisposed: () => boolean,
): void {
  const loader = new THREE.TextureLoader();
  const configureTileTex = (tex: THREE.Texture, isColor: boolean, repeatX: number, repeatY: number) => {
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    disposables.push(tex);
    return tex;
  };

  // Real CC0 asphalt_02 diffuse + roughness composited cleanly beneath highway lane markings
  loadImageAsync('/textures/asphalt_diff.jpg')
    .then((img) => {
      if (isDisposed()) return;
      asphalt2.applyLoadedDiff(img);
      asphalt3.applyLoadedDiff(img);
    })
    .catch(() => {});

  loadImageAsync('/textures/asphalt_rough.jpg')
    .then((img) => {
      if (isDisposed()) return;
      asphalt2.applyLoadedRough(img);
      asphalt3.applyLoadedRough(img);
    })
    .catch(() => {});

  loader.load(
    '/textures/asphalt_nor.jpg',
    (tex) => {
      if (isDisposed()) {
        tex.dispose();
        return;
      }
      configureTileTex(tex, false, 2, 2);
      for (const m of asphaltMats) {
        m.normalMap = tex;
        m.normalScale.set(0.65, 0.65);
        m.needsUpdate = true;
      }
    },
    undefined,
    () => {},
  );

  // Real CC0 concrete_wall_008 for bridge piers, box girders, parapets & sculpted pylons
  loader.load(
    '/textures/concrete_diff.jpg',
    (tex) => {
      if (isDisposed()) {
        tex.dispose();
        return;
      }
      configureTileTex(tex, true, 1, 1);
      for (const m of concreteMats) {
        m.map = tex;
        m.needsUpdate = true;
      }
    },
    undefined,
    () => {},
  );
  loader.load(
    '/textures/concrete_nor.jpg',
    (tex) => {
      if (isDisposed()) {
        tex.dispose();
        return;
      }
      configureTileTex(tex, false, 1, 1);
      for (const m of concreteMats) {
        m.normalMap = tex;
        m.normalScale.set(0.55, 0.55);
        m.needsUpdate = true;
      }
    },
    undefined,
    () => {},
  );
  loader.load(
    '/textures/concrete_rough.jpg',
    (tex) => {
      if (isDisposed()) {
        tex.dispose();
        return;
      }
      configureTileTex(tex, false, 1, 1);
      for (const m of concreteMats) {
        m.roughnessMap = tex;
        m.needsUpdate = true;
      }
    },
    undefined,
    () => {},
  );
}

function makeLightPoolTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,220,150,0.42)');
  grad.addColorStop(0.42, 'rgba(255,205,120,0.16)');
  grad.addColorStop(1, 'rgba(255,190,95,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return tex;
}

/**
 * True per-pixel exponential Gaussian glow + crisp core hotspot, clamping strictly
 * to zero before r=0.98 so additive billboards never show square quad borders.
 */
function makeGaussianGlowTexture(
  innerRgb: [number, number, number],
  midRgb: [number, number, number],
  outerRgb: [number, number, number],
  coreBoost: number,
  disposables: THREE.Texture[],
): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = (size - 1) * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r2 = dx * dx + dy * dy;
      const r = Math.sqrt(r2);
      const idx = (y * size + x) * 4;
      if (r >= 0.99) {
        data[idx] = outerRgb[0];
        data[idx + 1] = outerRgb[1];
        data[idx + 2] = outerRgb[2];
        data[idx + 3] = 0;
        continue;
      }
      // Smooth window taper to strictly 0 at edge
      const edgeT = Math.max(0, Math.min(1, (0.99 - r) / 0.22));
      const edgeWin = edgeT * edgeT * (3 - 2 * edgeT);
      const halo = Math.exp(-r2 * 8.5);
      const core = Math.exp(-r2 * 44.0) * coreBoost;
      const alpha = Math.min(1, (halo * 0.62 + core) * edgeWin);

      let cr: number;
      let cg: number;
      let cb: number;
      if (r < 0.28) {
        const t = r / 0.28;
        cr = innerRgb[0] + (midRgb[0] - innerRgb[0]) * t;
        cg = innerRgb[1] + (midRgb[1] - innerRgb[1]) * t;
        cb = innerRgb[2] + (midRgb[2] - innerRgb[2]) * t;
      } else {
        const t = Math.min(1, (r - 0.28) / 0.7);
        cr = midRgb[0] + (outerRgb[0] - midRgb[0]) * t;
        cg = midRgb[1] + (outerRgb[1] - midRgb[1]) * t;
        cb = midRgb[2] + (outerRgb[2] - midRgb[2]) * t;
      }

      data[idx] = Math.round(cr);
      data[idx + 1] = Math.round(cg);
      data[idx + 2] = Math.round(cb);
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  disposables.push(tex);
  return tex;
}

/**
 * Custom instanced camera-facing billboard ShaderMaterial compatible with
 * MapLibre custom layers (where camera.matrixWorldInverse is identity and
 * projectionMatrix holds P * V * M at ~2.6e-8 Mercator scale).
 */
function createGlowBillboardMaterial(
  tex: THREE.CanvasTexture,
  initialOpacity: number,
  tintHex = 0xffffff,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex },
      uOpacity: { value: initialOpacity },
      uColor: { value: new THREE.Color(tintHex) },
      uScale: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uScale;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        mat4 vp = projectionMatrix * modelViewMatrix;
        vec3 r0 = vec3(vp[0][0], vp[1][0], vp[2][0]);
        vec3 r1 = vec3(vp[0][1], vp[1][1], vp[2][1]);
        vec3 r3 = vec3(vp[0][3], vp[1][3], vp[2][3]);
        // Normalize magnitude before dot/length so Mercator ~2.6e-8 scales never underflow
        float normK = max(max(abs(r3.x), max(abs(r3.y), abs(r3.z))), 1e-30);
        vec3 s0 = r0 / normK;
        vec3 s1 = r1 / normK;
        vec3 s3 = r3 / normK;
        vec3 fwd = s3 / max(length(s3), 1e-12);
        vec3 rightRaw = s0 - dot(s0, fwd) * fwd;
        vec3 upRaw = s1 - dot(s1, fwd) * fwd;
        vec3 camRight = rightRaw / max(length(rightRaw), 1e-12);
        vec3 camUp = upRaw / max(length(upRaw), 1e-12);

        #ifdef USE_INSTANCING
          vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float sx = length(instanceMatrix[0].xyz) * uScale;
          float sy = length(instanceMatrix[1].xyz) * uScale;
        #else
          vec3 center = vec3(0.0);
          float sx = uScale;
          float sy = uScale;
        #endif

        vec3 worldPos = center + camRight * (position.x * sx) + camUp * (position.y * sy);
        gl_Position = vp * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float a = tex.a * uOpacity;
        if (a < 0.004) discard;
        gl_FragColor = vec4(tex.rgb * uColor, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/**
 * Weathered Indian NHAI alternating black-and-white crash-barrier / kerb stripes.
 * U repeats along roadway (~2.6m per black+white cycle); V runs bottom (0) to top (1).
 */
function makeKerbStripeTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const w = 256;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  // Off-white lime paint block + matte charcoal black paint block
  ctx.fillStyle = '#d7dbe0';
  ctx.fillRect(0, 0, w / 2, h);
  ctx.fillStyle = '#20242a';
  ctx.fillRect(w / 2, 0, w / 2, h);

  // Subtle vertical painted weathering & road-paint grain
  for (let i = 0; i < 650; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const isLightSide = x < w / 2;
    const alpha = 0.05 + Math.random() * 0.09;
    ctx.fillStyle = isLightSide ? `rgba(110,115,120,${alpha})` : `rgba(195,200,206,${alpha * 0.5})`;
    ctx.fillRect(x, y, 2 + Math.random() * 2, 2 + Math.random() * 5);
  }

  // Slight splash grime along asphalt base (bottom edge => UV v=0)
  const grime = ctx.createLinearGradient(0, h, 0, h * 0.45);
  grime.addColorStop(0, 'rgba(32, 30, 28, 0.52)');
  grime.addColorStop(0.55, 'rgba(48, 44, 38, 0.16)');
  grime.addColorStop(1, 'rgba(48, 44, 38, 0)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, h * 0.45, w, h * 0.55);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  disposables.push(tex);
  return tex;
}

/**
 * Modular steel finger-plate & recessed neoprene expansion joint strip across bridge decks.
 * U spans road width, V spans direction of travel.
 */
function makeExpansionJointTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const w = 256;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Dark asphalt-edge transition borders
  ctx.fillStyle = '#252930';
  ctx.fillRect(0, 0, w, h);

  // Twin brushed galvanized steel nosing plates (leading + trailing edges)
  const plateGradTop = ctx.createLinearGradient(0, 3, 0, 24);
  plateGradTop.addColorStop(0, '#6e7782');
  plateGradTop.addColorStop(0.5, '#adb6c0');
  plateGradTop.addColorStop(1, '#79828d');
  ctx.fillStyle = plateGradTop;
  ctx.fillRect(0, 3, w, 20);

  const plateGradBot = ctx.createLinearGradient(0, 41, 0, 61);
  plateGradBot.addColorStop(0, '#79828d');
  plateGradBot.addColorStop(0.5, '#adb6c0');
  plateGradBot.addColorStop(1, '#6e7782');
  ctx.fillStyle = plateGradBot;
  ctx.fillRect(0, 41, w, 20);

  // Recessed black neoprene seal gap + interlocking steel comb fingers
  ctx.fillStyle = '#111419';
  ctx.fillRect(0, 23, w, 18);
  ctx.fillStyle = '#9aa3ae';
  for (let x = 0; x < w; x += 16) {
    ctx.fillRect(x + 1, 22, 6, 13);
    ctx.fillRect(x + 9, 29, 6, 13);
  }
  // Highlight edge sheen + anchor bolt heads on steel nosing plates
  ctx.fillStyle = '#282f38';
  for (let x = 8; x < w; x += 24) {
    ctx.beginPath();
    ctx.arc(x, 12, 2.2, 0, Math.PI * 2);
    ctx.arc(x, 52, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  disposables.push(tex);
  return tex;
}

/**
 * Yellow/black diagonal hazard bollard wrap + top white reflective band.
 */
function makeBollardStripeTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f2b705';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#181c22';
  for (let y = -s; y < s * 2; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(s, y + 32);
    ctx.lineTo(s, y + 50);
    ctx.lineTo(0, y + 18);
    ctx.closePath();
    ctx.fill();
  }
  // Dark concrete-mounted rubber collar at bottom
  ctx.fillStyle = '#22262d';
  ctx.fillRect(0, s - 16, s, 16);
  // Crisp top retro-reflective white collar band
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(0, 12, s, 14);
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, s, 8);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  disposables.push(tex);
  return tex;
}

/**
 * Bold Indian NHAI split-gore hazard chevron sign (<<< | >>>).
 */
function makeChevronPlateTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f4b806';
  ctx.fillRect(0, 0, w, h);

  // Outer black border frame
  ctx.strokeStyle = '#181c22';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  // Diverging black chevrons pointing left and right away from split nose
  ctx.fillStyle = '#181c22';
  const drawChevron = (cx: number, dir: -1 | 1) => {
    ctx.beginPath();
    ctx.moveTo(cx + dir * 20, 16);
    ctx.lineTo(cx, 64);
    ctx.lineTo(cx + dir * 20, 112);
    ctx.lineTo(cx - dir * 6, 112);
    ctx.lineTo(cx - dir * 26, 64);
    ctx.lineTo(cx - dir * 6, 16);
    ctx.closePath();
    ctx.fill();
  };
  drawChevron(54, 1);
  drawChevron(96, 1);
  drawChevron(202, -1);
  drawChevron(160, -1);
  // Central vertical divider bar
  ctx.fillRect(123, 14, 10, 100);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  disposables.push(tex);
  return tex;
}

/**
 * Elongated boat-nose ambient base shadow + darkened tide-water reflection apron
 * (long axis horizontal along U to align directly with East-West cutwater prows).
 */
function makePierWaterAOTexture(disposables: THREE.Texture[]): THREE.CanvasTexture {
  const w = 256;
  const h = 192;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const cx = (w - 1) * 0.5;
  const cy = (h - 1) * 0.5;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x - cx) / cx;
      const ny = (y - cy) / cy;
      // Slightly diamond-rounded cutwater footprint (narrower toward East-West prows)
      const prowSquash = 1.0 + 0.28 * Math.min(1, Math.abs(nx));
      const d = Math.hypot(nx, ny * prowSquash);
      const idx = (y * w + x) * 4;
      if (d >= 0.99) {
        data[idx] = 8;
        data[idx + 1] = 20;
        data[idx + 2] = 28;
        data[idx + 3] = 0;
        continue;
      }
      // Deep estuary contact occlusion hugging the concrete pile cap + soft outward falloff
      const innerShadow = Math.exp(-Math.pow(d / 0.56, 3.0)) * 0.86;
      const tideBand = Math.exp(-Math.pow(Math.abs(d - 0.63) / 0.14, 2.0)) * 0.34;
      const outerFade = Math.max(0, Math.min(1, (0.99 - d) / 0.36));
      const win = outerFade * outerFade * (3 - 2 * outerFade);

      // Subtle broken tidal ripple highlight hugging just past the wet cutwater skirt
      const angle = Math.atan2(ny, nx);
      const rippleNoise = 0.5 + 0.5 * Math.sin(angle * 7.0 + d * 18.0) * Math.cos(angle * 5.0 - d * 9.0);
      const foam = Math.exp(-Math.pow((d - 0.54) / 0.055, 2.0)) * (0.08 + 0.16 * rippleNoise) * win;

      const darkAlpha = Math.min(0.92, (innerShadow + tideBand) * win);
      const foamMix = foam / Math.max(0.05, darkAlpha + foam);
      data[idx] = Math.round(12 + (195 - 12) * foamMix);
      data[idx + 1] = Math.round(26 + (220 - 26) * foamMix);
      data[idx + 2] = Math.round(36 + (230 - 36) * foamMix);
      data[idx + 3] = Math.round(Math.min(1, darkAlpha + foam * 0.45) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  disposables.push(tex);
  return tex;
}

function makeHighwaySignTexture(
  title: string,
  subline: string,
  routeBadge: string,
  disposables: THREE.Texture[],
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  // Authentic Indian NHAI highway green sign board
  ctx.fillStyle = '#0d5e3c';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 492, 172);
  // Yellow NH route shield on left
  ctx.fillStyle = '#facc15';
  ctx.fillRect(28, 38, 86, 62);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.strokeRect(28, 38, 86, 62);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(routeBadge, 71, 79);
  // Main highway destination text
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText(title, 134, 80);
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#e2f7ec';
  ctx.fillText(subline, 134, 132);
  // Subtle upward arrows
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 36px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('↑', 71, 146);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  disposables.push(tex);
  return tex;
}

function makeWaterfallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 128;
    const w = 2 + Math.random() * 8;
    const y = Math.random() * 256;
    const h = 35 + Math.random() * 90;
    const alpha = 0.25 + Math.random() * 0.55;
    ctx.fillStyle = `rgba(235, 248, 255, ${alpha})`;
    ctx.fillRect(x, y, w, h);
    if (y + h > 256) ctx.fillRect(x, 0, w, y + h - 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeOrientedCylinder(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rTop: number,
  rBot: number,
  radialSegments: number,
  mat: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, radialSegments, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function createBoatNoseShape(halfW: number, halfL: number, noseLen: number): THREE.Shape {
  const bodyL = Math.max(0.5, halfL - noseLen);
  const s = new THREE.Shape();
  s.moveTo(-halfW, -bodyL);
  s.lineTo(0, -halfL);
  s.lineTo(halfW, -bodyL);
  s.lineTo(halfW, bodyL);
  s.lineTo(0, halfL);
  s.lineTo(-halfW, bodyL);
  s.closePath();
  return s;
}

/**
 * Loft a chamfered rectangular cross-section smoothly along a 3D CatmullRomCurve3
 * so curved bridge pylons read as sculpted architectural concrete, not round pipes.
 */
function createLoftedTowerLegGeometry(
  curve: THREE.CatmullRomCurve3,
  segments: number,
  widthAtT: (t: number) => number,
  depthAtT: (t: number) => number,
  chamferFrac = 0.24,
): THREE.BufferGeometry {
  const rings: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pts = curve.getPoints(segments);
  const ringCount = 8; // chamfered octagon

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = pts[i];
    const hw = widthAtT(t) * 0.5;
    const hd = depthAtT(t) * 0.5;
    const c = Math.min(hw, hd) * chamferFrac * 2;
    const tan = curve.getTangent(t).normalize();
    // Lateral right vector stays aligned near local X (bridge cross-axis)
    const refZ = new THREE.Vector3(0, 0, 1);
    const right = new THREE.Vector3().crossVectors(tan, refZ).normalize();
    const fwd = new THREE.Vector3().crossVectors(right, tan).normalize();

    const profile: Array<[number, number]> = [
      [-hw + c, -hd],
      [hw - c, -hd],
      [hw, -hd + c],
      [hw, hd - c],
      [hw - c, hd],
      [-hw + c, hd],
      [-hw, hd - c],
      [-hw, -hd + c],
    ];
    const vCoord = t * 14;
    for (let k = 0; k < ringCount; k++) {
      const [ox, oz] = profile[k];
      rings.push(
        p.x + right.x * ox + fwd.x * oz,
        p.y + right.y * ox + fwd.y * oz,
        p.z + right.z * ox + fwd.z * oz,
      );
      uvs.push(k / ringCount * 2, vCoord);
    }
    if (i < segments) {
      const b = i * ringCount;
      const n = b + ringCount;
      for (let k = 0; k < ringCount; k++) {
        const kn = (k + 1) % ringCount;
        indices.push(b + k, b + kn, n + k, b + kn, n + kn, n + k);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(rings, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createCobraArmGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.08, 0.9, 0),
    new THREE.Vector3(0.55, 1.55, 0),
    new THREE.Vector3(1.45, 1.72, 0),
    new THREE.Vector3(2.15, 1.62, 0),
  ]);
  return new THREE.TubeGeometry(curve, 8, 0.085, 6, false);
}

function resamplePolyline(pts: Vec2Point[], stepM: number): Vec2Point[] {
  if (pts.length < 2) return pts;
  const out: Vec2Point[] = [pts[0]];
  const total = pts[pts.length - 1].dist;
  let segIdx = 0;
  for (let d = stepM; d < total; d += stepM) {
    while (segIdx < pts.length - 2 && pts[segIdx + 1].dist < d) segIdx++;
    const a = pts[segIdx];
    const b = pts[segIdx + 1];
    const span = Math.max(0.001, b.dist - a.dist);
    const t = Math.max(0, Math.min(1, (d - a.dist) / span));
    out.push({
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      lon: a.lon + (b.lon - a.lon) * t,
      lat: a.lat + (b.lat - a.lat) * t,
      dist: d,
    });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function convertSpan(
  rawPts: Array<[number, number]>,
  loc: ReturnType<typeof makeMercatorLocalizer>,
): Vec2Point[] {
  const out: Vec2Point[] = [];
  let acc = 0;
  for (let i = 0; i < rawPts.length; i++) {
    const [lon, lat] = rawPts[i];
    const p = loc.toLocal(lon, lat);
    if (i > 0) {
      acc += Math.hypot(p.x - out[i - 1].x, p.z - out[i - 1].z);
    }
    out.push({ x: p.x, z: p.z, lon, lat, dist: acc });
  }
  return out;
}

const smoothstep01 = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

// Continuous corridor families prevent dips where OSM splits a single bridge across multiple ways.
const ATAL_CHAIN_IDS = new Set([
  837098406, 658699077, // Atal Setu main cable-stayed carriageways
  759633066, 691631670, 691631672, // south Mandovi approach ramps joined to Atal Setu
  812658839, 691631669, // north Mandovi approach ramps joined to Atal Setu
]);

const ZUARI_CHAIN_IDS = new Set([
  759634255, 1009939434, // New Zuari main cable-stayed carriageways
  1009939435, 1235818132, // south elevated viaducts
  1381303044, 1381303045, 1381303046, 1381299855, // south transition viaducts
  1178275425, 1381299847, // north transition viaducts
]);

function computeAtalCorridorHeight(
  lat: number,
  lon: number,
  getElevationM?: (lat: number, lon: number) => number,
): number {
  // Smooth arch peaking at ~29.5m above Mandovi navigation channel (15.5019), descending cleanly to ground at both banks
  const northRamp = smoothstep01((15.51618 - lat) / (15.51618 - 15.5062));
  const southRamp = smoothstep01((lat - 15.49395) / (15.4980 - 15.49395));
  const ramp = Math.min(northRamp, southRamp);
  const riverT = Math.max(0, Math.min(1, 1 - Math.abs(lat - 15.5019) / 0.0056));
  const arch = smoothstep01(riverT);
  const baseY = 0.8 + ramp * 16.5 + arch * 12.2;
  if (getElevationM) {
    const terr = Math.max(0, getElevationM(lat, lon));
    return Math.max(baseY, terr + 1.3 * Math.max(0.25, ramp) + 0.5);
  }
  return baseY;
}

function computeZuariCorridorHeight(
  lat: number,
  lon: number,
  getElevationM?: (lat: number, lon: number) => number,
): number {
  // Seamless single corridor from Cortalim (15.38229) over 30.5m Zuari main channel (15.4123) to Bambolim (15.42342)
  const southRamp = smoothstep01((lat - 15.38229) / (15.3862 - 15.38229));
  const northRamp = smoothstep01((15.42342 - lat) / (15.42342 - 15.4192));
  const ramp = Math.min(southRamp, northRamp);
  const viaductBase = 1.0 + ramp * 15.6;
  // Gentle extra elevation approaching main cable-stayed towers (15.4055 -> 15.4195)
  const riverT = Math.max(0, Math.min(1, 1 - Math.abs(lat - 15.4123) / 0.0068));
  const arch = smoothstep01(riverT);
  const baseY = viaductBase + arch * 13.9;
  if (getElevationM) {
    const terr = Math.max(0, getElevationM(lat, lon));
    return Math.max(baseY, terr + 1.7 * Math.max(0.25, ramp) + 0.6);
  }
  return baseY;
}

function computeSpanHeights(
  span: BridgeSpanData,
  pts: Vec2Point[],
  getElevationM?: (lat: number, lon: number) => number,
): number[] {
  const totalDist = pts[pts.length - 1].dist;
  if (ATAL_CHAIN_IDS.has(span.id)) {
    return pts.map((pt) => computeAtalCorridorHeight(pt.lat, pt.lon, getElevationM));
  }
  if (ZUARI_CHAIN_IDS.has(span.id)) {
    return pts.map((pt) => computeZuariCorridorHeight(pt.lat, pt.lon, getElevationM));
  }
  if (span.id === 812658835) {
    // South Mandovi connector leading from bank (15.49395) to Old Mandovi deck (15.49860)
    return pts.map((pt) => {
      const t = smoothstep01((pt.lat - 15.49395) / (15.49860 - 15.49395));
      const baseY = 0.8 + t * 10.6;
      const terr = getElevationM ? Math.max(0, getElevationM(pt.lat, pt.lon)) : 0;
      return Math.max(baseY, terr + 0.9);
    });
  }
  // Old Mandovi parallel bridges sit ~15m lower than Atal Setu (~14.5m crest)
  const isOldMandovi = span.id === 85192605 || span.id === 156468722;
  const isOldZuari = span.id === 45078433 || span.id === 156594426;

  return pts.map((pt) => {
    const rampLen = Math.min(130, Math.max(25, totalDist * 0.32));
    const edgeT = Math.min(pt.dist / rampLen, (totalDist - pt.dist) / rampLen, 1);
    const ramp = 0.5 - 0.5 * Math.cos(Math.max(0, edgeT) * Math.PI);
    let baseY: number;
    if (isOldMandovi) {
      baseY = 1.6 + ramp * 12.9;
    } else if (isOldZuari) {
      baseY = 2.0 + ramp * 13.5;
    } else if (span.style === 'concrete_viaduct') {
      const scale = Math.min(1, totalDist / 380);
      baseY = 1.0 + ramp * (5.5 + 8.5 * scale);
    } else {
      const spanScale = Math.min(1, Math.max(0.22, totalDist / 520));
      baseY = 0.6 + ramp * (11.8 * spanScale);
    }
    if (getElevationM && totalDist > 160) {
      const terr = Math.max(0, getElevationM(pt.lat, pt.lon));
      return Math.max(baseY, terr + 1.1 * Math.max(0.2, ramp) + 0.45);
    }
    return baseY;
  });
}

function getBridgeDeckWidth(span: BridgeSpanData): number {
  if (span.style === 'atal_setu') return 8.4; // sep=11.03m => crisp 2.63m median slot (total ~20.6m)
  if (span.style === 'new_zuari') return 11.6; // north sep=14.32m => 2.72m gap; plaza sep=44-46m
  if (span.style === 'concrete_viaduct') return 9.2; // south sep=10.28m => crisp 1.08m gap
  const n = span.name.toLowerCase();
  if (n.includes('dom jo')) return 7.4; // sep=9.74m
  if (n.includes('old patto')) return 8.2;
  if (n.includes('canacona')) return 8.6; // sep=10.94m
  if (n.includes('colvale')) return 9.0; // sep=14.73m
  if (n.includes('mandovi')) return 8.8; // joined ramps next to Atal Setu
  if (n.includes('zuari')) return 9.6;
  return 9.2; // Siolim etc.
}

function recordDeckSegments(
  out: BridgeDeckSeg[],
  pts: Vec2Point[],
  heights: number[],
  width: number,
): void {
  const halfW = width * 0.5 + 3.0; // smooth snap margin near parapets
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 0.01) continue;
    out.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, ay: heights[i], by: heights[i + 1], halfW, lenSq });
  }
}

function findPointAtLat(pts: Vec2Point[], targetLat: number): { pt: Vec2Point; dir: THREE.Vector3 } | null {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if ((a.lat <= targetLat && b.lat >= targetLat) || (b.lat <= targetLat && a.lat >= targetLat)) {
      const span = b.lat - a.lat;
      const t = Math.abs(span) < 1e-9 ? 0 : (targetLat - a.lat) / span;
      const pt: Vec2Point = {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        lon: a.lon + (b.lon - a.lon) * t,
        lat: targetLat,
        dist: a.dist + (b.dist - a.dist) * t,
      };
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.max(1e-6, Math.hypot(dx, dz));
      const sign = dz >= 0 ? 1 : -1;
      return { pt, dir: new THREE.Vector3((dx / len) * sign, 0, (dz / len) * sign) };
    }
  }
  return null;
}

function findPointByDist(pts: Vec2Point[], targetDist: number): Vec2Point | null {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (targetDist >= a.dist && targetDist <= b.dist) {
      const t = Math.max(0, Math.min(1, (targetDist - a.dist) / Math.max(0.001, b.dist - a.dist)));
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        lon: a.lon + (b.lon - a.lon) * t,
        lat: a.lat + (b.lat - a.lat) * t,
        dist: targetDist,
      };
    }
  }
  return null;
}

function createCrossSectionGeometry(
  pts: Vec2Point[],
  heights: number[],
  width: number,
  baseGirderDepth: number,
  parapetH: number,
  pierSpacingM: number,
  railStyle: 'concrete_parapet' | 'zuari_steel',
  kerbCollector?: RibbonCollector,
): { deckGeo: THREE.BufferGeometry; concreteGeo: THREE.BufferGeometry; railGeo: THREE.BufferGeometry } {
  const halfW = width / 2;
  const soffitHalfW = width * 0.30;
  const fasciaOverhang = railStyle === 'zuari_steel' ? 0.55 : 0.68;

  const dPos: number[] = [];
  const dUv: number[] = [];
  const dIdx: number[] = [];

  const cPos: number[] = [];
  const cUv: number[] = [];
  const cIdx: number[] = [];

  const rPos: number[] = [];
  const rIdx: number[] = [];

  const getRight = (i: number): { rx: number; rz: number } => {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tl = Math.max(1e-6, Math.hypot(tx, tz));
    tx /= tl;
    tz /= tl;
    return { rx: tz, rz: -tx };
  };

  // Precompute kerb stripe base indices when emitting into the shared 1-draw-call collector
  const kerbProfile: Array<[number, number, number]> =
    railStyle === 'zuari_steel'
      ? [
          [halfW - 0.055, 0.055, 0.0],
          [halfW - 0.055, 0.365, 0.65],
          [halfW + 0.14, 0.382, 1.0],
        ]
      : [
          [halfW - 0.055, 0.055, 0.0],
          [halfW - 0.055, 0.46, 1.0],
        ];
  const kStride = kerbProfile.length;
  const kStartL = kerbCollector ? kerbCollector.pos.length / 3 : 0;
  const kStartR = kerbCollector ? kStartL + pts.length * kStride : 0;
  if (kerbCollector) {
    for (const sideSign of [-1, 1]) {
      const stripStart = sideSign === -1 ? kStartL : kStartR;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const y = heights[i];
        const { rx, rz } = getRight(i);
        const uKerb = p.dist / 2.6; // ~1.3m white + 1.3m black NHAI stripe pitch
        for (let k = 0; k < kStride; k++) {
          const [ox, oy, vCoord] = kerbProfile[k];
          kerbCollector.pos.push(p.x + rx * sideSign * ox, y + oy, p.z + rz * sideSign * ox);
          kerbCollector.uv.push(uKerb, vCoord);
        }
        if (i < pts.length - 1) {
          for (let k = 0; k < kStride - 1; k++) {
            const b = stripStart + i * kStride + k;
            const n = b + kStride;
            kerbCollector.idx.push(b, b + 1, n, b + 1, n + 1, n);
          }
        }
      }
    }
  }

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const y = heights[i];
    const { rx, rz } = getRight(i);
    const vDeck = p.dist / 14;
    const vConc = p.dist / 6.0;

    // Classic haunched box-girder depth modulation (deeper near pier stations!)
    const pierPhase = Math.abs(Math.sin((p.dist - 45) * Math.PI / Math.max(30, pierSpacingM)));
    const haunch = Math.pow(1 - pierPhase, 2.2) * (baseGirderDepth * 0.42);
    const gDepth = baseGirderDepth + haunch;

    // Asphalt driving deck
    dPos.push(p.x - rx * halfW, y + 0.05, p.z - rz * halfW);
    dPos.push(p.x + rx * halfW, y + 0.05, p.z + rz * halfW);
    dUv.push(0, vDeck, 1, vDeck);

    if (i < pts.length - 1) {
      const b = i * 2;
      dIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }

    // 12-point cantilevered wing box-girder cross-section with drip-edge fascia
    const ph = railStyle === 'zuari_steel' ? 0.36 : parapetH;
    const pOuter = railStyle === 'zuari_steel' ? 0.44 : 0.56;
    const ring: Array<[number, number, number]> = [
      [-halfW - pOuter, y + ph, 0],
      [-halfW + 0.02, y + ph, 0.14],
      [-halfW + 0.02, y, 0.35],
      [-halfW - fasciaOverhang, y - 0.38, 0.62],
      [-halfW * 0.68, y - 0.88, 0.95],
      [-soffitHalfW, y - gDepth, 1.45],
      [soffitHalfW, y - gDepth, 2.55],
      [halfW * 0.68, y - 0.88, 3.05],
      [halfW + fasciaOverhang, y - 0.38, 3.38],
      [halfW - 0.02, y, 3.65],
      [halfW - 0.02, y + ph, 3.86],
      [halfW + pOuter, y + ph, 4.0],
    ];
    for (const [off, py, uNorm] of ring) {
      cPos.push(p.x + rx * off, py, p.z + rz * off);
      cUv.push(uNorm, vConc);
    }

    if (i < pts.length - 1) {
      const base = i * 12;
      const nxt = base + 12;
      // Outer L parapet + top + inner + drip wing + slanted web + soffit + R web + wing + inner + top + outer
      const segs = [
        [0, 3], [1, 0], [2, 1],
        [3, 4], [4, 5], [5, 6], [6, 7], [7, 8],
        [8, 11], [11, 10], [10, 9],
      ];
      for (const [a, b] of segs) {
        cIdx.push(base + a, base + b, nxt + a, base + b, nxt + b, nxt + a);
      }
    }

    // Horizontal galvanized steel crash rails (double-rail on concrete parapet; triple-rail open wind-friendly barrier on New Zuari!)
    const railOffsets = railStyle === 'zuari_steel'
      ? [y + ph + 0.34, y + ph + 0.68, y + ph + 1.02]
      : [y + ph + 0.30, y + ph + 0.62];
    const railHalfH = 0.055;
    const stridePerSide = railOffsets.length * 2;
    for (const sideSign of [-1, 1]) {
      const ox = sideSign * (halfW + (railStyle === 'zuari_steel' ? 0.22 : 0.28));
      for (const ry of railOffsets) {
        rPos.push(p.x + rx * ox, ry - railHalfH, p.z + rz * ox);
        rPos.push(p.x + rx * ox, ry + railHalfH, p.z + rz * ox);
      }
    }
    if (i < pts.length - 1) {
      const rb = i * stridePerSide * 2;
      const nxtRb = rb + stridePerSide * 2;
      for (let k = 0; k < railOffsets.length * 2; k++) {
        const b = rb + k * 2;
        const n = nxtRb + k * 2;
        rIdx.push(b, b + 1, n, b + 1, n + 1, n);
      }
    }
  }

  // Close start & end concrete box-girder end diaphragms cleanly
  if (pts.length >= 2) {
    for (const b of [0, (pts.length - 1) * 12]) {
      cIdx.push(
        b + 2, b + 3, b + 8,
        b + 2, b + 8, b + 9,
        b + 3, b + 4, b + 7,
        b + 3, b + 7, b + 8,
        b + 4, b + 5, b + 6,
        b + 4, b + 6, b + 7,
      );
    }
  }

  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dUv, 2));
  deckGeo.setIndex(dIdx);
  deckGeo.computeVertexNormals();

  const concreteGeo = new THREE.BufferGeometry();
  concreteGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  concreteGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  concreteGeo.setIndex(cIdx);
  concreteGeo.computeVertexNormals();

  const railGeo = new THREE.BufferGeometry();
  railGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  railGeo.setIndex(rIdx);
  railGeo.computeVertexNormals();

  return { deckGeo, concreteGeo, railGeo };
}

function addConcreteAbutment(
  group: THREE.Group,
  pt: Vec2Point,
  nextPt: Vec2Point,
  y: number,
  width: number,
  mat: THREE.Material,
  isStart: boolean,
): void {
  const dx = nextPt.x - pt.x;
  const dz = nextPt.z - pt.z;
  const yaw = Math.atan2(dx, dz);
  const sign = isStart ? -1 : 1;
  const len = Math.max(0.001, Math.hypot(dx, dz));
  const tx = (dx / len) * sign;
  const tz = (dz / len) * sign;
  const baseDepth = -4.0;
  const h = Math.max(3.5, y - baseDepth);
  const body = new THREE.Mesh(new THREE.BoxGeometry(width + 2.2, h, 8.5), mat);
  body.position.set(pt.x + tx * 2.2, baseDepth + h * 0.5 - 0.15, pt.z + tz * 2.2);
  body.rotation.y = yaw;
  group.add(body);
}

function addSpanInstancedDetails(
  pts: Vec2Point[],
  heights: number[],
  deckWidth: number,
  pierSpacingM: number,
  lampSpacingM: number,
  parapetH: number,
  railStyle: 'concrete_parapet' | 'zuari_steel',
  isWide: boolean,
  skipPiers: boolean,
  lampOnSides: Array<-1 | 1>,
  buckets: BridgeInstanceBuckets,
  includeLampHalos = false,
  jointSpacingM = 96,
  getElevationM?: (lat: number, lon: number) => number,
): void {
  const total = pts[pts.length - 1].dist;
  let nextPier = 45;
  let nextLamp = 28;
  let nextJoint = total > 85 ? Math.min(62, Math.max(36, total * 0.25)) : total + 1;
  let nextPost = 4;

  const postBaseY = railStyle === 'zuari_steel' ? 0.34 : parapetH;
  const postH = railStyle === 'zuari_steel' ? 1.12 : 0.72;
  const postOffX = deckWidth * 0.5 + (railStyle === 'zuari_steel' ? 0.22 : 0.28);

  const sampleAtDist = (d: number) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (d >= a.dist && d <= b.dist) {
        const t = Math.max(0, Math.min(1, (d - a.dist) / Math.max(0.001, b.dist - a.dist)));
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.max(1e-6, Math.hypot(dx, dz));
        const tx = dx / len;
        const tz = dz / len;
        return {
          x: a.x + dx * t,
          z: a.z + dz * t,
          y: heights[i] + (heights[i + 1] - heights[i]) * t,
          lat: a.lat + (b.lat - a.lat) * t,
          lon: a.lon + (b.lon - a.lon) * t,
          tx,
          tz,
          rx: tz,
          rz: -tx,
          yaw: Math.atan2(tx, tz),
        };
      }
    }
    return null;
  };

  // Vertical galvanized steel stanchion posts every ~4.5m on outer guardrails (single InstancedMesh!)
  const postStep = total > 900 ? 6.5 : 4.5;
  while (nextPost < total - 2) {
    const s = sampleAtDist(nextPost);
    nextPost += postStep;
    if (!s) continue;
    for (const side of [-1, 1]) {
      const px = s.x + s.rx * side * postOffX;
      const pz = s.z + s.rz * side * postOffX;
      buckets.stanchions.push(boxMatrix(px, s.y + postBaseY + postH * 0.5, pz, 0.11, postH, 0.11, s.yaw));
    }
  }

  // Steel modular expansion joint finger plates across asphalt deck (flush w/ polygonOffset)
  while (nextJoint < total - 28) {
    const s = sampleAtDist(nextJoint);
    nextJoint += jointSpacingM;
    if (!s) continue;
    buckets.joints.push(boxMatrix(s.x, s.y + 0.058, s.z, deckWidth + 0.14, 0.026, 0.94, s.yaw));
  }

  // Flared piers + hammerhead caps + boat-nose cutwaters + wet waterline collars + estuary AO
  if (!skipPiers) {
    while (nextPier < total - 36) {
      const s = sampleAtDist(nextPier);
      nextPier += pierSpacingM;
      if (!s) continue;
      const baseDepth = -6;
      const colH = Math.max(4, s.y - 2.1 - baseDepth);
      if (isWide) {
        // Twin flared chamfered columns under wide viaducts
        for (const off of [-deckWidth * 0.24, deckWidth * 0.24]) {
          buckets.pierCols.push(
            boxMatrix(s.x + s.rx * off, baseDepth + colH * 0.5, s.z + s.rz * off, 1.85, colH, 2.35, s.yaw),
          );
        }
      } else {
        buckets.pierCols.push(boxMatrix(s.x, baseDepth + colH * 0.5, s.z, 2.2, colH, 2.8, s.yaw));
      }
      buckets.pierCaps.push(boxMatrix(s.x, s.y - 2.4, s.z, deckWidth * 0.86, 1.85, 3.6, s.yaw));
      buckets.cutwaters.push(boxMatrix(s.x, 0.55, s.z, isWide ? 1.12 : 0.82, 2.6, isWide ? 1.05 : 0.78, s.yaw));
      buckets.wetCollars.push(boxMatrix(s.x, 0.15, s.z, isWide ? 1.15 : 0.85, 1.4, isWide ? 1.08 : 0.81, s.yaw));
      const terr = getElevationM ? getElevationM(s.lat, s.lon) : 0;
      if (terr <= 0.65) {
        // Darkened algae/barnacle tidal band hugging the wet waterline + soft ambient water reflection apron
        buckets.tideBands.push(boxMatrix(s.x, 0.08, s.z, isWide ? 1.18 : 0.88, 0.78, isWide ? 1.11 : 0.84, s.yaw));
        buckets.pierWaterAO.push(
          boxMatrix(s.x, 0.085, s.z, isWide ? 22.0 : 16.2, 1, isWide ? 15.2 : 11.4, s.yaw),
        );
      }
    }
  }

  // Curved cantilevered cobra-arm streetlamps + luminaire heads + warm light pool & billboard halos
  while (nextLamp < total - 15) {
    const s = sampleAtDist(nextLamp);
    nextLamp += lampSpacingM;
    if (!s) continue;
    for (const side of lampOnSides) {
      const lx = s.x + s.rx * side * (deckWidth * 0.5 + 0.34);
      const lz = s.z + s.rz * side * (deckWidth * 0.5 + 0.34);
      buckets.lampPoles.push(boxMatrix(lx, s.y + 3.1, lz, 0.12, 5.6, 0.12, s.yaw));
      // Curve arm points inward toward roadway center (rotate +X to (-rx*side, 0, -rz*side))
      const armRotY = Math.atan2(s.rz * side, -s.rx * side);
      buckets.lampArms.push(boxMatrix(lx, s.y + 5.75, lz, 1.0, 1.0, 1.0, armRotY));
      const headX = lx - s.rx * side * 2.15;
      const headZ = lz - s.rz * side * 2.15;
      buckets.lampHeads.push(boxMatrix(headX, s.y + 7.42, headZ, 0.75, 0.16, 0.36, s.yaw));
      buckets.lampBulbs.push(boxMatrix(headX, s.y + 7.31, headZ, 0.56, 0.08, 0.24, s.yaw));
      buckets.lampPools.push(boxMatrix(headX - s.rx * side * 0.45, s.y + 0.12, headZ - s.rz * side * 0.45, 7.6, 1, 7.6, s.yaw));
      if (includeLampHalos) {
        buckets.lampHalos.push(boxMatrix(headX, s.y + 7.22, headZ, 5.4, 5.4, 1));
      }
    }
  }
}

function addOverheadGantrySign(
  group: THREE.Group,
  pt: Vec2Point,
  yaw: number,
  y: number,
  spanWidth: number,
  signTex: THREE.CanvasTexture,
  steelMat: THREE.Material,
  darkSteelMat: THREE.Material,
): void {
  const g = new THREE.Group();
  g.position.set(pt.x, y, pt.z);
  g.rotation.y = yaw;
  const clearH = 6.8;
  const postOff = spanWidth * 0.5 + 0.85;
  for (const s of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, clearH + 1.8, 8), steelMat);
    col.position.set(s * postOff, (clearH + 1.8) * 0.5, 0);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.9, 0.95), darkSteelMat);
    foot.position.set(s * postOff, 0.45, 0);
    g.add(col, foot);
  }
  const beamW = postOff * 2 + 0.5;
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(beamW, 0.26, 0.26), steelMat);
  topBar.position.set(0, clearH + 1.25, 0);
  const botBar = new THREE.Mesh(new THREE.BoxGeometry(beamW, 0.26, 0.26), steelMat);
  botBar.position.set(0, clearH + 0.25, 0);
  g.add(topBar, botBar);
  for (let x = -postOff + 0.8; x < postOff - 0.5; x += 2.2) {
    const diag = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.35, 0.11), steelMat);
    diag.position.set(x, clearH + 0.75, 0);
    diag.rotation.z = 0.68;
    g.add(diag);
  }
  const signW = Math.min(8.6, spanWidth * 0.72);
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.42,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(signW, 2.35, 0.18), [
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    signMat,
    signMat,
  ]);
  board.position.set(0, clearH + 0.78, 0.2);
  g.add(board);
  group.add(g);
}

interface CruisingBoat {
  mesh: THREE.Group;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  speed: number;
  phase: number;
}

interface LightingRefs {
  lampMat: THREE.MeshStandardMaterial;
  lampPoolMat: THREE.MeshBasicMaterial;
  lampHaloMat: THREE.ShaderMaterial;
  beaconHaloMat: THREE.ShaderMaterial;
  obsHaloMat: THREE.ShaderMaterial;
  pierWaterAOMat: THREE.MeshBasicMaterial;
  pylonAccentMat: THREE.MeshStandardMaterial;
  cableAccentMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  observatoryGlassMat: THREE.MeshPhysicalMaterial;
  obsInteriorMat: THREE.MeshStandardMaterial;
  boatCabinMat: THREE.MeshStandardMaterial;
  waterfallTex: THREE.CanvasTexture;
  lighthouseBeams: THREE.Object3D[];
  cruisingBoats: CruisingBoat[];
  mooredBoats: Array<{ mesh: THREE.Group; phase: number }>;
}

function buildAtalSetuBridge(
  spans: BridgeSpanData[],
  loc: ReturnType<typeof makeMercatorLocalizer>,
  deckSegs: BridgeDeckSeg[],
  buckets: BridgeInstanceBuckets,
  kerbCollector: RibbonCollector,
  materials: {
    asphaltMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteDarkMat: THREE.Material;
    wetConcreteMat: THREE.Material;
    tideBandMat: THREE.Material;
    pylonWhiteMat: THREE.Material;
    steelMat: THREE.Material;
    darkSteelMat: THREE.Material;
    pylonAccentMat: THREE.Material;
    beaconMat: THREE.Material;
  },
  signTex: THREE.CanvasTexture,
  getElevationM?: (lat: number, lon: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'atal-setu-3d';

  const deckWidth = 8.4; // sep=11.03m => crisp 2.63m median slot (20.6m total real width!)
  const resampledPairs: Vec2Point[][] = [];
  const heightPairs: number[][] = [];

  for (const span of spans) {
    const raw = convertSpan(span.pts, loc);
    const pts = resamplePolyline(raw, 26);
    resampledPairs.push(pts);
    const heights = computeSpanHeights(span, pts, getElevationM);
    heightPairs.push(heights);
    recordDeckSegments(deckSegs, pts, heights, deckWidth);

    const { deckGeo, concreteGeo, railGeo } = createCrossSectionGeometry(
      pts,
      heights,
      deckWidth,
      2.35,
      1.05,
      68,
      'concrete_parapet',
      kerbCollector,
    );
    group.add(
      new THREE.Mesh(deckGeo, materials.asphaltMat),
      new THREE.Mesh(concreteGeo, materials.concreteMat),
      new THREE.Mesh(railGeo, materials.steelMat),
    );
    addSpanInstancedDetails(
      pts,
      heights,
      deckWidth,
      68,
      54,
      1.05,
      'concrete_parapet',
      true,
      false,
      [-1], // outer parapet on both opposing carriageways keeps median pylon/cable plane clean
      buckets,
      true, // Atal Setu streetlamp glow halos
      90, // rhythmic modular finger joints matching cable/pier segments
      getElevationM,
    );
  }

  // Continuous central median deck slab + authentic New Jersey profile double-sided barrier bridging the 2.63m median gap
  if (resampledPairs.length >= 2) {
    const [ptsA, ptsB] = resampledPairs;
    const medianPts: Vec2Point[] = [];
    const medianYs: number[] = [];
    const medianSeps: number[] = [];
    for (let i = 0; i < ptsA.length; i++) {
      const a = ptsA[i];
      const b = findPointAtLat(ptsB, a.lat);
      if (!b) continue;
      medianPts.push({
        x: (a.x + b.pt.x) * 0.5,
        z: (a.z + b.pt.z) * 0.5,
        lon: (a.lon + b.pt.lon) * 0.5,
        lat: a.lat,
        dist: a.dist,
      });
      medianYs.push(heightPairs[0][i]);
      medianSeps.push(Math.hypot(b.pt.x - a.x, b.pt.z - a.z));
    }
    if (medianPts.length >= 2) {
      // Sculpted Jersey median profile: base plinth slab + sloped vertical toe -> 55° waist -> 84° top wall
      const mPos: number[] = [];
      const mUv: number[] = [];
      const mIdx: number[] = [];
      const ringProfile: Array<[number, number]> = [
        [-1.36, -0.55],
        [-1.36, 0.08],
        [-0.46, 0.08],
        [-0.42, 0.24],
        [-0.26, 0.52],
        [-0.18, 1.15],
        [0.18, 1.15],
        [0.26, 0.52],
        [0.42, 0.24],
        [0.46, 0.08],
        [1.36, 0.08],
        [1.36, -0.55],
      ];
      for (let i = 0; i < medianPts.length; i++) {
        const p = medianPts[i];
        const y = medianYs[i];
        const prev = medianPts[Math.max(0, i - 1)];
        const next = medianPts[Math.min(medianPts.length - 1, i + 1)];
        const tx = next.x - prev.x;
        const tz = next.z - prev.z;
        const tl = Math.max(1e-6, Math.hypot(tx, tz));
        const rx = tz / tl;
        const rz = -tx / tl;
        for (let k = 0; k < ringProfile.length; k++) {
          const [ox, oy] = ringProfile[k];
          mPos.push(p.x + rx * ox, y + oy, p.z + rz * ox);
          mUv.push(k / ringProfile.length * 2, p.dist / 6.0);
        }
        if (i < medianPts.length - 1) {
          const b = i * ringProfile.length;
          const n = b + ringProfile.length;
          for (let k = 0; k < ringProfile.length - 1; k++) {
            mIdx.push(b + k, b + k + 1, n + k, b + k + 1, n + k + 1, n + k);
          }
        }
      }
      const jerseyGeo = new THREE.BufferGeometry();
      jerseyGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
      jerseyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(mUv, 2));
      jerseyGeo.setIndex(mIdx);
      jerseyGeo.computeVertexNormals();
      group.add(new THREE.Mesh(jerseyGeo, materials.concreteMat));

      // Painted Indian black-and-white stripes along both sloped lower toes of the Jersey median barrier
      const jKerbProfile: Array<[number, number, number]> = [
        [0.495, 0.08, 0.0],
        [0.455, 0.245, 0.45],
        [0.31, 0.49, 1.0],
      ];
      for (const sideSign of [-1, 1]) {
        const kStart = kerbCollector.pos.length / 3;
        for (let i = 0; i < medianPts.length; i++) {
          const p = medianPts[i];
          const y = medianYs[i];
          const prev = medianPts[Math.max(0, i - 1)];
          const next = medianPts[Math.min(medianPts.length - 1, i + 1)];
          const tx = next.x - prev.x;
          const tz = next.z - prev.z;
          const tl = Math.max(1e-6, Math.hypot(tx, tz));
          const rx = tz / tl;
          const rz = -tx / tl;
          const uKerb = p.dist / 2.6;
          for (let k = 0; k < jKerbProfile.length; k++) {
            const [ox, oy, vCoord] = jKerbProfile[k];
            kerbCollector.pos.push(p.x + rx * sideSign * ox, y + oy, p.z + rz * sideSign * ox);
            kerbCollector.uv.push(uKerb, vCoord);
          }
          if (i < medianPts.length - 1) {
            for (let k = 0; k < jKerbProfile.length - 1; k++) {
              const b = kStart + i * jKerbProfile.length + k;
              const n = b + jKerbProfile.length;
              kerbCollector.idx.push(b, b + 1, n, b + 1, n + 1, n);
            }
          }
        }
      }

      // Yellow/black chevron hazard bollards + split-gore sign boards at Atal Setu south & north splitter noses
      const findClearMedianIdx = (fromStart: boolean): number => {
        if (fromStart) {
          for (let i = 0; i < medianPts.length; i++) {
            if (medianSeps[i] >= deckWidth + 2.0) return i;
          }
        } else {
          for (let i = medianPts.length - 1; i >= 0; i--) {
            if (medianSeps[i] >= deckWidth + 2.0) return i;
          }
        }
        return -1;
      };
      for (const fromStart of [true, false]) {
        const idx = findClearMedianIdx(fromStart);
        if (idx < 0) continue;
        const p = medianPts[idx];
        const y = medianYs[idx];
        const prev = medianPts[Math.max(0, idx - 1)];
        const next = medianPts[Math.min(medianPts.length - 1, idx + 1)];
        const tx = next.x - prev.x;
        const tz = next.z - prev.z;
        const tl = Math.max(1e-6, Math.hypot(tx, tz));
        const ux = tx / tl;
        const uz = tz / tl;
        const rx = uz;
        const rz = -ux;
        const yaw = Math.atan2(ux, uz);
        const dirSign = fromStart ? 1 : -1;
        // Triangle cluster of 3 hazard bollards strictly inside median clearance
        buckets.hazardBollards.push(boxMatrix(p.x, y + 0.68, p.z, 0.21, 1.25, 0.21, yaw));
        buckets.hazardBollards.push(
          boxMatrix(p.x + ux * dirSign * 1.1 + rx * 0.56, y + 0.68, p.z + uz * dirSign * 1.1 + rz * 0.56, 0.21, 1.25, 0.21, yaw),
        );
        buckets.hazardBollards.push(
          boxMatrix(p.x + ux * dirSign * 1.1 - rx * 0.56, y + 0.68, p.z + uz * dirSign * 1.1 - rz * 0.56, 0.21, 1.25, 0.21, yaw),
        );
        buckets.hazardPanels.push(
          boxMatrix(p.x + ux * dirSign * 0.45, y + 1.55, p.z + uz * dirSign * 0.45, 1.48, 0.72, 0.10, yaw),
        );
      }
    }

    // NH-66 overhead gantry signboard portals near both main bridge approaches
    for (const gLat of [15.4976, 15.5061]) {
      const mA = findPointAtLat(ptsA, gLat);
      const mB = findPointAtLat(ptsB, gLat);
      if (!mA || !mB) continue;
      const midPt: Vec2Point = {
        x: (mA.pt.x + mB.pt.x) * 0.5,
        z: (mA.pt.z + mB.pt.z) * 0.5,
        lon: (mA.pt.lon + mB.pt.lon) * 0.5,
        lat: gLat,
        dist: mA.pt.dist,
      };
      const gy = computeAtalCorridorHeight(gLat, midPt.lon, getElevationM);
      addOverheadGantrySign(group, midPt, Math.atan2(mA.dir.x, mA.dir.z), gy, 20.4, signTex, materials.steelMat, materials.darkSteelMat);
    }

    // Atal Setu's 4 iconic single-mast central concrete pylons (~73m tall) + 88 parallel harp-type stay cables!
    const towerLats = [15.4995, 15.50105, 15.5026, 15.50415];
    const boatCapGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(7.2, 13.5, 4.4), {
      depth: 3.4,
      bevelEnabled: true,
      bevelThickness: 0.25,
      bevelSize: 0.22,
      bevelSegments: 2,
    });
    boatCapGeo.rotateX(-Math.PI / 2);
    boatCapGeo.rotateY(Math.PI / 2); // cutwater prows point East-West into Mandovi tide
    const wetGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(7.45, 13.85, 4.5), { depth: 1.8, bevelEnabled: false });
    wetGeo.rotateX(-Math.PI / 2);
    wetGeo.rotateY(Math.PI / 2);
    const tideGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(7.55, 13.98, 4.55), { depth: 1.05, bevelEnabled: false });
    tideGeo.rotateX(-Math.PI / 2);
    tideGeo.rotateY(Math.PI / 2);

    const lowerPierGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(2.4, 5.2, 1.8), { depth: 1, bevelEnabled: false });
    lowerPierGeo.rotateX(-Math.PI / 2);

    const shaftCurveCache = new Map<number, THREE.BufferGeometry>();

    for (const tLat of towerLats) {
      const mA = findPointAtLat(ptsA, tLat);
      const mB = findPointAtLat(ptsB, tLat);
      if (!mA || !mB) continue;

      const midX = (mA.pt.x + mB.pt.x) * 0.5;
      const midZ = (mA.pt.z + mB.pt.z) * 0.5;
      const deckY = computeAtalCorridorHeight(tLat, (mA.pt.lon + mB.pt.lon) * 0.5, getElevationM);
      const yaw = Math.atan2(mA.dir.x, mA.dir.z);
      const pylonTopY = 73.5; // real Atal Setu rises ~70-73m above Mandovi!
      const towerRoot = new THREE.Group();
      towerRoot.position.set(midX, 0, midZ);
      towerRoot.rotation.y = yaw;
      group.add(towerRoot);

      // Boat-nose cutwater marine pile cap + glistening wet tidal collar + dark algae tide band + estuary AO apron
      const pileCap = new THREE.Mesh(boatCapGeo, materials.concreteDarkMat);
      pileCap.position.set(0, -0.6, 0);
      const wetCollar = new THREE.Mesh(wetGeo, materials.wetConcreteMat);
      wetCollar.position.set(0, -0.4, 0);
      const tideBand = new THREE.Mesh(tideGeo, materials.tideBandMat);
      tideBand.position.set(0, -0.45, 0);
      towerRoot.add(pileCap, wetCollar, tideBand);
      buckets.pierWaterAO.push(boxMatrix(midX, 0.09, midZ, 44.0, 1, 27.0, yaw));

      // Massive submerged/tidal flared plinth rising cleanly up to the cross-beam portal
      const plinth = new THREE.Mesh(lowerPierGeo, materials.concreteDarkMat);
      plinth.scale.set(1.0, deckY + 2.5, 1.0);
      plinth.position.set(0, -2.5, 0);
      towerRoot.add(plinth);

      // Sculpted transverse cantilever wing cross-beam tying both carriageways together w/ tapered underside struts
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(20.6, 2.8, 5.2), materials.pylonWhiteMat);
      crossBeam.position.set(0, deckY - 1.9, 0);
      towerRoot.add(crossBeam);
      for (const s of [-1, 1]) {
        const strutA = new THREE.Vector3(s * 1.8, deckY - 9.2, 0);
        const strutB = new THREE.Vector3(s * 8.9, deckY - 2.4, 0);
        towerRoot.add(makeOrientedCylinder(strutA, strutB, 0.72, 1.05, 6, materials.pylonWhiteMat));
      }

      // Single central chamfered concrete pylon mast fitting right inside the 2.63m median slot!
      const shaftKey = Math.round(deckY * 2);
      let upperShaftGeo = shaftCurveCache.get(shaftKey);
      if (!upperShaftGeo) {
        const upperH = pylonTopY - (deckY - 0.5);
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, deckY - 0.5, 0),
          new THREE.Vector3(0, deckY + upperH * 0.45, 0),
          new THREE.Vector3(0, pylonTopY, 0),
        ]);
        upperShaftGeo = createLoftedTowerLegGeometry(
          curve,
          10,
          (t) => 2.25 - 0.72 * t, // strictly < 2.63m median clearance at deck!
          (t) => 5.2 - 1.85 * t,
          0.26,
        );
        shaftCurveCache.set(shaftKey, upperShaftGeo);
      }
      towerRoot.add(new THREE.Mesh(upperShaftGeo, materials.pylonWhiteMat));

      // Chamfered architectural vertical concrete ribs + cool blue/white LED light accent strips on fore/aft spines
      const upperH = pylonTopY - deckY;
      for (const zSide of [-1, 1]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.68, upperH * 0.94, 0.65), materials.pylonWhiteMat);
        rib.position.set(0, deckY + upperH * 0.48, zSide * 2.1);
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.24, upperH * 0.86, 0.14), materials.pylonAccentMat);
        led.position.set(0, deckY + upperH * 0.48, zSide * 2.46);
        towerRoot.add(rib, led);
      }
      for (const xSide of [-1, 1]) {
        const sideLed = new THREE.Mesh(new THREE.BoxGeometry(0.12, upperH * 0.78, 0.42), materials.pylonAccentMat);
        sideLed.position.set(xSide * 0.96, deckY + upperH * 0.46, 0);
        towerRoot.add(sideLed);
      }

      // Upper dark steel cable saddle housing crown + lightning finial + pulsing red aviation beacon + billboard halo
      const saddleBox = new THREE.Mesh(new THREE.BoxGeometry(1.85, 2.2, 3.85), materials.darkSteelMat);
      saddleBox.position.set(0, pylonTopY + 0.8, 0);
      const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.22, 5.2, 6), materials.steelMat);
      finial.position.set(0, pylonTopY + 4.4, 0);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 10), materials.beaconMat);
      beacon.position.set(0, pylonTopY + 7.1, 0);
      towerRoot.add(saddleBox, finial, beacon);
      buckets.beaconHalos.push(boxMatrix(midX, pylonTopY + 7.1, midZ, 11.5, 11.5, 1));

      // Authentic single-central-plane HARP-TYPE stay cables: 11 pairs/pylon × 4 = 88 parallel stay cables!
      const anchorCount = 11;
      const harpTan = Math.tan(0.45); // ~25.8° parallel harp rake so adjacent fans meet neatly at 150m mid-span
      for (const dirSign of [-1, 1]) {
        for (let k = 0; k < anchorCount; k++) {
          const hAboveDeck = 9.5 + k * 2.95; // deckY + 9.5 .. deckY + 39.0
          const pylonY = Math.min(pylonTopY - 1.4, deckY + hAboveDeck);
          const targetOffset = hAboveDeck / harpTan;
          const targetDist = Math.max(25, Math.min(ptsA[ptsA.length - 1].dist - 25, mA.pt.dist + dirSign * targetOffset));
          const aPt = findPointByDist(ptsA, targetDist);
          const bPt = findPointByDist(ptsB, targetDist);
          if (!aPt || !bPt) continue;

          const deckAnchorY = computeAtalCorridorHeight(aPt.lat, aPt.lon, getElevationM) + 0.9;
          const ax = (aPt.x + bPt.x) * 0.5;
          const az = (aPt.z + bPt.z) * 0.5;

          const pTop = new THREE.Vector3(
            midX + mA.dir.x * dirSign * 1.45,
            pylonY,
            midZ + mA.dir.z * dirSign * 1.45,
          );
          const pBot = new THREE.Vector3(ax, deckAnchorY, az);
          buckets.cablesWhite.push(segmentMatrix(pBot, pTop, 0.16));

          // Dark steel vibration damper / anchor boots at BOTH deck median AND pylon shaft!
          const dirN = new THREE.Vector3().subVectors(pTop, pBot).normalize();
          buckets.cableAnchors.push(segmentMatrix(pBot, pBot.clone().addScaledVector(dirN, 2.2), 0.30));
          buckets.cableAnchors.push(segmentMatrix(pTop.clone().addScaledVector(dirN, -1.8), pTop, 0.30));
          // Festival programmable accent LED collar near deck anchor
          buckets.cableAccents.push(segmentMatrix(pBot.clone().addScaledVector(dirN, 2.2), pBot.clone().addScaledVector(dirN, 2.85), 0.25));
        }
      }
    }
  }

  return group;
}

function buildNewZuariBridge(
  spans: BridgeSpanData[],
  loc: ReturnType<typeof makeMercatorLocalizer>,
  deckSegs: BridgeDeckSeg[],
  buckets: BridgeInstanceBuckets,
  kerbCollector: RibbonCollector,
  materials: {
    asphaltMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteDarkMat: THREE.Material;
    wetConcreteMat: THREE.Material;
    tideBandMat: THREE.Material;
    pylonWhiteMat: THREE.Material;
    steelMat: THREE.Material;
    darkSteelMat: THREE.Material;
    pylonAccentMat: THREE.Material;
    beaconMat: THREE.Material;
    observatoryGlassMat: THREE.Material;
    obsInteriorMat: THREE.Material;
  },
  signTex: THREE.CanvasTexture,
  getElevationM?: (lat: number, lon: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'new-zuari-3d';

  const deckWidth = 11.6;
  const resampledPairs: Vec2Point[][] = [];

  for (const span of spans) {
    const raw = convertSpan(span.pts, loc);
    const pts = resamplePolyline(raw, 28);
    resampledPairs.push(pts);
    const heights = computeSpanHeights(span, pts, getElevationM);
    recordDeckSegments(deckSegs, pts, heights, deckWidth);
    const { deckGeo, concreteGeo, railGeo } = createCrossSectionGeometry(
      pts,
      heights,
      deckWidth,
      2.6,
      0.36,
      74,
      'zuari_steel', // real wind-tunnel-rated open steel crash barrier!
      kerbCollector,
    );
    group.add(
      new THREE.Mesh(deckGeo, materials.asphaltMat),
      new THREE.Mesh(concreteGeo, materials.concreteMat),
      new THREE.Mesh(railGeo, materials.steelMat),
    );
    addSpanInstancedDetails(
      pts,
      heights,
      deckWidth,
      74,
      58,
      0.36,
      'zuari_steel',
      true,
      false,
      [-1, 1],
      buckets,
      true, // New Zuari streetlamp glow halos
      96, // modular expansion joints across main span & approaches
      getElevationM,
    );
  }

  // NH-66 overhead gantry signs at north & south approaches of main Zuari span
  if (resampledPairs.length >= 2) {
    const [ptsA, ptsB] = resampledPairs;
    for (const [gLat, spanIdx] of [[15.4090, 0], [15.4162, 1]] as Array<[number, number]>) {
      const m = findPointAtLat(resampledPairs[spanIdx], gLat);
      if (!m) continue;
      const gy = computeZuariCorridorHeight(gLat, m.pt.lon, getElevationM);
      addOverheadGantrySign(group, m.pt, Math.atan2(m.dir.x, m.dir.z), gy, deckWidth, signTex, materials.steelMat, materials.darkSteelMat);
    }

    // Yellow/black chevron hazard bollards & split-gore warning signs at New Zuari plaza split noses
    for (const gLat of [15.4088, 15.4201]) {
      const mA = findPointAtLat(ptsA, gLat);
      const mB = findPointAtLat(ptsB, gLat);
      if (!mA || !mB) continue;
      const yaw = Math.atan2(mA.dir.x, mA.dir.z);
      const ux = mA.dir.x;
      const uz = mA.dir.z;
      const rx = uz;
      const rz = -ux;
      const gy = computeZuariCorridorHeight(gLat, (mA.pt.lon + mB.pt.lon) * 0.5, getElevationM);
      // Place sleek inner kerb bollards cleanly on both carriageway inner splitter shoulders
      for (const [selfPt, otherPt] of [[mA.pt, mB.pt], [mB.pt, mA.pt]] as Array<[Vec2Point, Vec2Point]>) {
        const innerDot = (otherPt.x - selfPt.x) * rx + (otherPt.z - selfPt.z) * rz;
        const innerSign = innerDot >= 0 ? 1 : -1;
        const bx = selfPt.x + rx * innerSign * (deckWidth * 0.5 + 0.24);
        const bz = selfPt.z + rz * innerSign * (deckWidth * 0.5 + 0.24);
        buckets.hazardBollards.push(boxMatrix(bx, gy + 0.98, bz, 0.21, 1.25, 0.21, yaw));
      }
      // Mid-gap gore chevron sign cluster when clear width between decks exceeds 4m
      const sep = Math.hypot(mB.pt.x - mA.pt.x, mB.pt.z - mA.pt.z);
      if (sep >= deckWidth + 4.0) {
        const midX = (mA.pt.x + mB.pt.x) * 0.5;
        const midZ = (mA.pt.z + mB.pt.z) * 0.5;
        const dirSign = gLat < 15.412 ? 1 : -1;
        buckets.hazardBollards.push(boxMatrix(midX, gy + 0.72, midZ, 0.22, 1.35, 0.22, yaw));
        buckets.hazardBollards.push(boxMatrix(midX + ux * dirSign * 1.4 + rx * 0.9, gy + 0.72, midZ + uz * dirSign * 1.4 + rz * 0.9, 0.22, 1.35, 0.22, yaw));
        buckets.hazardBollards.push(boxMatrix(midX + ux * dirSign * 1.4 - rx * 0.9, gy + 0.72, midZ + uz * dirSign * 1.4 - rz * 0.9, 0.22, 1.35, 0.22, yaw));
        buckets.hazardPanels.push(boxMatrix(midX + ux * dirSign * 0.65, gy + 1.65, midZ + uz * dirSign * 0.65, 1.75, 0.85, 0.11, yaw));
      }
    }

    // Goa's iconic Twin 125m Eiffel-inspired Curved A-Frame / Inverted-Y Observatory Towers!
    // At 15.4106 & 15.4140 (~376m apart matching real 360m main span!), decks are ±22.5m (edges ±16.7m..±28.3m)
    // => massive 33m clear central plaza between decks where twin observatory towers rise collision-free!
    const towerLats = [15.4106, 15.4140];
    const boatCapGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(14.5, 19.5, 5.2), {
      depth: 4.2,
      bevelEnabled: true,
      bevelThickness: 0.3,
      bevelSize: 0.25,
      bevelSegments: 2,
    });
    boatCapGeo.rotateX(-Math.PI / 2);
    boatCapGeo.rotateY(Math.PI / 2); // cutwater prows point East-West into Zuari tide
    const wetGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(14.8, 19.9, 5.3), { depth: 2.0, bevelEnabled: false });
    wetGeo.rotateX(-Math.PI / 2);
    wetGeo.rotateY(Math.PI / 2);
    const tideGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(14.95, 20.08, 5.36), { depth: 1.1, bevelEnabled: false });
    tideGeo.rotateX(-Math.PI / 2);
    tideGeo.rotateY(Math.PI / 2);

    const outerTideGeo = new THREE.BoxGeometry(5.72, 1.05, 9.42);
    const tmpWorld = new THREE.Vector3();

    for (const tLat of towerLats) {
      const mA = findPointAtLat(ptsA, tLat);
      const mB = findPointAtLat(ptsB, tLat);
      if (!mA || !mB) continue;

      const midX = (mA.pt.x + mB.pt.x) * 0.5;
      const midZ = (mA.pt.z + mB.pt.z) * 0.5;
      const deckY = computeZuariCorridorHeight(tLat, (mA.pt.lon + mB.pt.lon) * 0.5, getElevationM);
      const yaw = Math.atan2(mA.dir.x, mA.dir.z);

      const towerRoot = new THREE.Group();
      towerRoot.position.set(midX, 0, midZ);
      towerRoot.rotation.y = yaw;
      group.add(towerRoot);

      // Massive elongated river pile cap + wet tidal collar + dark algae tide band + estuary AO apron
      const pileCap = new THREE.Mesh(boatCapGeo, materials.concreteDarkMat);
      pileCap.position.set(0, -0.8, 0);
      const wetCollar = new THREE.Mesh(wetGeo, materials.wetConcreteMat);
      wetCollar.position.set(0, -0.45, 0);
      const tideBand = new THREE.Mesh(tideGeo, materials.tideBandMat);
      tideBand.position.set(0, -0.45, 0);
      towerRoot.add(pileCap, wetCollar, tideBand);
      buckets.pierWaterAO.push(boxMatrix(midX, 0.09, midZ, 62.0, 1, 48.0, yaw));

      // Full-width structural cross-beam spanning under both parallel carriageways & outer pylon wings
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(64.5, 4.0, 7.6), materials.pylonWhiteMat);
      crossBeam.position.set(0, deckY - 2.1, 0);
      towerRoot.add(crossBeam);

      // Main Twin Curved Eiffel-Inspired A-Frame Legs rising cleanly inside the 33m central plaza to 120m!
      for (const s of [-1, 1]) {
        const legCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * 12.6, -3, 0),
          new THREE.Vector3(s * 11.4, deckY + 2, 0),
          new THREE.Vector3(s * 9.8, 64, 0),
          new THREE.Vector3(s * 7.4, 92, 0),
          new THREE.Vector3(s * 5.2, 114, 0),
          new THREE.Vector3(s * 4.5, 121, 0),
        ]);
        const legGeo = createLoftedTowerLegGeometry(
          legCurve,
          20,
          (t) => 4.2 - 1.55 * t,
          (t) => 6.4 - 2.1 * t,
          0.24,
        );
        towerRoot.add(new THREE.Mesh(legGeo, materials.pylonWhiteMat));

        // Vertical architectural blue/white LED edge strip tracing the sweeping inward curve
        const ledCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * 11.4, deckY + 3, 2.85),
          new THREE.Vector3(s * 9.8, 64, 2.65),
          new THREE.Vector3(s * 7.4, 92, 2.35),
          new THREE.Vector3(s * 5.0, 115, 2.15),
        ]);
        towerRoot.add(new THREE.Mesh(new THREE.TubeGeometry(ledCurve, 14, 0.22, 6, false), materials.pylonAccentMat));
        const ledBack = new THREE.Mesh(new THREE.TubeGeometry(ledCurve, 14, 0.22, 6, false), materials.pylonAccentMat);
        ledBack.position.z = -5.1;
        towerRoot.add(ledBack);

        // Outer Cable-Stayed Pylon Wing positioned cleanly OUTSIDE each outer carriageway edge (±30.2m!)
        const outerCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * 30.8, -4, 0),
          new THREE.Vector3(s * 30.5, deckY + 1.5, 0),
          new THREE.Vector3(s * 30.1, 68, 0),
          new THREE.Vector3(s * 29.8, 102, 0),
        ]);
        const outerLegGeo = createLoftedTowerLegGeometry(
          outerCurve,
          12,
          (t) => 2.5 - 0.85 * t,
          (t) => 4.4 - 1.2 * t,
          0.22,
        );
        towerRoot.add(new THREE.Mesh(outerLegGeo, materials.pylonWhiteMat));
        const outerCap = new THREE.Mesh(new THREE.BoxGeometry(5.5, 3.8, 9.2), materials.concreteDarkMat);
        outerCap.position.set(s * 30.8, 0.4, 0);
        const outerTide = new THREE.Mesh(outerTideGeo, materials.tideBandMat);
        outerTide.position.set(s * 30.8, 0.08, 0);
        const outerCrown = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 3.6), materials.darkSteelMat);
        outerCrown.position.set(s * 29.8, 103.0, 0);
        const outerBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), materials.beaconMat);
        outerBeacon.position.set(s * 29.8, 104.8, 0);
        towerRoot.add(outerCap, outerTide, outerCrown, outerBeacon);

        // Outer wing pylon water AO apron (long axis aligned along local Z)
        tmpWorld.set(s * 30.8, 0.09, 0).applyAxisAngle(_up, yaw);
        buckets.pierWaterAO.push(boxMatrix(midX + tmpWorld.x, 0.09, midZ + tmpWorld.z, 18.5, 1, 13.5, yaw + Math.PI / 2));
        // Outer wing pylon pulsing red aviation beacon halo
        tmpWorld.set(s * 29.8, 104.8, 0).applyAxisAngle(_up, yaw);
        buckets.beaconHalos.push(boxMatrix(midX + tmpWorld.x, 104.8, midZ + tmpWorld.z, 9.5, 9.5, 1));
      }

      // Horizontal portal tie beams uniting the curved twin tower legs
      for (const [ty, tw, th, td] of [
        [58, 20.8, 2.8, 4.6],
        [84, 17.6, 2.4, 7.6], // intermediate open wind-pass connecting level!
        [114, 12.2, 3.2, 4.8],
      ]) {
        const tie = new THREE.Mesh(new THREE.BoxGeometry(tw, th, td), materials.pylonWhiteMat);
        tie.position.set(0, ty, 0);
        towerRoot.add(tie);
      }

      // Central glazed capsule lift core shaft rising from pile cap right to the observatory floors
      const liftShaft = new THREE.Mesh(new THREE.BoxGeometry(3.2, 92, 3.2), materials.darkSteelMat);
      liftShaft.position.set(0, 48, 0);
      const liftGlass = new THREE.Mesh(new THREE.BoxGeometry(2.6, 86, 3.55), materials.observatoryGlassMat);
      liftGlass.position.set(0, 49, 0);
      towerRoot.add(liftShaft, liftGlass);

      // Dramatic Elliptical Multi-Tier Glass Observatory Viewing Gallery Sky-Deck (y = 89..103m)!
      const obsY = 95.5;
      // Lower structural steel diagrid truss brackets supporting the cantilevered elliptical deck
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const topP = new THREE.Vector3(Math.cos(a) * 14.5, obsY - 5.2, Math.sin(a) * 9.5);
        const botP = new THREE.Vector3(Math.cos(a) * 6.2, 84.5, Math.sin(a) * 2.8);
        towerRoot.add(makeOrientedCylinder(botP, topP, 0.28, 0.34, 6, materials.darkSteelMat));
      }

      // Tier 1 & Tier 2 floor slabs, glowing interior ceiling cores, sky-reflecting curtain walls & overhanging eaves
      const createEllipse = (rx: number, rz: number, h: number, y: number, mat: THREE.Material, segs = 32) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(rx, rx, h, segs), mat);
        m.scale.set(1, 1, rz / rx);
        m.position.y = y;
        return m;
      };
      const baseDeck = createEllipse(16.2, 11.4, 1.5, obsY - 5.2, materials.pylonWhiteMat);
      const tier1Core = createEllipse(11.5, 7.6, 4.4, obsY - 2.3, materials.obsInteriorMat);
      const tier1Glass = createEllipse(15.2, 10.6, 4.8, obsY - 2.2, materials.observatoryGlassMat);
      const midBand = createEllipse(16.6, 11.8, 1.15, obsY + 0.6, materials.darkSteelMat);
      const tier2Core = createEllipse(12.8, 8.6, 4.6, obsY + 3.4, materials.obsInteriorMat);
      const tier2Glass = createEllipse(16.0, 11.2, 5.0, obsY + 3.5, materials.observatoryGlassMat);
      const eaves = createEllipse(17.8, 12.6, 1.35, obsY + 6.4, materials.steelMat);
      const crownRim = createEllipse(13.6, 9.2, 1.4, obsY + 7.5, materials.darkSteelMat);
      towerRoot.add(baseDeck, tier1Core, tier1Glass, midBand, tier2Core, tier2Glass, eaves, crownRim);

      // Soft warm atmospheric glow halo wrapping the glass observatory sky-deck at sunset/dawn/night
      buckets.obsHalos.push(boxMatrix(midX, obsY + 0.6, midZ, 44.0, 30.0, 1));

      // Curtain-wall vertical steel mullions wrapping both elliptical observatory tiers!
      const mullionGeo = new THREE.BoxGeometry(0.24, 11.4, 0.36);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const m = new THREE.Mesh(mullionGeo, materials.darkSteelMat);
        m.position.set(Math.cos(a) * 15.8, obsY + 0.7, Math.sin(a) * 11.05);
        m.rotation.y = -a + Math.PI / 2;
        towerRoot.add(m);
      }
      // Subtle glowing architectural perimeter ring under cantilevered eaves
      const ledRing = new THREE.Mesh(new THREE.TorusGeometry(15.9, 0.28, 8, 36), materials.pylonAccentMat);
      ledRing.rotation.x = Math.PI / 2;
      ledRing.scale.set(1.0, 11.1 / 15.9, 1);
      ledRing.position.y = obsY - 4.4;
      towerRoot.add(ledRing);

      // Dark rooftop spire lattice array + twin pulsing red aviation warning beacons (~134m!) + billboard halos
      for (const s of [-1, 1]) {
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.55, 13, 8), materials.darkSteelMat);
        spire.position.set(s * 4.5, 127.0, 0);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 10), materials.beaconMat);
        beacon.position.set(s * 4.5, 134.0, 0);
        towerRoot.add(spire, beacon);
        tmpWorld.set(s * 4.5, 134.0, 0).applyAxisAngle(_up, yaw);
        buckets.beaconHalos.push(boxMatrix(midX + tmpWorld.x, 134.0, midZ + tmpWorld.z, 15.0, 15.0, 1));
      }

      // Twin-plane stay cables per carriageway — ZERO cables cross through traffic!
      // Inner plane fans from curved tower legs (±10.5..±5.6) to inner edge of decks;
      // Outer plane fans from outer wing pylons (±30.2..±29.8) to outer edge of decks!
      const anchorCount = 11;
      for (const sideIdx of [0, 1]) {
        const spanPts = resampledPairs[sideIdx];
        const spanTotal = spanPts[spanPts.length - 1].dist;
        const localMid = findPointAtLat(spanPts, tLat);
        if (!localMid) continue;
        // Determine sign on tower local X axis relative to midpoint
        const dxM = localMid.pt.x - midX;
        const dzM = localMid.pt.z - midZ;
        const rightX = mA.dir.z;
        const rightZ = -mA.dir.x;
        const sideSign = dxM * rightX + dzM * rightZ >= 0 ? 1 : -1;

        for (const dirSign of [-1, 1]) {
          for (let k = 0; k < anchorCount; k++) {
            const frac = k / (anchorCount - 1);
            const targetDist = Math.max(25, Math.min(spanTotal - 25, localMid.pt.dist + dirSign * (24 + frac * 148)));
            const deckPt = findPointByDist(spanPts, targetDist);
            if (!deckPt) continue;
            const deckAnchorY = computeZuariCorridorHeight(deckPt.lat, deckPt.lon, getElevationM) + 0.5;

            const tx = mA.dir.x;
            const tz = mA.dir.z;
            const rx = tz;
            const rz = -tx;

            // Inner plane cable: tower curved leg -> inner deck edge
            const legH = deckY + 22 + frac * (108 - deckY - 22);
            const legT = Math.max(0, Math.min(1, (legH - (deckY + 2)) / (114 - (deckY + 2))));
            const legXLocal = sideSign * (11.4 - legT * (11.4 - 5.2));
            const topInner = new THREE.Vector3(legXLocal, legH, 0).applyAxisAngle(_up, yaw);
            topInner.x += midX;
            topInner.z += midZ;
            const botInner = new THREE.Vector3(
              deckPt.x - rx * sideSign * (deckWidth * 0.52),
              deckAnchorY,
              deckPt.z - rz * sideSign * (deckWidth * 0.52),
            );
            buckets.cablesWhite.push(segmentMatrix(botInner, topInner, 0.145));
            const dirIn = new THREE.Vector3().subVectors(topInner, botInner).normalize();
            buckets.cableAnchors.push(segmentMatrix(botInner, botInner.clone().addScaledVector(dirIn, 2.0), 0.25));

            // Outer plane cable: outer pylon wing -> outer deck edge
            const outH = deckY + 18 + frac * (100 - deckY - 18);
            const topOuter = new THREE.Vector3(sideSign * 29.8, outH, 0).applyAxisAngle(_up, yaw);
            topOuter.x += midX;
            topOuter.z += midZ;
            const botOuter = new THREE.Vector3(
              deckPt.x + rx * sideSign * (deckWidth * 0.52),
              deckAnchorY,
              deckPt.z + rz * sideSign * (deckWidth * 0.52),
            );
            buckets.cablesWhite.push(segmentMatrix(botOuter, topOuter, 0.145));
            const dirOut = new THREE.Vector3().subVectors(topOuter, botOuter).normalize();
            buckets.cableAnchors.push(segmentMatrix(botOuter, botOuter.clone().addScaledVector(dirOut, 2.0), 0.25));
          }
        }
      }
    }
  }

  return group;
}

function buildConcreteBridgeGroup(
  span: BridgeSpanData,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  deckSegs: BridgeDeckSeg[],
  buckets: BridgeInstanceBuckets,
  kerbCollector: RibbonCollector,
  materials: {
    asphaltMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteDarkMat: THREE.Material;
    steelMat: THREE.Material;
  },
  getElevationM?: (lat: number, lon: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `bridge-${span.id}`;

  const raw = convertSpan(span.pts, loc);
  const pts = resamplePolyline(raw, 28);
  const total = pts[pts.length - 1].dist;
  const width = getBridgeDeckWidth(span);
  const heights = computeSpanHeights(span, pts, getElevationM);
  recordDeckSegments(deckSegs, pts, heights, width);

  const isViaduct = span.style === 'concrete_viaduct';
  const pierSpacing = isViaduct ? 64 : 52;
  const lowName = span.name.toLowerCase();
  const includeLampHalos =
    isViaduct ||
    lowName.includes('mandovi') ||
    lowName.includes('zuari') ||
    span.id === 38333963 ||
    span.id === 38333961 ||
    span.id === 978893680;
  const { deckGeo, concreteGeo, railGeo } = createCrossSectionGeometry(
    pts,
    heights,
    width,
    isViaduct ? 2.1 : 1.75,
    0.92,
    pierSpacing,
    'concrete_parapet',
    kerbCollector,
  );
  group.add(
    new THREE.Mesh(deckGeo, materials.asphaltMat),
    new THREE.Mesh(concreteGeo, materials.concreteMat),
    new THREE.Mesh(railGeo, materials.steelMat),
  );
  addSpanInstancedDetails(
    pts,
    heights,
    width,
    pierSpacing,
    total > 260 ? 60 : 48,
    0.92,
    'concrete_parapet',
    isViaduct || total > 600,
    false,
    total > 180 ? [-1, 1] : [1],
    buckets,
    includeLampHalos,
    isViaduct ? 72 : 64,
    getElevationM,
  );

  // Solid closed concrete end abutments + parapet corner chevron hazard bollards at free-ending approaches
  if (pts.length >= 2 && !ATAL_CHAIN_IDS.has(span.id) && !ZUARI_CHAIN_IDS.has(span.id)) {
    const n = pts.length - 1;
    if (heights[0] < 4.5) addConcreteAbutment(group, pts[0], pts[1], heights[0], width, materials.concreteDarkMat, true);
    if (heights[n] < 4.5) addConcreteAbutment(group, pts[n], pts[n - 1], heights[n], width, materials.concreteDarkMat, false);

    if (total > 120) {
      for (const [endPt, adjPt, endY] of [
        [pts[0], pts[1], heights[0]],
        [pts[n], pts[n - 1], heights[n]],
      ] as Array<[Vec2Point, Vec2Point, number]>) {
        const dx = adjPt.x - endPt.x;
        const dz = adjPt.z - endPt.z;
        const len = Math.max(1e-6, Math.hypot(dx, dz));
        const tx = dx / len;
        const tz = dz / len;
        const rx = tz;
        const rz = -tx;
        const yaw = Math.atan2(tx, tz);
        for (const side of [-1, 1]) {
          const bx = endPt.x + rx * side * (width * 0.5 + 0.24) + tx * 0.6;
          const bz = endPt.z + rz * side * (width * 0.5 + 0.24) + tz * 0.6;
          buckets.hazardBollards.push(boxMatrix(bx, endY + 0.92 + 0.55, bz, 0.19, 1.12, 0.19, yaw));
        }
      }
    }
  }

  return group;
}

function buildKerbStripesMesh(
  kerbCollector: RibbonCollector,
  kerbStripeMat: THREE.Material,
): THREE.Mesh | null {
  if (kerbCollector.idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(kerbCollector.pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(kerbCollector.uv, 2));
  geo.setIndex(kerbCollector.idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, kerbStripeMat);
  mesh.name = 'bridge-kerb-stripes';
  mesh.frustumCulled = false;
  return mesh;
}

function buildInstancedMeshes(
  buckets: BridgeInstanceBuckets,
  materials: {
    concreteDarkMat: THREE.Material;
    wetConcreteMat: THREE.Material;
    tideBandMat: THREE.Material;
    pierWaterAOMat: THREE.Material;
    steelMat: THREE.Material;
    darkSteelMat: THREE.Material;
    jointMat: THREE.Material;
    bollardMat: THREE.Material;
    chevronPanelMat: THREE.Material;
    cableMat: THREE.Material;
    cableAccentMat: THREE.Material;
    lampMat: THREE.Material;
    lampPoolMat: THREE.Material;
    lampHaloMat: THREE.Material;
    beaconHaloMat: THREE.Material;
    obsHaloMat: THREE.Material;
  },
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'bridges-instanced-details';

  const commit = (
    matrices: THREE.Matrix4[],
    geo: THREE.BufferGeometry,
    mat: THREE.Material | THREE.Material[],
    name: string,
  ) => {
    if (matrices.length === 0) {
      geo.dispose();
      return;
    }
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    inst.name = name;
    for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    g.add(inst);
  };

  const cutwaterGeo = new THREE.ExtrudeGeometry(createBoatNoseShape(3.6, 5.4, 1.8), { depth: 1, bevelEnabled: false });
  cutwaterGeo.rotateX(-Math.PI / 2);
  cutwaterGeo.rotateY(Math.PI / 2); // align cutwater prow East-West with river current
  cutwaterGeo.translate(0, -0.5, 0);

  const poolGeo = new THREE.PlaneGeometry(1, 1);
  poolGeo.rotateX(-Math.PI / 2);
  const aoGeo = new THREE.PlaneGeometry(1, 1);
  aoGeo.rotateX(-Math.PI / 2);

  commit(buckets.stanchions, new THREE.BoxGeometry(1, 1, 1), materials.steelMat, 'inst-stanchions');
  commit(buckets.joints, new THREE.BoxGeometry(1, 1, 1), materials.jointMat, 'inst-joints');
  commit(buckets.hazardBollards, new THREE.CylinderGeometry(0.46, 0.52, 1, 10), materials.bollardMat, 'inst-hazard-bollards');
  commit(buckets.hazardPanels, new THREE.BoxGeometry(1, 1, 1), [
    materials.darkSteelMat,
    materials.darkSteelMat,
    materials.darkSteelMat,
    materials.darkSteelMat,
    materials.chevronPanelMat,
    materials.chevronPanelMat,
  ], 'inst-hazard-panels');
  commit(buckets.lampPoles, new THREE.CylinderGeometry(0.75, 1.0, 1, 6), materials.steelMat, 'inst-lamp-poles');
  commit(buckets.lampArms, createCobraArmGeometry(), materials.steelMat, 'inst-lamp-arms');
  commit(buckets.lampHeads, new THREE.BoxGeometry(1, 1, 1), materials.darkSteelMat, 'inst-lamp-heads');
  commit(buckets.lampBulbs, new THREE.BoxGeometry(1, 1, 1), materials.lampMat, 'inst-lamp-bulbs');
  commit(buckets.lampPools, poolGeo, materials.lampPoolMat, 'inst-lamp-pools');
  commit(buckets.lampHalos, new THREE.PlaneGeometry(1, 1), materials.lampHaloMat, 'inst-lamp-halos');
  commit(buckets.beaconHalos, new THREE.PlaneGeometry(1, 1), materials.beaconHaloMat, 'inst-beacon-halos');
  commit(buckets.obsHalos, new THREE.PlaneGeometry(1, 1), materials.obsHaloMat, 'inst-obs-halos');
  commit(buckets.cablesWhite, new THREE.CylinderGeometry(1, 1, 1, 6), materials.cableMat, 'inst-cables');
  commit(buckets.cableAnchors, new THREE.CylinderGeometry(1, 1, 1, 6), materials.darkSteelMat, 'inst-cable-anchors');
  commit(buckets.cableAccents, new THREE.CylinderGeometry(1, 1, 1, 6), materials.cableAccentMat, 'inst-cable-accents');
  commit(buckets.pierCols, new THREE.CylinderGeometry(0.45, 0.56, 1, 10), materials.concreteDarkMat, 'inst-pier-cols');
  commit(buckets.pierCaps, new THREE.BoxGeometry(1, 1, 1), materials.concreteDarkMat, 'inst-pier-caps');
  commit(buckets.cutwaters, cutwaterGeo, materials.concreteDarkMat, 'inst-cutwaters');
  commit(buckets.wetCollars, cutwaterGeo.clone(), materials.wetConcreteMat, 'inst-wet-collars');
  commit(buckets.tideBands, cutwaterGeo.clone(), materials.tideBandMat, 'inst-tide-bands');
  commit(buckets.pierWaterAO, aoGeo, materials.pierWaterAOMat, 'inst-pier-water-ao');

  return g;
}


// Legacy monument & riverboat builders moved to src/game/goaMonuments3D.ts

export async function loadGoaLandmarks3D(
  _places: GoaPlace[],
  getElevationM?: (lat: number, lon: number) => number,
): Promise<GoaLandmarksController> {
  // Single shared Mercator anchor right at Atal Setu / Mandovi River (1 draw pass across Goa!)
  const anchorLng = 73.83645;
  const anchorLat = 15.5020;
  const loc = makeMercatorLocalizer(anchorLng, anchorLat);
  const scene = new THREE.Scene();
  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  let disposed = false;
  const disposableTextures: THREE.Texture[] = [];

  const asphalt2 = makeAsphaltTextureSet(2, disposableTextures);
  const asphalt3 = makeAsphaltTextureSet(3, disposableTextures);
  const concreteFallback = makeConcreteFallbackTexture(disposableTextures);
  const lightPoolTex = makeLightPoolTexture(disposableTextures);
  const lampHaloTex = makeGaussianGlowTexture([255, 248, 224], [255, 204, 108], [255, 140, 42], 0.9, disposableTextures);
  const beaconHaloTex = makeGaussianGlowTexture([255, 240, 232], [255, 58, 40], [186, 12, 12], 1.1, disposableTextures);
  const kerbStripeTex = makeKerbStripeTexture(disposableTextures);
  const expansionJointTex = makeExpansionJointTexture(disposableTextures);
  const bollardStripeTex = makeBollardStripeTexture(disposableTextures);
  const chevronPlateTex = makeChevronPlateTexture(disposableTextures);
  const pierWaterAOTex = makePierWaterAOTexture(disposableTextures);
  const atalSignTex = makeHighwaySignTexture('ATAL SETU', 'PORVORIM  |  MAPUSA  |  MUMBAI', 'NH 66', disposableTextures);
  const zuariSignTex = makeHighwaySignTexture('NEW ZUARI', 'VASCO  |  AIRPORT  |  MARGAO', 'NH 66', disposableTextures);
  const waterfallTex = makeWaterfallTexture();

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphalt2.map,
    roughnessMap: asphalt2.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.45,
    side: THREE.DoubleSide,
  });
  const asphalt3Mat = new THREE.MeshStandardMaterial({
    map: asphalt3.map,
    roughnessMap: asphalt3.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.48,
    side: THREE.DoubleSide,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xf0f2f4,
    map: concreteFallback,
    roughness: 0.92,
    metalness: 0.03,
    envMapIntensity: 0.45,
    side: THREE.DoubleSide,
  });
  const concreteDarkMat = new THREE.MeshStandardMaterial({
    color: 0xa4adb8,
    map: concreteFallback,
    roughness: 0.9,
    metalness: 0.06,
    envMapIntensity: 0.42,
    side: THREE.DoubleSide,
  });
  const wetConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x3b464d,
    map: concreteFallback,
    roughness: 0.24,
    metalness: 0.18,
    envMapIntensity: 1.25,
    side: THREE.DoubleSide,
  });
  const tideBandMat = new THREE.MeshStandardMaterial({
    color: 0x222d31,
    roughness: 0.18,
    metalness: 0.24,
    envMapIntensity: 1.32,
    side: THREE.DoubleSide,
  });
  const pierWaterAOMat = new THREE.MeshBasicMaterial({
    map: pierWaterAOTex,
    color: 0xffd8be,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
  });
  const kerbStripeMat = new THREE.MeshStandardMaterial({
    map: kerbStripeTex,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.4,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const jointMat = new THREE.MeshStandardMaterial({
    map: expansionJointTex,
    roughness: 0.36,
    metalness: 0.78,
    envMapIntensity: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const bollardMat = new THREE.MeshStandardMaterial({
    map: bollardStripeTex,
    roughness: 0.42,
    metalness: 0.12,
    envMapIntensity: 0.55,
  });
  const chevronPanelMat = new THREE.MeshStandardMaterial({
    map: chevronPlateTex,
    roughness: 0.35,
    metalness: 0.15,
    envMapIntensity: 0.6,
  });
  const pylonWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xfafbfc,
    map: concreteFallback,
    roughness: 0.64,
    metalness: 0.04,
    envMapIntensity: 0.65,
    side: THREE.DoubleSide,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fb,
    roughness: 0.28,
    metalness: 0.22,
    envMapIntensity: 0.82,
  });
  const cableAccentMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.9,
    roughness: 0.25,
    metalness: 0.35,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xaab4be,
    roughness: 0.34,
    metalness: 0.82,
    envMapIntensity: 0.95,
    side: THREE.DoubleSide,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x2e3640,
    roughness: 0.4,
    metalness: 0.78,
    envMapIntensity: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffcf73,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: lightPoolTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const lampHaloMat = createGlowBillboardMaterial(lampHaloTex, 0.44, 0xffe4bc);
  const beaconHaloMat = createGlowBillboardMaterial(beaconHaloTex, 0.55, 0xffffff);
  const obsHaloMat = createGlowBillboardMaterial(lampHaloTex, 0.22, 0xffd28a);
  const pylonAccentMat = new THREE.MeshStandardMaterial({
    color: 0xbae6fd,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.25,
    roughness: 0.24,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2211,
    emissiveIntensity: 2.5,
    roughness: 0.2,
  });
  const observatoryGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    emissive: 0xffc978,
    emissiveIntensity: 0.14,
    metalness: 0.22,
    roughness: 0.06,
    transparent: true,
    opacity: 0.74,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0,
    envMapIntensity: 1.45,
    side: THREE.DoubleSide,
  });
  const obsInteriorMat = new THREE.MeshStandardMaterial({
    color: 0xffe4b5,
    emissive: 0xffb34d,
    emissiveIntensity: 1.15,
    roughness: 0.65,
    metalness: 0.05,
  });

  // Start async CC0 Poly Haven PBR texture swaps (instant procedural canvas fallback until loaded)
  loadBridgePBRTextures(
    asphalt2,
    asphalt3,
    [asphaltMat, asphalt3Mat],
    [concreteMat, concreteDarkMat, wetConcreteMat, pylonWhiteMat],
    disposableTextures,
    () => disposed,
  );

  const boatCabinMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: 0xffc966,
    emissiveIntensity: 1.65,
    metalness: 0.4,
    roughness: 0.16,
  });

  const refs: LightingRefs = {
    lampMat,
    lampPoolMat,
    lampHaloMat,
    beaconHaloMat,
    obsHaloMat,
    pierWaterAOMat,
    pylonAccentMat,
    cableAccentMat,
    beaconMat,
    observatoryGlassMat,
    obsInteriorMat,
    boatCabinMat,
    waterfallTex,
    lighthouseBeams: [],
    cruisingBoats: [],
    mooredBoats: [],
  };

  const deckSegs: BridgeDeckSeg[] = [];
  const buckets = createInstanceBuckets();
  const kerbCollector = createRibbonCollector();

  // 1. Load real OSM Goa bridges (Atal Setu, New Zuari, Mandovi, Old Zuari, Siolim, Colvale, Canacona)
  try {
    const res = await fetch('/data/goa-bridges.json');
    if (res.ok) {
      const spans: BridgeSpanData[] = await res.json();
      const atalSpans = spans.filter((s) => s.style === 'atal_setu');
      const zuariSpans = spans.filter((s) => s.style === 'new_zuari');
      const otherSpans = spans.filter((s) => s.style !== 'atal_setu' && s.style !== 'new_zuari');

      if (atalSpans.length > 0) {
        rootGroup.add(
          buildAtalSetuBridge(
            atalSpans,
            loc,
            deckSegs,
            buckets,
            kerbCollector,
            {
              asphaltMat,
              concreteMat,
              concreteDarkMat,
              wetConcreteMat,
              tideBandMat,
              pylonWhiteMat,
              steelMat,
              darkSteelMat,
              pylonAccentMat,
              beaconMat,
            },
            atalSignTex,
            getElevationM,
          ),
        );
      }
      if (zuariSpans.length > 0) {
        rootGroup.add(
          buildNewZuariBridge(
            zuariSpans,
            loc,
            deckSegs,
            buckets,
            kerbCollector,
            {
              asphaltMat: asphalt3Mat,
              concreteMat,
              concreteDarkMat,
              wetConcreteMat,
              tideBandMat,
              pylonWhiteMat,
              steelMat,
              darkSteelMat,
              pylonAccentMat,
              beaconMat,
              observatoryGlassMat,
              obsInteriorMat,
            },
            zuariSignTex,
            getElevationM,
          ),
        );
      }
      for (const s of otherSpans) {
        rootGroup.add(
          buildConcreteBridgeGroup(
            s,
            loc,
            deckSegs,
            buckets,
            kerbCollector,
            {
              asphaltMat: s.style === 'concrete_viaduct' ? asphalt3Mat : asphaltMat,
              concreteMat,
              concreteDarkMat,
              steelMat,
            },
            getElevationM,
          ),
        );
      }
      const kerbMesh = buildKerbStripesMesh(kerbCollector, kerbStripeMat);
      if (kerbMesh) rootGroup.add(kerbMesh);
      rootGroup.add(
        buildInstancedMeshes(buckets, {
          concreteDarkMat,
          wetConcreteMat,
          tideBandMat,
          pierWaterAOMat,
          steelMat,
          darkSteelMat,
          jointMat,
          bollardMat,
          chevronPanelMat,
          cableMat,
          cableAccentMat,
          lampMat,
          lampPoolMat,
          lampHaloMat,
          beaconHaloMat,
          obsHaloMat,
        }),
      );
    }
  } catch (err) {
    console.warn('Could not load /data/goa-bridges.json:', err);
  }

  // Exact carriageway spawn points for iconic bridges (so Teleport puts the car dead-center on the asphalt deck!)
  const bridgeSpawns: Array<{ match: string; lat: number; lon: number; yaw: number; style: BridgeSpanData['style'] }> = [
    { match: 'atal setu', lat: 15.5020, lon: 73.83689, yaw: -0.1, style: 'atal_setu' },
    { match: 'new zuari', lat: 15.4123, lon: 73.90588, yaw: -0.05, style: 'new_zuari' },
  ];

  // 2. Heritage monuments, Mandovi casino ships, sunset cruises & waterfront palms are now loaded via src/game/goaMonuments3D.ts
  // (sharing the exact anchor 73.83645, 15.5020 so GoaRealEngine mounts them cleanly into this scene with zero overlap).

  // Prevent Three.js frustum culling issues under MapLibre's custom Mercator projectionMatrix
  rootGroup.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.frustumCulled = false;
    }
  });

  // Exact bridge deck height lookup in world meters above water level
  const sampleBridgeDeckHeight = (lat: number, lon: number): number | null => {
    if (deckSegs.length === 0) return null;
    const p = loc.toLocal(lon, lat);
    let bestY: number | null = null;
    for (let i = 0; i < deckSegs.length; i++) {
      const s = deckSegs[i];
      const abx = s.bx - s.ax;
      const abz = s.bz - s.az;
      const tRaw = ((p.x - s.ax) * abx + (p.z - s.az) * abz) / s.lenSq;
      if (tRaw < -0.05 || tRaw > 1.05) continue;
      const t = Math.max(0, Math.min(1, tRaw));
      const cx = s.ax + abx * t;
      const cz = s.az + abz * t;
      const dist = Math.hypot(p.x - cx, p.z - cz);
      if (dist <= s.halfW) {
        const y = s.ay + (s.by - s.ay) * t;
        if (bestY === null || y > bestY) bestY = y;
      }
    }
    return bestY;
  };

  const getBridgeSpawnPoint = (nameQuery: string): { lat: number; lon: number; yaw: number; altM: number } | null => {
    const low = nameQuery.toLowerCase();
    const spec = bridgeSpawns.find((b) => low.includes(b.match));
    if (!spec) return null;
    const deckY = sampleBridgeDeckHeight(spec.lat, spec.lon) ?? (spec.style === 'new_zuari' ? 30.5 : 29.5);
    return { lat: spec.lat, lon: spec.lon, yaw: spec.yaw, altM: deckY + 0.08 };
  };

  // Single bright dual-sided coastal lighting rig for the entire Goa landmarks scene
  const hemi = new THREE.HemisphereLight(0xffe1ba, 0x3b483a, 1.35);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.5);
  sun.position.set(-200, 320, 140);
  const fill = new THREE.DirectionalLight(0xcbe4ff, 1.0);
  fill.position.set(180, 160, -140);
  scene.add(hemi, sun, fill);

  let beaconHaloBase = 0.55;
  const applyLightingToScenes = (tod: TimeOfDay) => {
    const isNight = tod === 'night';
    const isSunset = tod === 'sunset';
    const isDawn = tod === 'dawn';
    const showHalos = tod !== 'noon';
    refs.lampMat.emissiveIntensity = isNight ? 3.2 : isSunset ? 2.2 : isDawn ? 1.5 : 0.25;
    refs.lampPoolMat.opacity = isNight ? 0.8 : isSunset ? 0.52 : isDawn ? 0.28 : 0.0;
    refs.lampPoolMat.visible = showHalos;
    refs.lampHaloMat.visible = showHalos;
    refs.lampHaloMat.uniforms.uOpacity.value = isNight ? 0.78 : isSunset ? 0.44 : isDawn ? 0.24 : 0.0;
    (refs.lampHaloMat.uniforms.uColor.value as THREE.Color).setHex(
      isNight ? 0xfff0cf : isSunset ? 0xffe0b2 : 0xffd7be,
    );
    refs.beaconHaloMat.visible = showHalos;
    beaconHaloBase = isNight ? 0.92 : isSunset ? 0.55 : isDawn ? 0.34 : 0.0;
    refs.beaconHaloMat.uniforms.uOpacity.value = beaconHaloBase;
    refs.obsHaloMat.visible = showHalos;
    refs.obsHaloMat.uniforms.uOpacity.value = isNight ? 0.42 : isSunset ? 0.22 : isDawn ? 0.14 : 0.0;
    refs.pierWaterAOMat.opacity = isNight ? 0.9 : isSunset ? 0.76 : isDawn ? 0.68 : 0.56;
    refs.pierWaterAOMat.color.setHex(
      isNight ? 0x526b84 : isSunset ? 0xffd8be : isDawn ? 0xdde8ff : 0xf4faff,
    );
    refs.pylonAccentMat.emissiveIntensity = isNight ? 2.5 : isSunset ? 1.45 : isDawn ? 0.85 : 0.1;
    refs.cableAccentMat.emissiveIntensity = isNight ? 1.9 : isSunset ? 0.55 : isDawn ? 0.35 : 0.05;
    refs.observatoryGlassMat.emissiveIntensity = isNight ? 0.65 : isSunset ? 0.35 : isDawn ? 0.2 : 0.04;
    refs.obsInteriorMat.emissiveIntensity = isNight ? 2.4 : isSunset ? 1.55 : isDawn ? 0.9 : 0.18;
    refs.boatCabinMat.emissiveIntensity = isNight ? 2.8 : isSunset ? 1.9 : isDawn ? 1.1 : 0.35;
    refs.beaconMat.emissiveIntensity = 2.4;
  };
  applyLightingToScenes('sunset');

  let lastTod: TimeOfDay | null = null;
  const update = (elapsed: number, tod: TimeOfDay) => {
    refs.waterfallTex.offset.y = -(elapsed * 0.42) % 1;
    for (const beam of refs.lighthouseBeams) {
      beam.rotation.y = elapsed * 0.7;
      beam.visible = tod !== 'noon';
    }
    const pulse01 = Math.pow(Math.max(0, Math.sin(elapsed * 3.4)), 2);
    const pulse = 1.1 + pulse01 * 2.8;
    refs.beaconMat.emissiveIntensity = pulse;
    if (tod !== 'noon') {
      refs.beaconHaloMat.uniforms.uScale.value = 0.78 + pulse01 * 0.58;
      refs.beaconHaloMat.uniforms.uOpacity.value = beaconHaloBase * (0.48 + pulse01 * 0.72);
    }

    // Gentle programmable festival LED shimmer along Atal Setu cable accent collars at sunset/night
    if (tod === 'night' || tod === 'sunset') {
      const wave = 0.5 + 0.5 * Math.sin(elapsed * 0.55);
      refs.cableAccentMat.emissive.setRGB(
        0.05 + wave * 0.35,
        0.62 - wave * 0.08,
        0.92 - wave * 0.55,
      );
    }

    // Gentle Mandovi wave roll on moored casino ships
    for (const mb of refs.mooredBoats) {
      mb.mesh.rotation.z = Math.sin(elapsed * 0.8 + mb.phase) * 0.025;
      mb.mesh.position.y = 0.25 + Math.sin(elapsed * 1.1 + mb.phase) * 0.16;
    }
    // Smooth back-and-forth Mandovi sunset cruise vessels
    for (const cb of refs.cruisingBoats) {
      const cycle = (elapsed * cb.speed + cb.phase) % 2;
      const forward = cycle <= 1;
      const u = forward ? cycle : 2 - cycle;
      const x = cb.x0 + (cb.x1 - cb.x0) * u;
      const z = cb.z0 + (cb.z1 - cb.z0) * u;
      cb.mesh.position.set(x, 0.25 + Math.sin(elapsed * 1.3 + cb.phase) * 0.14, z);
      const dx = forward ? cb.x1 - cb.x0 : cb.x0 - cb.x1;
      const dz = forward ? cb.z1 - cb.z0 : cb.z0 - cb.z1;
      cb.mesh.rotation.y = Math.atan2(dx, dz) + Math.PI;
      cb.mesh.rotation.z = Math.sin(elapsed * 1.1 + cb.phase) * 0.02;
    }

    if (tod !== lastTod) {
      lastTod = tod;
      applyLightingToScenes(tod);
      const sunCfg =
        tod === 'night'
          ? { sc: 0x8fb9f0, si: 0.9, hc: 0x2a4b70, hi: 0.85 }
          : tod === 'dawn'
            ? { sc: 0xffd5b0, si: 2.0, hc: 0xe3cce0, hi: 1.1 }
            : tod === 'noon'
              ? { sc: 0xfff8ea, si: 2.6, hc: 0xd9efff, hi: 1.35 }
              : { sc: 0xffc88a, si: 2.5, hc: 0xffd7a8, hi: 1.3 };
      sun.color.setHex(sunCfg.sc);
      sun.intensity = sunCfg.si;
      hemi.color.setHex(sunCfg.hc);
      hemi.intensity = sunCfg.hi;
    }
  };

  const dispose = () => {
    disposed = true;
    for (const tex of disposableTextures) {
      tex.dispose();
    }
    waterfallTex.dispose();
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();
    rootGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.geometry && !seenGeo.has(m.geometry)) {
          seenGeo.add(m.geometry);
          m.geometry.dispose();
        }
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat && !seenMat.has(mat)) {
            seenMat.add(mat);
            mat.dispose();
          }
        }
      }
    });
  };

  return { lng: anchorLng, lat: anchorLat, altM: 0, scene, sampleBridgeDeckHeight, getBridgeSpawnPoint, update, dispose };
}
