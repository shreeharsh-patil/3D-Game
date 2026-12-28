import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { TransitMode } from '../types/transit';

export interface TransitModelHandle {
  group: THREE.Group;
  setAccentColor: (hex: string) => void;
  update: (elapsed: number, speedKmh: number, nightFactor: number) => void;
  dispose: () => void;
}

interface SpinRef {
  obj: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  radius?: number; // for wheels driven by ground speed (m)
  radPerSec?: number; // for rotors, fans, radar bars
  speedScale?: number; // multiplier for speed-modulated blur / RPM
}

interface LightMatRef {
  mat: THREE.MeshStandardMaterial;
  dayIntensity: number;
  nightIntensity: number;
}

interface ModelContext {
  group: THREE.Group;
  forStage: boolean;
  geoms: Set<THREE.BufferGeometry>;
  mats: Set<THREE.Material>;
  texs: Set<THREE.Texture>;
  accentMats: THREE.MeshStandardMaterial[];
  accentGlowMats: LightMatRef[];
  accentBaseHex: string;
  accentCurrent: THREE.Color;
  accentTarget: THREE.Color;
  accentLerping: boolean;
  wheels: SpinRef[];
  rotors: SpinRef[];
  rotorBlurMats: THREE.MeshBasicMaterial[];
  headlights: LightMatRef[];
  taillights: LightMatRef[];
  cabinGlow: LightMatRef[];
  festoonGlow: LightMatRef[];
  navRedMats: THREE.MeshStandardMaterial[];
  navGreenMats: THREE.MeshStandardMaterial[];
  strobeWhiteMats: THREE.MeshStandardMaterial[];
  beaconRedMats: THREE.MeshStandardMaterial[];
  emergBlueMats: THREE.MeshStandardMaterial[];
  emergYellowMats: THREE.MeshStandardMaterial[];
  bobGroup: THREE.Group | null;
  bobAmp: number;
  bobPhase: number;
}

// Forward = +Z, Up = +Y, Ground = y = 0
// Right-hand cross product: forward (0,0,1) x up (0,1,0) = (-1,0,0) => -X is RIGHT / STARBOARD, +X is LEFT / PORT.

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function createContext(defaultHex: string, accentHex: string | undefined, forStage: boolean): ModelContext {
  const initialHex = accentHex && accentHex.trim().length > 0 ? accentHex : defaultHex;
  const col = new THREE.Color(initialHex);
  return {
    group: new THREE.Group(),
    forStage,
    geoms: new Set(),
    mats: new Set(),
    texs: new Set(),
    accentMats: [],
    accentGlowMats: [],
    accentBaseHex: initialHex,
    accentCurrent: col.clone(),
    accentTarget: col.clone(),
    accentLerping: false,
    wheels: [],
    rotors: [],
    rotorBlurMats: [],
    headlights: [],
    taillights: [],
    cabinGlow: [],
    festoonGlow: [],
    navRedMats: [],
    navGreenMats: [],
    strobeWhiteMats: [],
    beaconRedMats: [],
    emergBlueMats: [],
    emergYellowMats: [],
    bobGroup: null,
    bobAmp: 0,
    bobPhase: Math.random() * Math.PI * 2,
  };
}

function trackGeom<T extends THREE.BufferGeometry>(ctx: ModelContext, g: T): T {
  ctx.geoms.add(g);
  return g;
}

function trackMat<T extends THREE.Material>(ctx: ModelContext, m: T): T {
  ctx.mats.add(m);
  return m;
}

function trackTex<T extends THREE.Texture>(ctx: ModelContext, t: T): T {
  ctx.texs.add(t);
  return t;
}

function stdMat(
  ctx: ModelContext,
  color: THREE.ColorRepresentation,
  opts: THREE.MeshStandardMaterialParameters = {},
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.48,
    metalness: 0.14,
    ...opts,
  });
  return trackMat(ctx, m);
}

function accentMat(
  ctx: ModelContext,
  opts: THREE.MeshStandardMaterialParameters = {},
): THREE.MeshStandardMaterial {
  const m = stdMat(ctx, ctx.accentCurrent.clone(), {
    roughness: 0.34,
    metalness: 0.22,
    ...opts,
  });
  ctx.accentMats.push(m);
  return m;
}

function accentGlowMat(
  ctx: ModelContext,
  dayIntensity = 0.22,
  nightIntensity = 1.05,
): THREE.MeshStandardMaterial {
  const m = stdMat(ctx, ctx.accentCurrent.clone(), {
    emissive: ctx.accentCurrent.clone(),
    emissiveIntensity: dayIntensity,
    roughness: 0.22,
    metalness: 0.1,
  });
  ctx.accentMats.push(m);
  ctx.accentGlowMats.push({ mat: m, dayIntensity, nightIntensity });
  return m;
}

function glassMat(ctx: ModelContext, tint: THREE.ColorRepresentation = '#13202d'): THREE.MeshStandardMaterial {
  return stdMat(ctx, tint, {
    roughness: 0.10,
    metalness: 0.72,
    envMapIntensity: 1.35,
  });
}

function addMesh(
  parent: THREE.Object3D,
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  castShadow = false,
  receiveShadow = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
  return mesh;
}

function roundedBox(
  ctx: ModelContext,
  w: number,
  h: number,
  d: number,
  segments = 2,
  radius = 0.08,
): RoundedBoxGeometry {
  return trackGeom(ctx, new RoundedBoxGeometry(w, h, d, segments, radius));
}

function boxGeom(ctx: ModelContext, w: number, h: number, d: number): THREE.BoxGeometry {
  return trackGeom(ctx, new THREE.BoxGeometry(w, h, d));
}

/**
 * Extrudes a side profile drawn in (shapeX = +Z forward, shapeY = +Y up)
 * centered across X with total width `width`.
 */
function extrudeSideProfile(
  ctx: ModelContext,
  shape: THREE.Shape,
  width: number,
  bevelSize = 0.04,
  curveSegments = 12,
): THREE.BufferGeometry {
  const depth = Math.max(0.01, width - bevelSize * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevelSize > 0,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: bevelSize > 0 ? 2 : 0,
    curveSegments,
  });
  g.translate(0, 0, -depth / 2);
  // Rotate -90deg around Y: local +X -> world +Z (forward), local +Z -> world -X (right)
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return trackGeom(ctx, g);
}

/**
 * Extrudes a horizontal plan drawn in (shapeX = +X port, shapeY = -Z aft)
 * upward from y=0 to y=height.
 */
function extrudePlanHull(
  ctx: ModelContext,
  shape: THREE.Shape,
  height: number,
  bevelSize = 0,
  bevelThickness = 0,
  curveSegments = 14,
): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, height),
    bevelEnabled: bevelSize > 0 && bevelThickness > 0,
    bevelSize,
    bevelThickness,
    bevelSegments: 2,
    curveSegments,
  });
  // Rotate -90deg around X: (x, y, z) -> (x, z, -y), so shapeY = -worldZ maps cleanly to +worldZ.
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return trackGeom(ctx, g);
}

// ---------------------------------------------------------------------------
// Procedural crisp CanvasTextures (per-handle so dispose() is completely safe)
// ---------------------------------------------------------------------------

function makeCanvasTex(
  ctx: ModelContext,
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, cw: number, ch: number) => void,
  srgb = true,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (g) draw(g, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return trackTex(ctx, tex);
}

function makeLedMatrixTex(
  ctx: ModelContext,
  text: string,
  fg = '#ffb838',
  bg = '#111014',
): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 256, 64, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,190,65,0.08)';
    for (let y = 6; y < h; y += 6) {
      for (let x = 6; x < w; x += 6) {
        g.fillRect(x, y, 2, 2);
      }
    }
    g.font = '700 32px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = fg;
    g.shadowBlur = 10;
    g.fillStyle = fg;
    g.fillText(text, w / 2, h / 2 + 2);
  });
}

function makeWindowBandTex(
  ctx: ModelContext,
  bays: number,
  frameHex = '#101822',
  glassTop = '#263d54',
  glassBottom = '#0b141e',
  warmGlow = false,
): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 512, 64, (g, w, h) => {
    g.fillStyle = frameHex;
    g.fillRect(0, 0, w, h);
    const padX = Math.max(4, Math.floor(w / (bays * 7)));
    const bayW = w / bays;
    for (let i = 0; i < bays; i++) {
      const x = i * bayW + padX;
      const bw = bayW - padX * 2;
      const grad = g.createLinearGradient(0, 6, 0, h - 6);
      if (warmGlow) {
        const lit = (i * 3 + 1) % 5 !== 0;
        grad.addColorStop(0, lit ? '#ffdf9c' : glassTop);
        grad.addColorStop(0.55, lit ? '#f2a84b' : '#182b3e');
        grad.addColorStop(1, lit ? '#a85f24' : glassBottom);
      } else {
        grad.addColorStop(0, glassTop);
        grad.addColorStop(0.5, '#192b3f');
        grad.addColorStop(1, glassBottom);
      }
      g.fillStyle = grad;
      g.beginPath();
      g.roundRect(x, 8, bw, h - 16, 6);
      g.fill();
      // Subtle specular slash
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.fillRect(x + 4, 12, Math.max(3, bw * 0.25), 6);
    }
  });
}

function makeFerryDeckTex(ctx: ModelContext): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 256, 512, (g, w, h) => {
    // Weathered steel deck
    g.fillStyle = '#5c6268';
    g.fillRect(0, 0, w, h);
    // Subtle plate seams & tire darkening
    g.strokeStyle = 'rgba(25,28,32,0.28)';
    g.lineWidth = 2;
    for (let y = 0; y < h; y += 64) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    // Dual lane tire wear bands
    g.fillStyle = 'rgba(35,38,42,0.22)';
    g.fillRect(42, 0, 26, h);
    g.fillRect(92, 0, 26, h);
    g.fillRect(142, 0, 26, h);
    g.fillRect(192, 0, 26, h);
    // Outer yellow edge lines
    g.fillStyle = '#f2be22';
    g.fillRect(18, 18, 9, h - 36);
    g.fillRect(w - 27, 18, 9, h - 36);
    // Center dashed lane divider
    for (let y = 24; y < h - 32; y += 44) {
      g.fillRect(w / 2 - 4, y, 8, 24);
    }
    // Yellow threshold stripes near bow & stern ramps
    g.fillStyle = '#e5aa1d';
    for (let x = 22; x < w - 22; x += 24) {
      g.fillRect(x, 6, 12, 12);
      g.fillRect(x, h - 18, 12, 12);
    }
  });
}

function makeContainerTex(ctx: ModelContext): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 128, 64, (g, w, h) => {
    g.fillStyle = '#e2e5e9';
    g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(x, 4, 3, h - 8);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.fillRect(x + 3, 4, 2, h - 8);
    }
    // Top/bottom steel rails
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(0, 0, w, 4);
    g.fillRect(0, h - 4, w, 4);
  });
}

function makeFanBladeTex(ctx: ModelContext): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 128, 128, (g, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    g.fillStyle = '#0e1318';
    g.fillRect(0, 0, w, h);
    g.translate(cx, cy);
    for (let i = 0; i < 22; i++) {
      g.save();
      g.rotate((i / 22) * Math.PI * 2);
      g.fillStyle = i % 2 === 0 ? '#3a4652' : '#252e37';
      g.beginPath();
      g.moveTo(6, -3);
      g.quadraticCurveTo(32, -10, 56, -2);
      g.lineTo(56, 6);
      g.quadraticCurveTo(32, 0, 6, 3);
      g.closePath();
      g.fill();
      g.restore();
    }
    // Outer ring highlight
    g.strokeStyle = '#607080';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(0, 0, 56, 0, Math.PI * 2);
    g.stroke();
    // Spiral nose cone marker
    g.fillStyle = '#1d242c';
    g.beginPath();
    g.arc(0, 0, 14, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#f2f5f7';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, 8, 0.2, Math.PI * 1.45);
    g.stroke();
  });
}

function makeTaxiSignTex(ctx: ModelContext): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 128, 48, (g, w, h) => {
    g.fillStyle = '#ffc933';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1e242b';
    g.lineWidth = 4;
    g.strokeRect(2, 2, w - 4, h - 4);
    g.fillStyle = '#161a1f';
    g.font = '800 28px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('TAXI', w / 2, h / 2 + 1);
  });
}

function makeRotorBlurTex(ctx: ModelContext): THREE.CanvasTexture {
  return makeCanvasTex(ctx, 256, 256, (g, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const grad = g.createRadialGradient(cx, cy, 12, cx, cy, 124);
    grad.addColorStop(0, 'rgba(30,36,44,0.0)');
    grad.addColorStop(0.28, 'rgba(35,42,50,0.12)');
    grad.addColorStop(0.75, 'rgba(40,48,58,0.22)');
    grad.addColorStop(0.95, 'rgba(249,115,22,0.24)');
    grad.addColorStop(1, 'rgba(30,36,44,0.0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
}

// ---------------------------------------------------------------------------
// Shared Sub-Assemblies
// ---------------------------------------------------------------------------

function createWheel(
  ctx: ModelContext,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  tireMat: THREE.Material,
  rimMat: THREE.Material,
  hubMat: THREE.Material,
  castShadow = false,
): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  const segs = ctx.forStage ? 20 : 12;
  const tireG = trackGeom(ctx, new THREE.CylinderGeometry(radius, radius, width, segs));
  tireG.rotateZ(Math.PI / 2);
  addMesh(pivot, tireG, tireMat, 0, 0, 0, castShadow, false);

  const rimR = radius * 0.60;
  const rimG = trackGeom(ctx, new THREE.CylinderGeometry(rimR, rimR, width + 0.015, ctx.forStage ? 16 : 10));
  rimG.rotateZ(Math.PI / 2);
  addMesh(pivot, rimG, rimMat);

  if (ctx.forStage) {
    const spokeG = boxGeom(ctx, width + 0.025, rimR * 1.65, radius * 0.14);
    for (let i = 0; i < 3; i++) {
      const s = addMesh(pivot, spokeG, hubMat);
      s.rotation.x = (i / 3) * Math.PI;
    }
    const capG = trackGeom(ctx, new THREE.CylinderGeometry(radius * 0.19, radius * 0.19, width + 0.04, 10));
    capG.rotateZ(Math.PI / 2);
    addMesh(pivot, capG, hubMat);
  }

  parent.add(pivot);
  ctx.wheels.push({ obj: pivot, axis: 'x', radius });
  return pivot;
}

function addRailBogie(
  ctx: ModelContext,
  parent: THREE.Object3D,
  z: number,
  wheelMat: THREE.Material,
  frameMat: THREE.Material,
  springMat: THREE.Material,
  steelRimMat: THREE.Material,
  axleSpacing = 1.95,
): void {
  const bogie = new THREE.Group();
  bogie.position.set(0, 0, z);
  const r = 0.44;
  // Left & right sideframes (broad gauge track ~1.676m => wheel centers at ±0.88m)
  const frameG = roundedBox(ctx, 0.24, 0.34, axleSpacing + 0.92, 1, 0.05);
  addMesh(bogie, frameG, frameMat, -1.04, r + 0.08, 0);
  addMesh(bogie, frameG, frameMat, 1.04, r + 0.08, 0);
  // Bolster crossbar
  const bolsterG = boxGeom(ctx, 2.24, 0.26, 0.65);
  addMesh(bogie, bolsterG, frameMat, 0, r + 0.14, 0);

  // Secondary coil springs (subtle crisp detail)
  const spG = trackGeom(ctx, new THREE.CylinderGeometry(0.14, 0.14, 0.30, 8));
  addMesh(bogie, spG, springMat, -1.02, r + 0.32, 0);
  addMesh(bogie, spG, springMat, 1.02, r + 0.32, 0);

  // 2 wheelsets per bogie
  for (const dz of [-axleSpacing / 2, axleSpacing / 2]) {
    const axlePivot = new THREE.Group();
    axlePivot.position.set(0, r, dz);
    const axleG = trackGeom(ctx, new THREE.CylinderGeometry(0.085, 0.085, 1.92, 8));
    axleG.rotateZ(Math.PI / 2);
    addMesh(axlePivot, axleG, frameMat);
    const wG = trackGeom(ctx, new THREE.CylinderGeometry(r, r, 0.15, ctx.forStage ? 16 : 10));
    wG.rotateZ(Math.PI / 2);
    const fG = trackGeom(ctx, new THREE.CylinderGeometry(r + 0.045, r + 0.045, 0.04, ctx.forStage ? 14 : 10));
    fG.rotateZ(Math.PI / 2);
    for (const sx of [-0.88, 0.88]) {
      addMesh(axlePivot, wG, wheelMat, sx, 0, 0);
      addMesh(axlePivot, fG, steelRimMat, sx * 0.90, 0, 0);
    }
    bogie.add(axlePivot);
    ctx.wheels.push({ obj: axlePivot, axis: 'x', radius: r });
  }
  parent.add(bogie);
}

function addPantograph(
  ctx: ModelContext,
  parent: THREE.Object3D,
  yBase: number,
  z: number,
  raised: boolean,
  metalMat: THREE.Material,
  insulMat: THREE.Material,
): void {
  const panto = new THREE.Group();
  panto.position.set(0, yBase, z);
  const insG = trackGeom(ctx, new THREE.CylinderGeometry(0.08, 0.10, 0.24, 8));
  for (const sx of [-0.52, 0.52]) {
    for (const sz of [-0.36, 0.36]) {
      addMesh(panto, insG, insulMat, sx, 0.12, sz);
    }
  }
  // Base frame
  addMesh(panto, boxGeom(ctx, 1.24, 0.10, 0.92), metalMat, 0, 0.26, 0);

  if (raised) {
    const loArmG = boxGeom(ctx, 0.07, 0.07, 1.48);
    const upArmG = boxGeom(ctx, 0.06, 0.06, 1.48);
    for (const sx of [-0.26, 0.26]) {
      const lo = addMesh(panto, loArmG, metalMat, sx, 0.62, -0.34);
      lo.rotation.x = 0.54;
      const up = addMesh(panto, upArmG, metalMat, sx, 1.26, -0.34);
      up.rotation.x = -0.54;
    }
    // Diamond knee bar + collector head pan
    addMesh(panto, boxGeom(ctx, 0.88, 0.06, 0.06), metalMat, 0, 0.94, -0.96);
    addMesh(panto, boxGeom(ctx, 1.72, 0.06, 0.22), metalMat, 0, 1.56, 0.22);
    addMesh(panto, boxGeom(ctx, 1.94, 0.04, 0.08), insulMat, 0, 1.61, 0.22);
  } else {
    addMesh(panto, boxGeom(ctx, 0.95, 0.12, 1.55), metalMat, 0, 0.36, 0);
    addMesh(panto, boxGeom(ctx, 1.70, 0.06, 0.22), metalMat, 0, 0.44, 0.18);
  }
  parent.add(panto);
}

function addLamp(
  ctx: ModelContext,
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: THREE.ColorRepresentation,
  kind: 'head' | 'tail',
  dayI: number,
  nightI: number,
): THREE.MeshStandardMaterial {
  const mat = stdMat(ctx, color, {
    emissive: color,
    emissiveIntensity: dayI,
    roughness: 0.15,
    metalness: 0.1,
  });
  addMesh(parent, boxGeom(ctx, w, h, d), mat, x, y, z);
  (kind === 'head' ? ctx.headlights : ctx.taillights).push({
    mat,
    dayIntensity: dayI,
    nightIntensity: nightI,
  });
  return mat;
}

// ---------------------------------------------------------------------------
// 1. TRAINS (vande-bharat | konkan-express | swr-passenger)
// ---------------------------------------------------------------------------

function buildVandeBharat(ctx: ModelContext): void {
  const whiteMat = stdMat(ctx, '#f2f5f9', { roughness: 0.26, metalness: 0.18 });
  const skirtMat = stdMat(ctx, '#2b3440', { roughness: 0.52, metalness: 0.35 });
  const gangwayMat = stdMat(ctx, '#1b2026', { roughness: 0.85, metalness: 0.08 });
  const roofMat = stdMat(ctx, '#d7dde6', { roughness: 0.42, metalness: 0.28 });
  const winGlassMat = glassMat(ctx, '#0c1622');
  const bandAccent = accentMat(ctx, { roughness: 0.28, metalness: 0.25 });
  const glowStrip = accentGlowMat(ctx, 0.18, 0.92);
  const goldTrim = stdMat(ctx, '#d9a42a', { roughness: 0.32, metalness: 0.55 });
  const metalMat = stdMat(ctx, '#6c7785', { roughness: 0.42, metalness: 0.65 });
  const insulMat = stdMat(ctx, '#8b3e2f', { roughness: 0.45, metalness: 0.18 });
  const springMat = stdMat(ctx, '#475569', { roughness: 0.5, metalness: 0.5 });
  const wheelMat = stdMat(ctx, '#2c333c', { roughness: 0.55, metalness: 0.55 });
  const rimMat = stdMat(ctx, '#94a3b8', { roughness: 0.32, metalness: 0.78 });
  const winTex = makeWindowBandTex(ctx, 8, '#0c131d', '#243c54', '#080e16', true);
  const winBandMat = stdMat(ctx, '#ffffff', {
    map: winTex,
    roughness: 0.14,
    metalness: 0.55,
    emissive: '#ffcf87',
    emissiveMap: winTex,
    emissiveIntensity: 0.18,
  });
  ctx.cabinGlow.push({ mat: winBandMat, dayIntensity: 0.12, nightIntensity: 0.85 });

  const drlMat = stdMat(ctx, '#ffffff', { emissive: '#e8f4ff', emissiveIntensity: 0.95, roughness: 0.12 });
  ctx.headlights.push({ mat: drlMat, dayIntensity: 0.85, nightIntensity: 2.35 });
  const tailMat = stdMat(ctx, '#ff2e38', { emissive: '#ff2330', emissiveIntensity: 0.65, roughness: 0.18 });
  ctx.taillights.push({ mat: tailMat, dayIntensity: 0.55, nightIntensity: 2.0 });

  const coachW = 3.12;
  const coachH = 2.98; // body 0.82 .. 3.80
  const floorY = 0.82;

  const buildCabCoach = (dir: 1 | -1, zCenter: number): void => {
    const cab = new THREE.Group();
    cab.position.set(0, 0, zCenter);
    if (dir === -1) cab.rotation.y = Math.PI;

    // Main sculpted bullet side profile (x = +Z forward, y = Y)
    const s = new THREE.Shape();
    s.moveTo(-4.85, floorY);
    s.lineTo(2.45, floorY);
    s.quadraticCurveTo(4.75, floorY + 0.08, 5.45, floorY + 0.62); // aerodynamic nose chin
    s.quadraticCurveTo(5.65, floorY + 0.88, 5.38, floorY + 1.08);
    s.quadraticCurveTo(4.05, floorY + 1.88, 2.75, floorY + 2.55); // sleek windshield rake
    s.quadraticCurveTo(2.05, floorY + coachH, 0.85, floorY + coachH);
    s.lineTo(-4.85, floorY + coachH);
    s.closePath();

    const bodyG = extrudeSideProfile(ctx, s, coachW, 0.10, 14);
    addMesh(cab, bodyG, whiteMat, 0, 0, 0, ctx.forStage, true);

    // Underbody aerodynamic skirt
    addMesh(cab, roundedBox(ctx, coachW - 0.16, 0.52, 6.75, 1, 0.08), skirtMat, 0, 0.66, -1.25);

    // Accent waist stripe + nose wrap
    addMesh(cab, boxGeom(ctx, coachW + 0.03, 0.34, 7.65), bandAccent, 0, floorY + 0.62, -1.0);
    addMesh(cab, boxGeom(ctx, coachW + 0.035, 0.08, 7.80), goldTrim, 0, floorY + 0.42, -0.92);
    // Nose swoosh cheek accents
    const cheekG = boxGeom(ctx, coachW + 0.02, 0.22, 2.25);
    const cheek = addMesh(cab, cheekG, bandAccent, 0, floorY + 0.78, 3.65);
    cheek.rotation.x = 0.26;
    // Lower subtle glow pad accent strip (pops cleanly in Delay mode)
    addMesh(cab, boxGeom(ctx, coachW - 0.32, 0.07, 6.80), glowStrip, 0, 0.42, -1.25);

    // Panoramic black cockpit windshield mask
    const maskG = roundedBox(ctx, coachW - 0.36, 1.24, 0.32, 2, 0.08);
    const mask = addMesh(cab, maskG, winGlassMat, 0, floorY + 1.94, 3.82);
    mask.rotation.x = -0.96;
    // Side window strips
    const sideW = boxGeom(ctx, coachW + 0.025, 0.78, 6.55);
    addMesh(cab, sideW, winBandMat, 0, floorY + 1.88, -1.15);
    // Side cab triangle window
    const cabWinG = boxGeom(ctx, coachW + 0.03, 0.62, 1.35);
    addMesh(cab, cabWinG, winGlassMat, 0, floorY + 1.88, 2.45);

    // Roof HVAC fairing pod
    addMesh(cab, roundedBox(ctx, 2.05, 0.28, 3.2, 2, 0.08), roofMat, 0, floorY + coachH + 0.14, -2.2);

    // Signature Vande Bharat eyebrow LED DRL headlights (front) or red tail (rear)
    const lampMat = dir === 1 ? drlMat : tailMat;
    const drlG = boxGeom(ctx, 0.62, 0.12, 0.18);
    for (const sx of [-0.94, 0.94]) {
      const l = addMesh(cab, drlG, lampMat, sx, floorY + 0.96, 5.10);
      l.rotation.z = sx < 0 ? 0.22 : -0.22;
      l.rotation.y = sx < 0 ? -0.22 : 0.22;
    }
    // Upper nose center marker lamp
    addMesh(cab, boxGeom(ctx, 0.42, 0.14, 0.14), lampMat, 0, floorY + 2.66, 2.52);

    // Bogies
    addRailBogie(ctx, cab, 1.55, wheelMat, skirtMat, springMat, rimMat);
    addRailBogie(ctx, cab, -2.95, wheelMat, skirtMat, springMat, rimMat);

    ctx.group.add(cab);
  };

  // Leading cab (+Z) & trailing cab (-Z)
  buildCabCoach(1, 9.85);
  buildCabCoach(-1, -9.85);

  // Middle Motor Coach (MC) with twin pantographs
  const mid = new THREE.Group();
  addMesh(mid, roundedBox(ctx, coachW, coachH, 8.95, 2, 0.12), whiteMat, 0, floorY + coachH / 2, 0, ctx.forStage, true);
  addMesh(mid, roundedBox(ctx, coachW - 0.16, 0.52, 8.20, 1, 0.08), skirtMat, 0, 0.66, 0);
  addMesh(mid, boxGeom(ctx, coachW + 0.03, 0.34, 8.96), bandAccent, 0, floorY + 0.62, 0);
  addMesh(mid, boxGeom(ctx, coachW + 0.035, 0.08, 8.96), goldTrim, 0, floorY + 0.42, 0);
  addMesh(mid, boxGeom(ctx, coachW - 0.32, 0.07, 7.90), glowStrip, 0, 0.42, 0);
  addMesh(mid, boxGeom(ctx, coachW + 0.025, 0.78, 8.25), winBandMat, 0, floorY + 1.88, 0);
  addMesh(mid, roundedBox(ctx, 2.15, 0.26, 3.0, 2, 0.08), roofMat, 0, floorY + coachH + 0.13, 0);
  addPantograph(ctx, mid, floorY + coachH + 0.02, 2.95, true, metalMat, insulMat);
  addPantograph(ctx, mid, floorY + coachH + 0.02, -2.95, false, metalMat, insulMat);
  addRailBogie(ctx, mid, 2.75, wheelMat, skirtMat, springMat, rimMat);
  addRailBogie(ctx, mid, -2.75, wheelMat, skirtMat, springMat, rimMat);
  ctx.group.add(mid);

  // Dark corrugated accordion gangways connecting coaches
  const gwG = roundedBox(ctx, coachW - 0.32, coachH - 0.34, 0.68, 1, 0.05);
  addMesh(ctx.group, gwG, gangwayMat, 0, floorY + (coachH - 0.12) / 2, 4.74);
  addMesh(ctx.group, gwG, gangwayMat, 0, floorY + (coachH - 0.12) / 2, -4.74);
}

function buildKonkanExpress(ctx: ModelContext): void {
  const creamMat = stdMat(ctx, '#f2e8d2', { roughness: 0.38, metalness: 0.12 });
  const konkanBlue = stdMat(ctx, '#1b4172', { roughness: 0.36, metalness: 0.22 });
  const konkanOrange = stdMat(ctx, '#e46326', { roughness: 0.36, metalness: 0.18 });
  const roofMat = stdMat(ctx, '#9aa5b1', { roughness: 0.56, metalness: 0.35 });
  const darkMetal = stdMat(ctx, '#252c35', { roughness: 0.55, metalness: 0.45 });
  const metalMat = stdMat(ctx, '#6c7785', { roughness: 0.42, metalness: 0.65 });
  const insulMat = stdMat(ctx, '#8b3e2f', { roughness: 0.45, metalness: 0.18 });
  const springMat = stdMat(ctx, '#475569', { roughness: 0.5, metalness: 0.5 });
  const wheelMat = stdMat(ctx, '#2a3038', { roughness: 0.55, metalness: 0.55 });
  const rimMat = stdMat(ctx, '#94a3b8', { roughness: 0.32, metalness: 0.78 });
  const winGlass = glassMat(ctx, '#101d2b');
  const stripeMat = accentMat(ctx, { roughness: 0.32, metalness: 0.2 });
  const glowStrip = accentGlowMat(ctx, 0.16, 0.88);
  const winTex = makeWindowBandTex(ctx, 7, '#1b4172', '#264059', '#0a121a', true);
  const winBandMat = stdMat(ctx, '#ffffff', {
    map: winTex,
    roughness: 0.16,
    metalness: 0.5,
    emissive: '#ffce7a',
    emissiveMap: winTex,
    emissiveIntensity: 0.16,
  });
  ctx.cabinGlow.push({ mat: winBandMat, dayIntensity: 0.12, nightIntensity: 0.82 });

  const coachW = 3.12;
  const floorY = 0.86;

  // --- WAP-7 / Konkan Electric Locomotive at front (+Z = 10.2) ---
  const loco = new THREE.Group();
  loco.position.set(0, 0, 10.2);

  // Sculpted loco side profile
  const ls = new THREE.Shape();
  ls.moveTo(-4.8, floorY);
  ls.lineTo(4.8, floorY);
  ls.lineTo(5.05, floorY + 1.25);
  ls.lineTo(4.65, floorY + 2.58);
  ls.quadraticCurveTo(4.25, floorY + 3.05, 3.3, floorY + 3.05);
  ls.lineTo(-3.3, floorY + 3.05);
  ls.quadraticCurveTo(-4.25, floorY + 3.05, -4.65, floorY + 2.58);
  ls.lineTo(-5.05, floorY + 1.25);
  ls.closePath();

  addMesh(loco, extrudeSideProfile(ctx, ls, coachW, 0.08, 10), creamMat, 0, 0, 0, ctx.forStage, true);
  // Iconic red/orange nose & skirt + dynamic accent waist band
  addMesh(loco, boxGeom(ctx, coachW + 0.03, 0.58, 9.72), konkanOrange, 0, floorY + 0.44, 0);
  addMesh(loco, boxGeom(ctx, coachW + 0.04, 0.30, 9.80), stripeMat, 0, floorY + 0.92, 0);
  addMesh(loco, boxGeom(ctx, coachW + 0.02, 0.55, 1.35), konkanBlue, 0, floorY + 2.48, 3.92);
  addMesh(loco, boxGeom(ctx, coachW + 0.02, 0.55, 1.35), konkanBlue, 0, floorY + 2.48, -3.92);
  addMesh(loco, boxGeom(ctx, coachW - 0.3, 0.08, 8.6), glowStrip, 0, 0.48, 0);

  // Side louver grille panels
  const louvreG = boxGeom(ctx, coachW + 0.03, 0.92, 3.6);
  addMesh(loco, louvreG, roofMat, 0, floorY + 1.85, 0);

  // Twin front & rear angled windshields
  const wsG = boxGeom(ctx, 1.05, 0.62, 0.14);
  for (const dir of [1, -1]) {
    for (const sx of [-0.72, 0.72]) {
      const ws = addMesh(loco, wsG, winGlass, sx, floorY + 2.28, dir * 4.72);
      ws.rotation.x = dir * -0.24;
    }
    // Buffer beam + cowcatcher + twin buffers
    addMesh(loco, boxGeom(ctx, coachW - 0.06, 0.40, 0.28), konkanOrange, 0, 0.74, dir * 5.02);
    const catcher = addMesh(loco, boxGeom(ctx, 2.55, 0.42, 0.55), darkMetal, 0, 0.42, dir * 5.08);
    catcher.rotation.x = dir * 0.42;
    const bufG = trackGeom(ctx, new THREE.CylinderGeometry(0.14, 0.14, 0.36, 8));
    bufG.rotateX(Math.PI / 2);
    for (const sx of [-0.95, 0.95]) {
      addMesh(loco, bufG, darkMetal, sx, 0.74, dir * 5.26);
    }
  }
  // Twin glowing round headlamps on nose + top marker
  for (const sx of [-0.52, 0.52]) {
    addLamp(ctx, loco, 0.26, 0.22, 0.14, sx, floorY + 1.15, 5.08, '#fff2c4', 'head', 0.75, 2.5);
  }
  addLamp(ctx, loco, 0.34, 0.16, 0.14, 0, floorY + 2.75, 4.55, '#fff4cf', 'head', 0.55, 2.1);

  // Roof resistor banks & twin pantographs
  addMesh(loco, roundedBox(ctx, 2.1, 0.30, 5.1, 1, 0.05), darkMetal, 0, floorY + 3.16, 0);
  addPantograph(ctx, loco, floorY + 3.05, -2.55, true, metalMat, insulMat);
  addPantograph(ctx, loco, floorY + 3.05, 2.55, false, metalMat, insulMat);

  addRailBogie(ctx, loco, 2.75, wheelMat, darkMetal, springMat, rimMat);
  addRailBogie(ctx, loco, -2.75, wheelMat, darkMetal, springMat, rimMat);
  ctx.group.add(loco);

  // --- 2 Mandovi / LHB Express Coaches ---
  const buildCoach = (zCenter: number, isTail: boolean): void => {
    const c = new THREE.Group();
    c.position.set(0, 0, zCenter);
    addMesh(c, roundedBox(ctx, coachW, 2.78, 9.2, 2, 0.10), creamMat, 0, floorY + 1.39, 0, ctx.forStage, true);
    // Curved steel roof (arch points +Y upward, length runs along Z)
    const roofG = trackGeom(ctx, new THREE.CylinderGeometry(1.56, 1.56, 9.15, 14, 1, false, -Math.PI / 2, Math.PI));
    roofG.rotateX(-Math.PI / 2);
    roofG.scale(1, 0.24, 1);
    addMesh(c, roofG, roofMat, 0, floorY + 2.76, 0);
    // Konkan sunset-orange & navy lower band + dynamic accent stripe
    addMesh(c, boxGeom(ctx, coachW + 0.025, 0.72, 9.22), konkanOrange, 0, floorY + 0.44, 0);
    addMesh(c, boxGeom(ctx, coachW + 0.035, 0.24, 9.24), stripeMat, 0, floorY + 0.90, 0);
    addMesh(c, boxGeom(ctx, coachW + 0.025, 0.24, 9.22), konkanBlue, 0, floorY + 2.56, 0);
    addMesh(c, boxGeom(ctx, coachW - 0.35, 0.07, 8.2), glowStrip, 0, 0.56, 0);
    // Side window bays
    addMesh(c, boxGeom(ctx, coachW + 0.03, 0.84, 7.6), winBandMat, 0, floorY + 1.72, 0);
    // Roof vents
    const ventG = trackGeom(ctx, new THREE.CylinderGeometry(0.18, 0.22, 0.18, 8));
    for (const vz of [-3.0, -1.0, 1.0, 3.0]) {
      addMesh(c, ventG, darkMetal, 0, floorY + 3.12, vz);
    }
    // Underbody battery boxes
    addMesh(c, boxGeom(ctx, 2.2, 0.42, 3.6), darkMetal, 0, 0.64, 0);
    if (isTail) {
      addLamp(ctx, c, 0.26, 0.22, 0.12, -0.82, floorY + 0.96, -4.64, '#ff2630', 'tail', 0.6, 2.0);
      addLamp(ctx, c, 0.26, 0.22, 0.12, 0.82, floorY + 0.96, -4.64, '#ff2630', 'tail', 0.6, 2.0);
    }
    addRailBogie(ctx, c, 2.8, wheelMat, darkMetal, springMat, rimMat);
    addRailBogie(ctx, c, -2.8, wheelMat, darkMetal, springMat, rimMat);
    ctx.group.add(c);
  };

  buildCoach(0.05, false);
  buildCoach(-9.85, true);

  // Vestibule gangways
  const gwG = boxGeom(ctx, 1.55, 2.35, 0.68);
  addMesh(ctx.group, gwG, darkMetal, 0, floorY + 1.25, 4.92);
  addMesh(ctx.group, gwG, darkMetal, 0, floorY + 1.25, -4.92);
}

function buildSwrPassenger(ctx: ModelContext): void {
  const navyMat = stdMat(ctx, '#1b4a8a', { roughness: 0.42, metalness: 0.18 });
  const ivoryMat = stdMat(ctx, '#efe7d1', { roughness: 0.42, metalness: 0.10 });
  const amberMat = stdMat(ctx, '#e2a322', { roughness: 0.36, metalness: 0.20 });
  const roofMat = stdMat(ctx, '#737f8c', { roughness: 0.62, metalness: 0.28 });
  const darkMetal = stdMat(ctx, '#232931', { roughness: 0.60, metalness: 0.42 });
  const springMat = stdMat(ctx, '#475569', { roughness: 0.5, metalness: 0.5 });
  const wheelMat = stdMat(ctx, '#2c3239', { roughness: 0.55, metalness: 0.55 });
  const rimMat = stdMat(ctx, '#94a3b8', { roughness: 0.32, metalness: 0.78 });
  const winGlass = glassMat(ctx, '#0f1c29');
  const stripeMat = accentMat(ctx, { roughness: 0.36, metalness: 0.2 });
  const glowStrip = accentGlowMat(ctx, 0.16, 0.85);
  const winTex = makeWindowBandTex(ctx, 8, '#1b4a8a', '#213a52', '#091119', true);
  const winBandMat = stdMat(ctx, '#ffffff', {
    map: winTex,
    roughness: 0.18,
    metalness: 0.45,
    emissive: '#ffd285',
    emissiveMap: winTex,
    emissiveIntensity: 0.14,
  });
  ctx.cabinGlow.push({ mat: winBandMat, dayIntensity: 0.1, nightIntensity: 0.78 });

  const floorY = 0.86;
  const coachW = 3.08;

  // --- Classic Indian Railways WDM-3A Diesel Loco ---
  const loco = new THREE.Group();
  loco.position.set(0, 0, 10.0);
  // Deck chassis
  addMesh(loco, roundedBox(ctx, coachW, 0.34, 9.75, 1, 0.06), darkMetal, 0, floorY + 0.12, 0, ctx.forStage, true);
  // Narrower long engine hood + dynamic accent band
  addMesh(loco, roundedBox(ctx, 2.08, 2.25, 6.2, 2, 0.16), navyMat, 0, floorY + 1.38, -1.25, ctx.forStage, true);
  addMesh(loco, boxGeom(ctx, 2.12, 0.42, 6.24), ivoryMat, 0, floorY + 1.08, -1.25);
  addMesh(loco, boxGeom(ctx, 2.14, 0.16, 6.26), stripeMat, 0, floorY + 1.36, -1.25);
  // Radiator side grilles & exhaust stack
  addMesh(loco, boxGeom(ctx, 2.14, 0.65, 2.4), roofMat, 0, floorY + 2.02, -2.6);
  const stackG = trackGeom(ctx, new THREE.CylinderGeometry(0.24, 0.28, 0.36, 10));
  addMesh(loco, stackG, darkMetal, 0, floorY + 2.66, 0.25);

  // Full-width raised diesel cab + short nose (+Z)
  addMesh(loco, roundedBox(ctx, 2.86, 2.65, 2.25, 2, 0.12), navyMat, 0, floorY + 1.56, 2.15, ctx.forStage, true);
  addMesh(loco, roundedBox(ctx, 2.06, 1.55, 2.05, 2, 0.16), navyMat, 0, floorY + 1.02, 3.85, ctx.forStage, true);
  addMesh(loco, boxGeom(ctx, 2.10, 0.34, 2.08), ivoryMat, 0, floorY + 0.92, 3.85);
  addMesh(loco, boxGeom(ctx, 2.12, 0.16, 2.10), stripeMat, 0, floorY + 1.15, 3.85);
  // Amber chevron hazard nose plate & twin front cab windows
  addMesh(loco, boxGeom(ctx, 2.95, 0.38, 0.24), amberMat, 0, 0.78, 4.88);
  addMesh(loco, boxGeom(ctx, 2.65, 0.08, 8.2), glowStrip, 0, 0.56, 0);
  for (const sx of [-0.82, 0.82]) {
    addMesh(loco, boxGeom(ctx, 0.72, 0.56, 0.12), winGlass, sx, floorY + 2.28, 3.24);
  }
  addLamp(ctx, loco, 0.26, 0.22, 0.14, 0, floorY + 1.66, 4.88, '#fff1c2', 'head', 0.75, 2.5);
  addLamp(ctx, loco, 0.28, 0.16, 0.14, 0, floorY + 2.68, 3.25, '#fff4cf', 'head', 0.5, 2.0);
  // Side walkway handrails for stage detail
  if (ctx.forStage) {
    const railG = boxGeom(ctx, 0.05, 0.05, 6.2);
    for (const sx of [-1.42, 1.42]) {
      addMesh(loco, railG, amberMat, sx, floorY + 1.05, -1.25);
    }
  }
  addRailBogie(ctx, loco, 2.7, wheelMat, darkMetal, springMat, rimMat);
  addRailBogie(ctx, loco, -2.7, wheelMat, darkMetal, springMat, rimMat);
  ctx.group.add(loco);

  // --- 2 Classic Blue/Ivory ICF Passenger Coaches ---
  const buildIcf = (zCenter: number, isTail: boolean): void => {
    const c = new THREE.Group();
    c.position.set(0, 0, zCenter);
    addMesh(c, roundedBox(ctx, coachW, 2.72, 9.1, 2, 0.10), navyMat, 0, floorY + 1.36, 0, ctx.forStage, true);
    const roofG = trackGeom(ctx, new THREE.CylinderGeometry(1.54, 1.54, 9.05, 14, 1, false, -Math.PI / 2, Math.PI));
    roofG.rotateX(-Math.PI / 2);
    roofG.scale(1, 0.26, 1);
    addMesh(c, roofG, roofMat, 0, floorY + 2.70, 0);
    addMesh(c, boxGeom(ctx, coachW + 0.03, 0.42, 9.12), ivoryMat, 0, floorY + 1.02, 0);
    addMesh(c, boxGeom(ctx, coachW + 0.035, 0.14, 9.14), stripeMat, 0, floorY + 0.72, 0);
    addMesh(c, boxGeom(ctx, coachW - 0.36, 0.07, 8.0), glowStrip, 0, 0.56, 0);
    addMesh(c, boxGeom(ctx, coachW + 0.03, 0.78, 7.6), winBandMat, 0, floorY + 1.72, 0);
    const ventG = trackGeom(ctx, new THREE.CylinderGeometry(0.16, 0.20, 0.20, 8));
    for (const vz of [-2.8, -0.9, 0.9, 2.8]) {
      addMesh(c, ventG, darkMetal, 0, floorY + 3.06, vz);
    }
    addMesh(c, boxGeom(ctx, 2.1, 0.42, 3.3), darkMetal, 0, 0.64, 0);
    if (isTail) {
      addLamp(ctx, c, 0.24, 0.20, 0.12, -0.80, floorY + 0.95, -4.58, '#ff2630', 'tail', 0.6, 2.0);
      addLamp(ctx, c, 0.24, 0.20, 0.12, 0.80, floorY + 0.95, -4.58, '#ff2630', 'tail', 0.6, 2.0);
    }
    addRailBogie(ctx, c, 2.75, wheelMat, darkMetal, springMat, rimMat);
    addRailBogie(ctx, c, -2.75, wheelMat, darkMetal, springMat, rimMat);
    ctx.group.add(c);
  };

  buildIcf(0.10, false);
  buildIcf(-9.65, true);

  const gwG = boxGeom(ctx, 1.50, 2.28, 0.65);
  addMesh(ctx.group, gwG, darkMetal, 0, floorY + 1.24, 4.90);
  addMesh(ctx.group, gwG, darkMetal, 0, floorY + 1.24, -4.78);
}

// ---------------------------------------------------------------------------
// 2. BUSES (ktc-ev | ktc-classic)
// ---------------------------------------------------------------------------

function buildKtcEv(ctx: ModelContext): void {
  const whiteMat = stdMat(ctx, '#f2f5f7', { roughness: 0.28, metalness: 0.15 });
  const darkTrim = stdMat(ctx, '#1c232c', { roughness: 0.58, metalness: 0.22 });
  const roofPodMat = stdMat(ctx, '#d4dce2', { roughness: 0.40, metalness: 0.22 });
  const tireMat = stdMat(ctx, '#1a1d21', { roughness: 0.86, metalness: 0.05 });
  const rimMat = stdMat(ctx, '#c7d2dc', { roughness: 0.26, metalness: 0.80 });
  const hubMat = stdMat(ctx, '#2f3842', { roughness: 0.42, metalness: 0.65 });
  const winGlass = glassMat(ctx, '#0d1924');
  const bandAccent = accentMat(ctx, { roughness: 0.30, metalness: 0.22 });
  const glowStrip = accentGlowMat(ctx, 0.18, 0.90);

  const W = 2.55;
  const L = 9.75;
  const floorY = 0.38;

  // Sculpted side profile
  const s = new THREE.Shape();
  s.moveTo(-L / 2, floorY);
  s.lineTo(L / 2 - 0.12, floorY);
  s.quadraticCurveTo(L / 2 + 0.05, floorY + 0.20, L / 2, floorY + 1.35);
  s.quadraticCurveTo(L / 2 - 0.06, floorY + 2.55, L / 2 - 0.32, floorY + 2.74);
  s.lineTo(-L / 2 + 0.18, floorY + 2.74);
  s.quadraticCurveTo(-L / 2, floorY + 2.74, -L / 2, floorY + 2.48);
  s.closePath();

  addMesh(ctx.group, extrudeSideProfile(ctx, s, W, 0.11, 10), whiteMat, 0, 0, 0, ctx.forStage, true);

  // Lower skirt & dynamic teal-mint EV accent livery
  addMesh(ctx.group, roundedBox(ctx, W + 0.02, 0.56, L - 0.14, 1, 0.05), bandAccent, 0, floorY + 0.36, -0.02);
  addMesh(ctx.group, boxGeom(ctx, W + 0.03, 0.18, L - 1.6), bandAccent, 0, floorY + 2.46, -0.5);
  // Subtle lower LED accent marker strip (pops in Delay mode!)
  addMesh(ctx.group, boxGeom(ctx, W - 0.14, 0.06, L - 2.2), glowStrip, 0, floorY + 0.06, -0.2);

  // Flush panoramic dark windshield
  const frontGlass = addMesh(ctx.group, roundedBox(ctx, W - 0.16, 1.56, 0.18, 2, 0.06), winGlass, 0, floorY + 1.68, L / 2 - 0.04);
  frontGlass.rotation.x = -0.08;
  // Side flush dark window band + glossy black pillar mullions
  addMesh(ctx.group, boxGeom(ctx, W + 0.03, 1.12, L - 0.95), winGlass, 0, floorY + 1.72, -0.15);
  const pillarG = boxGeom(ctx, W + 0.045, 1.14, 0.12);
  for (const pz of [-3.3, -1.6, 0.1, 1.8, 3.2]) {
    addMesh(ctx.group, pillarG, darkTrim, 0, floorY + 1.72, pz);
  }
  // Curb-side passenger doors (+X is LEFT/curbside in India!)
  addMesh(ctx.group, boxGeom(ctx, 0.06, 2.02, 1.12), darkTrim, W / 2 + 0.01, floorY + 1.14, 3.05);
  addMesh(ctx.group, boxGeom(ctx, 0.06, 2.02, 1.12), darkTrim, W / 2 + 0.01, floorY + 1.14, -0.65);

  // Rooftop EV battery pack pods
  addMesh(ctx.group, roundedBox(ctx, 2.02, 0.34, 4.95, 2, 0.10), roofPodMat, 0, floorY + 2.86, 0.15, ctx.forStage, true);
  addMesh(ctx.group, boxGeom(ctx, 2.06, 0.10, 4.2), bandAccent, 0, floorY + 2.88, 0.15);
  addMesh(ctx.group, roundedBox(ctx, 1.85, 0.24, 1.8, 2, 0.07), roofPodMat, 0, floorY + 2.82, -3.25);

  // Glowing amber LED route matrix on front brow
  const ledTex = makeLedMatrixTex(ctx, 'EV-1 MOPA', '#ffb838');
  const ledMat = stdMat(ctx, '#ffffff', {
    map: ledTex,
    emissive: '#ffaa24',
    emissiveMap: ledTex,
    emissiveIntensity: 0.95,
    roughness: 0.2,
  });
  ctx.cabinGlow.push({ mat: ledMat, dayIntensity: 0.72, nightIntensity: 1.85 });
  addMesh(ctx.group, trackGeom(ctx, new THREE.PlaneGeometry(1.56, 0.36)), ledMat, 0, floorY + 2.38, L / 2 + 0.085);

  // Side rear-view mirrors on tubular arms
  const mirG = roundedBox(ctx, 0.14, 0.42, 0.22, 1, 0.04);
  const armG = boxGeom(ctx, 0.32, 0.05, 0.06);
  for (const sx of [-1, 1]) {
    addMesh(ctx.group, armG, darkTrim, sx * (W / 2 + 0.14), floorY + 1.92, L / 2 - 0.12);
    addMesh(ctx.group, mirG, darkTrim, sx * (W / 2 + 0.26), floorY + 1.72, L / 2 + 0.05);
  }

  // Dark wheel arch recesses + 4 dual-width wheels touching y=0
  const wheelR = 0.48;
  const archG = trackGeom(ctx, new THREE.CylinderGeometry(wheelR + 0.09, wheelR + 0.09, 0.40, 12, 1, false, -Math.PI / 2, Math.PI));
  archG.rotateX(-Math.PI / 2);
  archG.rotateY(Math.PI / 2);
  for (const z of [2.95, -2.55]) {
    const ww = z < 0 ? 0.38 : 0.30;
    for (const sx of [-1, 1]) {
      addMesh(ctx.group, archG, darkTrim, sx * (W / 2 - 0.16), wheelR, z);
      createWheel(ctx, ctx.group, sx * (W / 2 - 0.12), wheelR, z, wheelR, ww, tireMat, rimMat, hubMat, ctx.forStage);
    }
  }

  // Headlights + rear vertical LED taillight bars + rear glass
  addMesh(ctx.group, boxGeom(ctx, W - 0.55, 0.78, 0.10), winGlass, 0, floorY + 1.78, -L / 2 - 0.01);
  for (const sx of [-0.90, 0.90]) {
    addLamp(ctx, ctx.group, 0.40, 0.18, 0.12, sx, floorY + 0.56, L / 2 - 0.01, '#eef8ff', 'head', 0.75, 2.5);
    addLamp(ctx, ctx.group, 0.18, 0.68, 0.12, sx * 1.12, floorY + 0.88, -L / 2 - 0.01, '#ff2630', 'tail', 0.55, 2.1);
  }
}

function buildKtcClassic(ctx: ModelContext): void {
  const creamMat = stdMat(ctx, '#f2ebda', { roughness: 0.38, metalness: 0.10 });
  const ktcRed = stdMat(ctx, '#be262c', { roughness: 0.36, metalness: 0.14 });
  const goldMat = stdMat(ctx, '#d9a424', { roughness: 0.34, metalness: 0.48 });
  const darkTrim = stdMat(ctx, '#1e2226', { roughness: 0.60, metalness: 0.25 });
  const tireMat = stdMat(ctx, '#1b1e22', { roughness: 0.88, metalness: 0.04 });
  const rimMat = stdMat(ctx, '#bcc6d0', { roughness: 0.34, metalness: 0.72 });
  const hubMat = stdMat(ctx, '#8b1f23', { roughness: 0.45, metalness: 0.3 });
  const winGlass = glassMat(ctx, '#111f2c');
  const bandAccent = accentMat(ctx, { roughness: 0.30, metalness: 0.28 });
  const glowStrip = accentGlowMat(ctx, 0.14, 0.86);

  const W = 2.52;
  const L = 9.5;
  const floorY = 0.42;

  // Slightly boxy classic arched body
  const s = new THREE.Shape();
  s.moveTo(-L / 2, floorY);
  s.lineTo(L / 2, floorY);
  s.lineTo(L / 2, floorY + 2.38);
  s.quadraticCurveTo(L / 2, floorY + 2.68, L / 2 - 0.30, floorY + 2.72);
  s.lineTo(-L / 2 + 0.25, floorY + 2.72);
  s.quadraticCurveTo(-L / 2, floorY + 2.72, -L / 2, floorY + 2.40);
  s.closePath();

  addMesh(ctx.group, extrudeSideProfile(ctx, s, W, 0.09, 10), creamMat, 0, 0, 0, ctx.forStage, true);
  // Iconic KTC crimson lower band & front nose apron + gold/accent trim pinstripe
  addMesh(ctx.group, boxGeom(ctx, W + 0.025, 0.96, L + 0.02), ktcRed, 0, floorY + 0.50, 0);
  addMesh(ctx.group, boxGeom(ctx, W + 0.035, 0.14, L + 0.03), bandAccent, 0, floorY + 1.06, 0);
  addMesh(ctx.group, boxGeom(ctx, W + 0.035, 0.06, L + 0.03), goldMat, 0, floorY + 0.96, 0);
  addMesh(ctx.group, boxGeom(ctx, W + 0.02, 0.24, L - 0.24), ktcRed, 0, floorY + 2.52, -0.05);
  addMesh(ctx.group, boxGeom(ctx, W - 0.16, 0.06, L - 2.0), glowStrip, 0, floorY + 0.04, -0.2);

  // Curved roof cap + luggage rack rails in stage mode + vents
  const roofG = roundedBox(ctx, W - 0.28, 0.18, L - 0.55, 2, 0.08);
  addMesh(ctx.group, roofG, creamMat, 0, floorY + 2.74, -0.05);
  addMesh(ctx.group, roundedBox(ctx, 1.45, 0.14, 1.5, 1, 0.04), darkTrim, 0, floorY + 2.86, 1.6);
  addMesh(ctx.group, roundedBox(ctx, 1.45, 0.14, 1.5, 1, 0.04), darkTrim, 0, floorY + 2.86, -1.8);
  if (ctx.forStage) {
    const rackRailG = boxGeom(ctx, 0.06, 0.06, 4.8);
    for (const sx of [-0.95, 0.95]) {
      addMesh(ctx.group, rackRailG, rimMat, sx, floorY + 2.94, -0.25);
    }
  }

  // Passenger window bays with cream dividers
  const winTex = makeWindowBandTex(ctx, 7, '#22262b', '#273f56', '#0c151f', true);
  const winMat = stdMat(ctx, '#ffffff', {
    map: winTex,
    roughness: 0.15,
    metalness: 0.55,
    emissive: '#ffd58a',
    emissiveMap: winTex,
    emissiveIntensity: 0.14,
  });
  ctx.cabinGlow.push({ mat: winMat, dayIntensity: 0.1, nightIntensity: 0.72 });
  addMesh(ctx.group, boxGeom(ctx, W + 0.03, 0.94, L - 1.35), winMat, 0, floorY + 1.78, -0.18);

  // Split front windshield + destination board
  addMesh(ctx.group, boxGeom(ctx, W - 0.24, 1.02, 0.12), winGlass, 0, floorY + 1.76, L / 2 + 0.02);
  addMesh(ctx.group, boxGeom(ctx, 0.08, 1.06, 0.14), darkTrim, 0, floorY + 1.76, L / 2 + 0.03);
  const ledTex = makeLedMatrixTex(ctx, 'PANAJI KTC', '#ffd35c', '#201816');
  const ledMat = stdMat(ctx, '#ffffff', {
    map: ledTex,
    emissive: '#ffb838',
    emissiveMap: ledTex,
    emissiveIntensity: 0.72,
    roughness: 0.25,
  });
  ctx.cabinGlow.push({ mat: ledMat, dayIntensity: 0.55, nightIntensity: 1.6 });
  addMesh(ctx.group, trackGeom(ctx, new THREE.PlaneGeometry(1.42, 0.30)), ledMat, 0, floorY + 2.40, L / 2 + 0.10);

  // Side curb folding doors (+X) + bumpers + mirrors
  addMesh(ctx.group, boxGeom(ctx, 0.06, 2.02, 0.96), ktcRed, W / 2 + 0.01, floorY + 1.12, 3.05);
  addMesh(ctx.group, boxGeom(ctx, 0.06, 2.02, 0.96), ktcRed, W / 2 + 0.01, floorY + 1.12, -2.55);
  addMesh(ctx.group, roundedBox(ctx, W + 0.06, 0.24, 0.26, 1, 0.05), darkTrim, 0, floorY + 0.16, L / 2 + 0.04);
  addMesh(ctx.group, roundedBox(ctx, W + 0.06, 0.24, 0.26, 1, 0.05), darkTrim, 0, floorY + 0.16, -L / 2 - 0.04);
  for (const sx of [-1, 1]) {
    addMesh(ctx.group, boxGeom(ctx, 0.12, 0.38, 0.20), darkTrim, sx * (W / 2 + 0.22), floorY + 1.72, L / 2 - 0.02);
  }

  // Wheels touching y=0
  const wheelR = 0.48;
  for (const z of [2.85, -2.55]) {
    for (const sx of [-1, 1]) {
      createWheel(ctx, ctx.group, sx * (W / 2 - 0.12), wheelR, z, wheelR, z < 0 ? 0.38 : 0.30, tireMat, rimMat, hubMat, ctx.forStage);
    }
  }

  // Front grille + classic headlamps + taillights + rear glass
  addMesh(ctx.group, boxGeom(ctx, 1.38, 0.38, 0.08), darkTrim, 0, floorY + 0.56, L / 2 + 0.06);
  addMesh(ctx.group, boxGeom(ctx, W - 0.52, 0.72, 0.10), winGlass, 0, floorY + 1.80, -L / 2 - 0.01);
  for (const sx of [-0.90, 0.90]) {
    addLamp(ctx, ctx.group, 0.34, 0.20, 0.10, sx, floorY + 0.54, L / 2 + 0.07, '#fff2c2', 'head', 0.75, 2.5);
    addLamp(ctx, ctx.group, 0.26, 0.38, 0.10, sx, floorY + 0.74, -L / 2 - 0.03, '#ff2630', 'tail', 0.55, 2.0);
  }
}

// ---------------------------------------------------------------------------
// 3. FERRY — Authentic Goa RND Double-Ended Ro-Ro Ferry
// ---------------------------------------------------------------------------

function buildGoaFerry(ctx: ModelContext): void {
  const hullWhite = stdMat(ctx, '#f2f5f8', { roughness: 0.36, metalness: 0.14 });
  const bootDark = stdMat(ctx, '#1e2f3d', { roughness: 0.65, metalness: 0.22 });
  const rubberMat = stdMat(ctx, '#191d21', { roughness: 0.88, metalness: 0.05 });
  const steelRampMat = stdMat(ctx, '#38424d', { roughness: 0.62, metalness: 0.45 });
  const buoyOrange = stdMat(ctx, '#f26022', { roughness: 0.38, metalness: 0.08 });
  const glass = glassMat(ctx, '#0f202f');
  const mastMat = stdMat(ctx, '#dce3ea', { roughness: 0.42, metalness: 0.48 });
  const stripeAccent = accentMat(ctx, { roughness: 0.34, metalness: 0.24 });
  const glowStrip = accentGlowMat(ctx, 0.16, 0.88);
  const deckTex = makeFerryDeckTex(ctx);
  const deckMat = stdMat(ctx, '#ffffff', { map: deckTex, roughness: 0.78, metalness: 0.15 });

  const rig = new THREE.Group();
  ctx.bobGroup = rig;
  ctx.bobAmp = 0.012;
  ctx.group.add(rig);

  const halfL = 9.0; // 18m long
  const halfW = 3.2; // 6.4m wide
  const deckY = 1.06;

  // Double-ended pontoon hull (flat keel touching y=0)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-2.35, -halfL);
  hullShape.lineTo(2.35, -halfL);
  hullShape.lineTo(halfW, -halfL + 3.0);
  hullShape.lineTo(halfW, halfL - 3.0);
  hullShape.lineTo(2.35, halfL);
  hullShape.lineTo(-2.35, halfL);
  hullShape.lineTo(-halfW, halfL - 3.0);
  hullShape.lineTo(-halfW, -halfL + 3.0);
  hullShape.closePath();

  addMesh(rig, extrudePlanHull(ctx, hullShape, deckY, 0.05, 0.04, 8), hullWhite, 0, 0, 0, ctx.forStage, true);
  // Dark anti-fouling lower boot + cobalt/teal dynamic waterline stripe
  addMesh(rig, extrudePlanHull(ctx, hullShape, 0.32, 0.06, 0.0, 8), bootDark, 0, 0.02, 0);
  addMesh(rig, extrudePlanHull(ctx, hullShape, 0.24, 0.075, 0.0, 8), stripeAccent, 0, 0.56, 0);
  addMesh(rig, extrudePlanHull(ctx, hullShape, 0.06, 0.085, 0.0, 8), glowStrip, 0, 0.86, 0);

  // Flat weathered grey car-loading deck with yellow lane stripes
  const deckG = trackGeom(ctx, new THREE.PlaneGeometry(5.85, 16.8));
  deckG.rotateX(-Math.PI / 2);
  addMesh(rig, deckG, deckMat, 0, deckY + 0.045, 0, false, true);

  // Rubber side rub rails
  for (const sx of [-1, 1]) {
    addMesh(rig, boxGeom(ctx, 0.16, 0.18, 12.2), rubberMat, sx * (halfW + 0.06), 0.78, 0);
  }

  // Side low steel bulwarks + safety railing stanchions + orange lifebuoys
  const buoyG = trackGeom(ctx, new THREE.TorusGeometry(0.28, 0.085, 8, 16));
  buoyG.rotateY(Math.PI / 2);
  for (const sx of [-1, 1]) {
    const bx = sx * (halfW - 0.14);
    addMesh(rig, boxGeom(ctx, 0.22, 0.72, 11.4), hullWhite, bx, deckY + 0.38, 0, ctx.forStage, true);
    addMesh(rig, boxGeom(ctx, 0.25, 0.10, 11.4), stripeAccent, bx, deckY + 0.74, 0);
    if (ctx.forStage) {
      addMesh(rig, boxGeom(ctx, 0.07, 0.07, 11.6), mastMat, bx, deckY + 1.12, 0);
      for (let z = -5.4; z <= 5.4; z += 1.8) {
        addMesh(rig, boxGeom(ctx, 0.06, 0.40, 0.06), mastMat, bx, deckY + 0.94, z);
      }
    }
    for (const bz of [-3.6, 0, 3.6]) {
      addMesh(rig, buoyG, buoyOrange, sx * (halfW + 0.02), deckY + 0.56, bz);
    }
  }

  // Bow & stern hinged folding loading ramp gates + hoist posts
  for (const dir of [1, -1]) {
    const rampPivot = new THREE.Group();
    rampPivot.position.set(0, deckY + 0.06, dir * (halfL - 0.2));
    // Raised slightly like ferry cruising between jetties
    const hinge = new THREE.Group();
    hinge.rotation.x = dir * -1.12;
    addMesh(hinge, boxGeom(ctx, 4.35, 0.14, 2.35), steelRampMat, 0, 0, dir * 1.15, ctx.forStage, false);
    // Orange safety threshold bar near outer ramp edge
    addMesh(hinge, boxGeom(ctx, 4.18, 0.16, 0.14), buoyOrange, 0, 0.06, dir * 2.02);
    rampPivot.add(hinge);
    rig.add(rampPivot);

    // Twin hoist gantry posts
    for (const sx of [-2.28, 2.28]) {
      addMesh(rig, boxGeom(ctx, 0.18, 2.25, 0.18), mastMat, sx, deckY + 1.12, dir * (halfL - 0.6));
      if (ctx.forStage) {
        addMesh(rig, boxGeom(ctx, 0.06, 0.06, 1.4), steelRampMat, sx * 0.94, deckY + 1.8, dir * (halfL - 0.1));
      }
    }
  }

  // Starboard (-X) offset iconic Goa RND Wheelhouse!
  const wh = new THREE.Group();
  wh.position.set(-2.12, deckY, -0.35);
  // Lower pedestal / passenger cabin kiosk
  addMesh(wh, roundedBox(ctx, 1.95, 2.35, 5.1, 2, 0.08), hullWhite, 0, 1.18, 0, ctx.forStage, true);
  addMesh(wh, boxGeom(ctx, 1.98, 0.34, 5.14), stripeAccent, 0, 1.16, 0);
  // Upper bridge house w/ overhanging sun visor & dark wrap-around glazing
  addMesh(wh, roundedBox(ctx, 2.15, 1.55, 3.65, 2, 0.08), hullWhite, 0, 3.05, 0.18, ctx.forStage, true);
  addMesh(wh, boxGeom(ctx, 2.20, 0.72, 3.30), glass, 0, 3.22, 0.22);
  addMesh(wh, roundedBox(ctx, 2.48, 0.16, 4.18, 2, 0.06), hullWhite, 0, 3.88, 0.22);
  // Warm wheelhouse interior glow at night
  const cabinLightMat = stdMat(ctx, '#ffdf9a', { emissive: '#ffbc47', emissiveIntensity: 0.12, roughness: 0.35 });
  ctx.cabinGlow.push({ mat: cabinLightMat, dayIntensity: 0.08, nightIntensity: 0.95 });
  addMesh(wh, boxGeom(ctx, 1.65, 0.56, 2.85), cabinLightMat, 0, 3.20, 0.22);
  // Rotating radar scanner bar on roof
  const radarPivot = new THREE.Group();
  radarPivot.position.set(0, 4.18, 0.25);
  addMesh(radarPivot, boxGeom(ctx, 0.14, 0.26, 0.14), mastMat, 0, 0, 0);
  addMesh(radarPivot, boxGeom(ctx, 1.32, 0.10, 0.18), hullWhite, 0, 0.18, 0);
  wh.add(radarPivot);
  ctx.rotors.push({ obj: radarPivot, axis: 'y', radPerSec: 2.4 });
  rig.add(wh);

  // Twin masts + green starboard (-X) & red port (+X) navigation lights
  const mastG = trackGeom(ctx, new THREE.CylinderGeometry(0.06, 0.09, 2.6, 8));
  addMesh(rig, mastG, mastMat, -2.12, deckY + 5.1, 1.4);
  addMesh(rig, mastG, mastMat, 2.75, deckY + 2.0, 4.2);

  const navGreen = stdMat(ctx, '#22c55e', { emissive: '#22c55e', emissiveIntensity: 0.85, roughness: 0.2 });
  const navRed = stdMat(ctx, '#ef4444', { emissive: '#ef4444', emissiveIntensity: 0.85, roughness: 0.2 });
  const mastWhite = stdMat(ctx, '#fff7d6', { emissive: '#fff0ad', emissiveIntensity: 0.85, roughness: 0.2 });
  ctx.navGreenMats.push(navGreen);
  ctx.navRedMats.push(navRed);
  ctx.strobeWhiteMats.push(mastWhite);
  const bulbG = trackGeom(ctx, new THREE.SphereGeometry(0.14, 8, 8));
  addMesh(rig, bulbG, navGreen, -2.98, deckY + 3.96, 1.55); // Starboard (-X) = green
  addMesh(rig, bulbG, navRed, 2.98, deckY + 1.85, 4.20);   // Port (+X) = red
  addMesh(rig, bulbG, mastWhite, -2.12, deckY + 6.45, 1.40);

  // 2 tiny parked cars + 1 mint scooter on car deck!
  const addMiniCar = (cx: number, cz: number, bodyHex: string, taxi: boolean): void => {
    const car = new THREE.Group();
    car.position.set(cx, deckY + 0.05, cz);
    const cm = stdMat(ctx, bodyHex, { roughness: 0.32, metalness: 0.3 });
    addMesh(car, roundedBox(ctx, 1.62, 0.62, 3.65, 1, 0.10), cm, 0, 0.50, 0, ctx.forStage, false);
    addMesh(car, roundedBox(ctx, 1.42, 0.50, 1.98, 1, 0.10), glass, 0, 0.98, -0.15);
    addMesh(car, boxGeom(ctx, 1.38, 0.08, 1.60), cm, 0, 1.24, -0.15);
    if (taxi) {
      addMesh(car, boxGeom(ctx, 1.66, 0.12, 3.68), stripeAccent, 0, 0.50, 0);
      addMesh(car, boxGeom(ctx, 0.42, 0.16, 0.20), buoyOrange, 0, 1.34, 0.18);
    }
    const twG = trackGeom(ctx, new THREE.CylinderGeometry(0.27, 0.27, 0.18, 10));
    twG.rotateZ(Math.PI / 2);
    for (const wx of [-0.76, 0.76]) {
      for (const wz of [-1.1, 1.1]) {
        addMesh(car, twG, rubberMat, wx, 0.27, wz);
      }
    }
    rig.add(car);
  };
  addMiniCar(0.95, 2.35, '#f2f5f7', true);
  addMiniCar(0.85, -3.25, '#8ab4d6', false);

  // Cute mint Goan scooter parked forward-starboard
  const sc = new THREE.Group();
  sc.position.set(1.35, deckY + 0.05, 5.55);
  sc.rotation.y = 0.18;
  const scMat = stdMat(ctx, '#45c7b5', { roughness: 0.35, metalness: 0.22 });
  addMesh(sc, roundedBox(ctx, 0.44, 0.46, 1.25, 1, 0.08), scMat, 0, 0.44, 0);
  addMesh(sc, boxGeom(ctx, 0.52, 0.10, 0.10), rubberMat, 0, 0.92, 0.42);
  addMesh(sc, boxGeom(ctx, 0.16, 0.46, 0.16), scMat, 0, 0.68, 0.44);
  rig.add(sc);
}

// ---------------------------------------------------------------------------
// 4. SHIPS (casino | cargo)
// ---------------------------------------------------------------------------

function buildCasinoShip(ctx: ModelContext): void {
  const hullNavy = stdMat(ctx, '#13243e', { roughness: 0.38, metalness: 0.26 });
  const bootRed = stdMat(ctx, '#8f1f2b', { roughness: 0.55, metalness: 0.16 });
  const whiteMat = stdMat(ctx, '#f5f6f8', { roughness: 0.32, metalness: 0.14 });
  const goldMat = stdMat(ctx, '#e2b23b', { roughness: 0.28, metalness: 0.68 });
  const funnelRed = stdMat(ctx, '#c82333', { roughness: 0.34, metalness: 0.22 });
  const darkCap = stdMat(ctx, '#1e2228', { roughness: 0.62, metalness: 0.35 });
  const awningAccent = accentMat(ctx, { roughness: 0.34, metalness: 0.16 });
  const glowStrip = accentGlowMat(ctx, 0.28, 1.15);
  const glass = glassMat(ctx, '#0f1f30');
  const winTex = makeWindowBandTex(ctx, 14, '#eef1f5', '#2a4258', '#101d2b', true);
  const deckWinMat = stdMat(ctx, '#ffffff', {
    map: winTex,
    roughness: 0.20,
    metalness: 0.42,
    emissive: '#ffcf7a',
    emissiveMap: winTex,
    emissiveIntensity: 0.34,
  });
  ctx.cabinGlow.push({ mat: deckWinMat, dayIntensity: 0.22, nightIntensity: 1.25 });

  const festoonMat = stdMat(ctx, '#fff1b8', {
    emissive: '#ffcb5c',
    emissiveIntensity: 0.65,
    roughness: 0.2,
  });
  ctx.festoonGlow.push({ mat: festoonMat, dayIntensity: 0.35, nightIntensity: 2.2 });

  const rig = new THREE.Group();
  ctx.bobGroup = rig;
  ctx.bobAmp = 0.008;
  ctx.group.add(rig);

  // Sweeping cruise hull plan (30m long x 8.8m wide, bow at +Z)
  const hs = new THREE.Shape();
  hs.moveTo(-3.4, 14.8);      // stern (-Z)
  hs.lineTo(3.4, 14.8);
  hs.quadraticCurveTo(4.4, 14.2, 4.4, 9.0);
  hs.lineTo(4.4, -7.2);
  hs.quadraticCurveTo(4.2, -12.6, 0, -15.4); // flared pointed bow (+Z)
  hs.quadraticCurveTo(-4.2, -12.6, -4.4, -7.2);
  hs.lineTo(-4.4, 9.0);
  hs.quadraticCurveTo(-4.4, 14.2, -3.4, 14.8);
  hs.closePath();

  addMesh(rig, extrudePlanHull(ctx, hs, 2.75, 0.06, 0.04, 14), hullNavy, 0, 0, 0, ctx.forStage, true);
  addMesh(rig, extrudePlanHull(ctx, hs, 0.72, 0.07, 0.0, 14), bootRed, 0, 0.02, 0);
  addMesh(rig, extrudePlanHull(ctx, hs, 0.24, 0.08, 0.0, 14), goldMat, 0, 2.38, 0);
  addMesh(rig, extrudePlanHull(ctx, hs, 0.16, 0.09, 0.0, 14), glowStrip, 0, 2.66, 0);

  // 4 tiered white casino decks with warm glowing cabin window bands
  const tiers = [
    { w: 7.9, h: 1.85, l: 21.8, y: 2.75, z: -1.4 },
    { w: 7.3, h: 1.80, l: 19.6, y: 4.60, z: -1.8 },
    { w: 6.6, h: 1.70, l: 16.4, y: 6.40, z: -2.1 },
    { w: 5.5, h: 1.55, l: 10.6, y: 8.10, z: -0.6 },
  ];
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    addMesh(rig, roundedBox(ctx, t.w, t.h, t.l, 2, 0.16), whiteMat, 0, t.y + t.h / 2, t.z, ctx.forStage, true);
    // Promenade overhang lip
    addMesh(rig, roundedBox(ctx, t.w + 0.36, 0.18, t.l + 0.36, 1, 0.06), whiteMat, 0, t.y + t.h, t.z);
    if (i < 3) {
      addMesh(rig, boxGeom(ctx, t.w + 0.03, 0.88, t.l - 1.2), deckWinMat, 0, t.y + t.h * 0.56, t.z);
      // Warm festoon light strips along side railings
      for (const sx of [-1, 1]) {
        addMesh(rig, boxGeom(ctx, 0.08, 0.08, t.l - 0.6), festoonMat, sx * (t.w / 2 + 0.18), t.y + t.h + 0.16, t.z);
      }
    }
  }

  // Arched top panoramic bridge house w/ flying wing decks
  addMesh(rig, roundedBox(ctx, 7.6, 0.92, 2.5, 2, 0.14), whiteMat, 0, 8.75, 4.15);
  addMesh(rig, roundedBox(ctx, 7.7, 0.62, 1.9, 1, 0.08), glass, 0, 8.95, 4.48);

  // Curved rooftop sun-deck awning canopy (arch points +Y upward, length along Z)
  const canopyG = trackGeom(ctx, new THREE.CylinderGeometry(2.85, 2.85, 6.2, 12, 1, true, -Math.PI * 0.42, Math.PI * 0.84));
  canopyG.rotateX(-Math.PI / 2);
  canopyG.scale(1, 0.28, 1);
  addMesh(rig, canopyG, awningAccent, 0, 10.15, -1.8);
  for (const sx of [-2.3, 2.3]) {
    for (const sz of [-4.4, 0.8]) {
      addMesh(rig, boxGeom(ctx, 0.12, 1.0, 0.12), goldMat, sx, 9.85, sz);
    }
  }

  // Twin iconic raked crimson/gold casino funnels
  for (const fz of [-4.8, -8.2]) {
    const fn = new THREE.Group();
    fn.position.set(0, 9.65, fz);
    fn.rotation.x = -0.18;
    addMesh(fn, roundedBox(ctx, 2.0, 2.75, 2.6, 2, 0.28), funnelRed, 0, 1.15, 0, ctx.forStage, true);
    addMesh(fn, boxGeom(ctx, 2.04, 0.34, 2.64), goldMat, 0, 1.65, 0);
    addMesh(fn, boxGeom(ctx, 2.04, 0.22, 2.64), awningAccent, 0, 1.25, 0);
    addMesh(fn, roundedBox(ctx, 1.85, 0.42, 2.4, 1, 0.18), darkCap, 0, 2.55, 0);
    rig.add(fn);
  }

  // Hanging white lifeboats along flanks
  const boatG = roundedBox(ctx, 0.82, 0.65, 2.8, 2, 0.24);
  for (const sx of [-1, 1]) {
    for (const bz of [-2.5, 1.5]) {
      addMesh(rig, boatG, whiteMat, sx * 4.18, 4.98, bz);
    }
  }

  // Mast + nav lights
  addMesh(rig, trackGeom(ctx, new THREE.CylinderGeometry(0.10, 0.16, 3.8, 8)), whiteMat, 0, 11.4, 3.8);
  const navGreen = stdMat(ctx, '#22c55e', { emissive: '#22c55e', emissiveIntensity: 0.9, roughness: 0.2 });
  const navRed = stdMat(ctx, '#ef4444', { emissive: '#ef4444', emissiveIntensity: 0.9, roughness: 0.2 });
  ctx.navGreenMats.push(navGreen);
  ctx.navRedMats.push(navRed);
  addMesh(rig, boxGeom(ctx, 0.26, 0.26, 0.26), navGreen, -3.95, 9.15, 4.4);
  addMesh(rig, boxGeom(ctx, 0.26, 0.26, 0.26), navRed, 3.95, 9.15, 4.4);
  addLamp(ctx, rig, 0.30, 0.30, 0.30, 0, 13.35, 3.8, '#fff7d4', 'head', 0.65, 2.2);
}

function buildCargoShip(ctx: ModelContext): void {
  const hullSteel = stdMat(ctx, '#25313c', { roughness: 0.56, metalness: 0.38 });
  const bootRed = stdMat(ctx, '#9f2a22', { roughness: 0.58, metalness: 0.18 });
  const deckGrey = stdMat(ctx, '#47535e', { roughness: 0.72, metalness: 0.26 });
  const whiteMat = stdMat(ctx, '#f0f2f4', { roughness: 0.42, metalness: 0.12 });
  const boatOrange = stdMat(ctx, '#e85d22', { roughness: 0.38, metalness: 0.10 });
  const darkCap = stdMat(ctx, '#1b2026', { roughness: 0.66, metalness: 0.32 });
  const glass = glassMat(ctx, '#0d1a24');
  const bandAccent = accentMat(ctx, { roughness: 0.36, metalness: 0.22 });
  const glowStrip = accentGlowMat(ctx, 0.16, 0.85);

  const rig = new THREE.Group();
  ctx.bobGroup = rig;
  ctx.bobAmp = 0.006;
  ctx.group.add(rig);

  // Dark steel ocean cargo hull (32m x 7.6m)
  const hs = new THREE.Shape();
  hs.moveTo(-3.2, 16.0);
  hs.lineTo(3.2, 16.0);
  hs.lineTo(3.8, 12.8);
  hs.lineTo(3.8, -9.8);
  hs.quadraticCurveTo(3.5, -14.0, 0, -16.2); // flared bow (+Z)
  hs.quadraticCurveTo(-3.5, -14.0, -3.8, -9.8);
  hs.lineTo(-3.8, 12.8);
  hs.closePath();

  addMesh(rig, extrudePlanHull(ctx, hs, 3.10, 0.05, 0.03, 12), hullSteel, 0, 0, 0, ctx.forStage, true);
  addMesh(rig, extrudePlanHull(ctx, hs, 0.96, 0.06, 0.0, 12), bootRed, 0, 0.02, 0);
  addMesh(rig, extrudePlanHull(ctx, hs, 0.16, 0.07, 0.0, 12), whiteMat, 0, 1.02, 0);
  addMesh(rig, extrudePlanHull(ctx, hs, 0.14, 0.08, 0.0, 12), glowStrip, 0, 2.94, 0);
  // Cargo deck top surface
  addMesh(rig, boxGeom(ctx, 7.1, 0.16, 22.8), deckGrey, 0, 3.14, 1.2);
  // Raised forecastle breakwater at bow
  addMesh(rig, boxGeom(ctx, 5.2, 1.1, 2.8), hullSteel, 0, 3.55, 11.4);

  // Colorful corrugated TEU shipping container stacks via InstancedMesh (1 draw call!)
  const cTex = makeContainerTex(ctx);
  const cGeom = boxGeom(ctx, 1.56, 1.12, 3.45);
  const cMat = stdMat(ctx, '#ffffff', { map: cTex, roughness: 0.56, metalness: 0.25 });
  const palette = ['#d65027', '#1f6fb2', '#268c5b', '#e2a322', '#c8343d', '#dde4ea', '#0e7490'];
  const stacks: Array<{ x: number; y: number; z: number; col: string }> = [];
  const zRows = [-6.6, -2.9, 0.8, 4.5, 8.0];
  const xCols = [-2.45, -0.82, 0.82, 2.45];
  let idx = 0;
  for (let zi = 0; zi < zRows.length; zi++) {
    for (let xi = 0; xi < xCols.length; xi++) {
      const h = (zi === 0 && (xi === 0 || xi === 3)) ? 1 : (zi === 4 ? 2 : 2 + ((zi + xi) % 2));
      for (let yi = 0; yi < h; yi++) {
        stacks.push({
          x: xCols[xi],
          y: 3.22 + 0.56 + yi * 1.15,
          z: zRows[zi],
          col: palette[(idx * 7 + zi * 3) % palette.length],
        });
        idx++;
      }
    }
  }
  const inst = new THREE.InstancedMesh(cGeom, cMat, stacks.length);
  inst.castShadow = ctx.forStage;
  inst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const cColor = new THREE.Color();
  for (let i = 0; i < stacks.length; i++) {
    dummy.position.set(stacks[i].x, stacks[i].y, stacks[i].z);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    cColor.set(stacks[i].col);
    inst.setColorAt(i, cColor);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  rig.add(inst);

  // Crisp white 5-tier aft superstructure (-Z)
  const aft = new THREE.Group();
  aft.position.set(0, 3.12, -11.4);
  for (let i = 0; i < 4; i++) {
    addMesh(aft, roundedBox(ctx, 6.2 - i * 0.2, 1.18, 4.4 - i * 0.25, 1, 0.08), whiteMat, 0, 0.6 + i * 1.16, 0, ctx.forStage, true);
  }
  // Full-width bridge house + dark recessed glass
  addMesh(aft, roundedBox(ctx, 7.6, 1.15, 2.55, 1, 0.08), whiteMat, 0, 5.45, 0.35);
  addMesh(aft, boxGeom(ctx, 7.7, 0.54, 1.8), glass, 0, 5.56, 0.65);
  addMesh(aft, boxGeom(ctx, 6.4, 0.20, 4.3), bandAccent, 0, 4.72, 0);
  // Orange enclosed lifeboats on davits
  const lbG = roundedBox(ctx, 0.72, 0.64, 2.35, 1, 0.20);
  for (const sx of [-1, 1]) {
    addMesh(aft, lbG, boatOrange, sx * 3.55, 1.85, -0.35);
  }
  // Funnel w/ dynamic accent band & black exhaust cap
  addMesh(aft, roundedBox(ctx, 1.85, 2.75, 2.25, 2, 0.22), whiteMat, 0, 6.4, -1.65);
  addMesh(aft, boxGeom(ctx, 1.90, 0.90, 2.30), bandAccent, 0, 6.85, -1.65);
  addMesh(aft, boxGeom(ctx, 1.88, 0.45, 2.28), darkCap, 0, 7.62, -1.65);
  // Radar mast + rotating scanner
  addMesh(aft, trackGeom(ctx, new THREE.CylinderGeometry(0.10, 0.16, 3.2, 8)), whiteMat, 0, 7.4, 0.4);
  const rPivot = new THREE.Group();
  rPivot.position.set(0, 8.65, 0.4);
  addMesh(rPivot, boxGeom(ctx, 1.75, 0.12, 0.22), whiteMat);
  aft.add(rPivot);
  ctx.rotors.push({ obj: rPivot, axis: 'y', radPerSec: 2.1 });
  rig.add(aft);

  // Bow mast + nav lights
  addMesh(rig, trackGeom(ctx, new THREE.CylinderGeometry(0.08, 0.13, 3.4, 8)), whiteMat, 0, 5.4, 12.2);
  const navGreen = stdMat(ctx, '#22c55e', { emissive: '#22c55e', emissiveIntensity: 0.9, roughness: 0.2 });
  const navRed = stdMat(ctx, '#ef4444', { emissive: '#ef4444', emissiveIntensity: 0.9, roughness: 0.2 });
  ctx.navGreenMats.push(navGreen);
  ctx.navRedMats.push(navRed);
  addMesh(rig, boxGeom(ctx, 0.28, 0.28, 0.28), navGreen, -3.72, 8.65, -10.8);
  addMesh(rig, boxGeom(ctx, 0.28, 0.28, 0.28), navRed, 3.72, 8.65, -10.8);
}

// ---------------------------------------------------------------------------
// 5. PLANE — Commercial Narrowbody Jet (A320neo / B737 style)
// ---------------------------------------------------------------------------

function buildPlane(ctx: ModelContext): void {
  const whiteMat = stdMat(ctx, '#f6f8fa', { roughness: 0.24, metalness: 0.22 });
  const wingMat = stdMat(ctx, '#dde3ea', { roughness: 0.30, metalness: 0.36 });
  const chromeMat = stdMat(ctx, '#d4dbe4', { roughness: 0.16, metalness: 0.88 });
  const darkMetal = stdMat(ctx, '#222831', { roughness: 0.50, metalness: 0.55 });
  const tireMat = stdMat(ctx, '#181a1d', { roughness: 0.88, metalness: 0.05 });
  const glass = glassMat(ctx, '#0d1a26');
  const liveryAccent = accentMat(ctx, { roughness: 0.26, metalness: 0.24 });
  const glowStrip = accentGlowMat(ctx, 0.18, 0.95);

  const fuseY = ctx.forStage ? 2.55 : 2.10;
  const jet = new THREE.Group();
  jet.position.set(0, fuseY, 0);
  ctx.group.add(jet);

  // Smooth LatheGeometry tapered fuselage along +Z
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -10.8),
    new THREE.Vector2(0.28, -10.4),
    new THREE.Vector2(0.56, -9.2),
    new THREE.Vector2(0.96, -7.2),
    new THREE.Vector2(1.16, -4.6),
    new THREE.Vector2(1.18, 5.2),
    new THREE.Vector2(1.06, 7.2),
    new THREE.Vector2(0.76, 8.6),
    new THREE.Vector2(0.38, 9.45),
    new THREE.Vector2(0.0, 9.8),
  ];
  const fuseG = trackGeom(ctx, new THREE.LatheGeometry(pts, ctx.forStage ? 24 : 16));
  fuseG.rotateX(Math.PI / 2); // +Y -> +Z forward
  addMesh(jet, fuseG, whiteMat, 0, 0, 0, ctx.forStage, true);

  // Belly wing-root fairing
  addMesh(jet, roundedBox(ctx, 2.38, 0.86, 6.2, 2, 0.34), wingMat, 0, -0.82, 0.2);

  // Accent cheatline stripe + subtle belly status strip
  addMesh(jet, boxGeom(ctx, 2.38, 0.20, 9.6), liveryAccent, 0, -0.14, 0.3);
  addMesh(jet, boxGeom(ctx, 1.65, 0.08, 4.8), glowStrip, 0, -1.24, 0.2);

  // Dark panoramic 6-pane cockpit windshield
  const ckG = trackGeom(ctx, new THREE.BoxGeometry(1.48, 0.36, 0.92));
  const ck = addMesh(jet, ckG, glass, 0, 0.56, 7.55);
  ck.rotation.x = 0.42;

  // Passenger window rows along left/right fuselage
  const pWinTex = makeWindowBandTex(ctx, 18, '#f6f8fa', '#1a2f45', '#0b1520', true);
  const pWinMat = stdMat(ctx, '#ffffff', {
    map: pWinTex,
    roughness: 0.16,
    metalness: 0.55,
    emissive: '#ffcf87',
    emissiveMap: pWinTex,
    emissiveIntensity: 0.14,
  });
  ctx.cabinGlow.push({ mat: pWinMat, dayIntensity: 0.12, nightIntensity: 0.9 });
  addMesh(jet, boxGeom(ctx, 2.35, 0.24, 9.4), pWinMat, 0, 0.20, 0.3);

  // Swept AFT main wings (-Z tip), root leading edge forward (+Z), trailing edge aft (-Z)
  const addSweptWing = (side: 1 | -1): void => {
    const ws = new THREE.Shape();
    ws.moveTo(0, -2.35);          // root LE (+2.35 Z)
    ws.lineTo(side * 9.6, 3.35);  // tip LE (-3.35 Z)
    ws.lineTo(side * 9.6, 4.55);  // tip TE (-4.55 Z)
    ws.lineTo(0, 1.75);           // root TE (-1.75 Z)
    ws.closePath();
    const wg = extrudePlanHull(ctx, ws, 0.18, 0.05, 0.04, 4);

    const wing = new THREE.Group();
    wing.position.set(side * 0.85, -0.56, 0.75);
    wing.rotation.z = side * 0.075; // upward dihedral
    addMesh(wing, wg, wingMat, 0, 0, 0, ctx.forStage, true);

    // Upturned accent sharklet winglet at tip (-Z)
    const wlS = new THREE.Shape();
    wlS.moveTo(0, 0);
    wlS.lineTo(-1.12, 0);
    wlS.lineTo(-1.55, 1.48);
    wlS.lineTo(-0.78, 1.48);
    wlS.closePath();
    const wlg = extrudeSideProfile(ctx, wlS, 0.10, 0.02, 4);
    const wl = addMesh(wing, wlg, liveryAccent, side * 9.56, 0.08, -3.38);
    wl.rotation.z = side * -0.15;

    // Flap track fairings under wing
    const flapG = roundedBox(ctx, 0.16, 0.22, 1.55, 1, 0.06);
    addMesh(wing, flapG, whiteMat, side * 2.4, -0.16, -2.15);
    addMesh(wing, flapG, whiteMat, side * 5.2, -0.14, -3.25);

    // Wingtip nav lights (starboard -X = GREEN, port +X = RED)
    const tipMat = stdMat(ctx, side === -1 ? '#22c55e' : '#ef4444', {
      emissive: side === -1 ? '#22c55e' : '#ef4444',
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    if (side === -1) ctx.navGreenMats.push(tipMat);
    else ctx.navRedMats.push(tipMat);
    addMesh(wing, boxGeom(ctx, 0.24, 0.16, 0.30), tipMat, side * 9.72, 0.08, -3.85);

    jet.add(wing);
  };
  addSweptWing(-1);
  addSweptWing(1);

  // Twin under-wing turbofan engines (intake chrome rings + spinning fan blades!)
  const fanTex = makeFanBladeTex(ctx);
  const fanMat = stdMat(ctx, '#ffffff', { map: fanTex, roughness: 0.32, metalness: 0.58 });
  const nacPts: THREE.Vector2[] = [
    new THREE.Vector2(0.42, -1.55),
    new THREE.Vector2(0.76, -0.95),
    new THREE.Vector2(0.84, -0.15),
    new THREE.Vector2(0.84, 0.95),
    new THREE.Vector2(0.72, 1.38),
    new THREE.Vector2(0.64, 1.40),
  ];
  const nacG = trackGeom(ctx, new THREE.LatheGeometry(nacPts, 18));
  nacG.rotateX(Math.PI / 2);
  const lipG = trackGeom(ctx, new THREE.TorusGeometry(0.71, 0.09, 8, 18));
  const fanDiskG = trackGeom(ctx, new THREE.CircleGeometry(0.66, 18));

  for (const sx of [-3.45, 3.45]) {
    const eng = new THREE.Group();
    eng.position.set(sx, -1.08, 1.55);
    addMesh(eng, boxGeom(ctx, 0.22, 0.72, 2.05), whiteMat, 0, 0.62, -0.35); // pylon
    addMesh(eng, nacG, liveryAccent, 0, 0, 0, ctx.forStage, false);
    addMesh(eng, lipG, chromeMat, 0, 0, 1.34);
    const fan = addMesh(eng, fanDiskG, fanMat, 0, 0, 1.16);
    ctx.rotors.push({ obj: fan, axis: 'z', radPerSec: 18 });
    // Exhaust plug cone
    const plugG = trackGeom(ctx, new THREE.ConeGeometry(0.32, 0.85, 12));
    plugG.rotateX(-Math.PI / 2);
    addMesh(eng, plugG, darkMetal, 0, 0, -1.72);
    jet.add(eng);
  }

  // Swept vertical tail fin with accent livery
  const finS = new THREE.Shape();
  finS.moveTo(-5.8, 0.55);
  finS.lineTo(-9.9, 0.55);
  finS.lineTo(-10.8, 4.95);
  finS.lineTo(-9.1, 4.95);
  finS.closePath();
  addMesh(jet, extrudeSideProfile(ctx, finS, 0.28, 0.06, 6), liveryAccent, 0, 0, 0, ctx.forStage, true);
  // Crisp white dorsal fairing slice on fin
  addMesh(jet, boxGeom(ctx, 0.30, 1.25, 1.45), whiteMat, 0, 1.55, -7.85);

  // Swept horizontal stabilizers (tip swept aft = positive shapeY!)
  for (const side of [-1, 1] as const) {
    const hs = new THREE.Shape();
    hs.moveTo(0, -1.1);
    hs.lineTo(side * 3.85, 0.95);
    hs.lineTo(side * 3.85, 1.80);
    hs.lineTo(0, 0.95);
    hs.closePath();
    addMesh(jet, extrudePlanHull(ctx, hs, 0.14, 0.03, 0.03, 4), wingMat, side * 0.35, 0.22, -8.85);
  }

  // Anti-collision pulsing red beacons (crown & belly) + white tail strobe
  const bRed = stdMat(ctx, '#ff2626', { emissive: '#ff1f1f', emissiveIntensity: 0.9, roughness: 0.18 });
  const sWhite = stdMat(ctx, '#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.9, roughness: 0.18 });
  ctx.beaconRedMats.push(bRed);
  ctx.strobeWhiteMats.push(sWhite);
  const bG = trackGeom(ctx, new THREE.SphereGeometry(0.14, 8, 8));
  addMesh(jet, bG, bRed, 0, 1.24, 0.55);
  addMesh(jet, bG, bRed, 0, -1.28, 0.10);
  addMesh(jet, bG, sWhite, 0, 0.42, -10.75);

  // Extended tricycle landing gear cleanly resting at y=0 in stage turntable mode!
  if (ctx.forStage) {
    const noseStrutG = trackGeom(ctx, new THREE.CylinderGeometry(0.08, 0.08, fuseY - 1.05, 8));
    addMesh(jet, noseStrutG, chromeMat, 0, -1.45, 7.15);
    const nr = 0.34;
    createWheel(ctx, jet, -0.18, -fuseY + nr, 7.15, nr, 0.16, tireMat, chromeMat, darkMetal);
    createWheel(ctx, jet, 0.18, -fuseY + nr, 7.15, nr, 0.16, tireMat, chromeMat, darkMetal);

    const mainStrutG = trackGeom(ctx, new THREE.CylinderGeometry(0.11, 0.11, fuseY - 0.85, 8));
    const mr = 0.48;
    for (const sx of [-2.05, 2.05]) {
      addMesh(jet, mainStrutG, chromeMat, sx, -1.35, -0.35);
      createWheel(ctx, jet, sx - 0.28, -fuseY + mr, -0.35, mr, 0.22, tireMat, chromeMat, darkMetal);
      createWheel(ctx, jet, sx + 0.28, -fuseY + mr, -0.35, mr, 0.22, tireMat, chromeMat, darkMetal);
    }
  }
}

// ---------------------------------------------------------------------------
// 6. ROAD — Sleek Compact Hatchback / Goan Tourist Taxi
// ---------------------------------------------------------------------------

function buildRoadVehicle(ctx: ModelContext, isTaxi: boolean): void {
  const paintMat = isTaxi
    ? stdMat(ctx, '#f5f7f9', { roughness: 0.24, metalness: 0.22 })
    : accentMat(ctx, { roughness: 0.26, metalness: 0.34 });
  const stripeAccent = accentMat(ctx, { roughness: 0.28, metalness: 0.26 });
  const darkTrim = stdMat(ctx, '#1b2026', { roughness: 0.62, metalness: 0.22 });
  const tireMat = stdMat(ctx, '#181b1f', { roughness: 0.88, metalness: 0.05 });
  const rimMat = stdMat(ctx, '#ccd5de', { roughness: 0.25, metalness: 0.82 });
  const hubMat = stdMat(ctx, '#333c47', { roughness: 0.42, metalness: 0.6 });
  const glass = glassMat(ctx, '#0d1a26');

  const W = 1.84;
  const floorY = 0.22;

  // Sculpted hatchback side profile (+Z forward)
  const s = new THREE.Shape();
  s.moveTo(-2.12, floorY);
  s.lineTo(2.04, floorY);
  s.quadraticCurveTo(2.18, floorY + 0.14, 2.14, floorY + 0.48);
  s.quadraticCurveTo(1.98, floorY + 0.66, 1.15, floorY + 0.72); // sloping hood
  s.lineTo(0.45, floorY + 1.24);                                 // raked A-pillar windshield
  s.quadraticCurveTo(0.15, floorY + 1.32, -0.35, floorY + 1.32); // crisp roof
  s.lineTo(-1.32, floorY + 1.28);
  s.lineTo(-1.92, floorY + 0.72);                                // hatch rear
  s.lineTo(-2.14, floorY + 0.48);
  s.closePath();

  addMesh(ctx.group, extrudeSideProfile(ctx, s, W, 0.10, 10), paintMat, 0, 0, 0, ctx.forStage, true);
  // Side lower trim / Goan taxi coastal stripe
  addMesh(ctx.group, boxGeom(ctx, W + 0.025, 0.14, 3.85), isTaxi ? stripeAccent : darkTrim, 0, floorY + 0.28, -0.02);

  // Dark sloped greenhouse cabin glazing wrap
  addMesh(ctx.group, roundedBox(ctx, W - 0.18, 0.46, 2.25, 2, 0.08), glass, 0, floorY + 0.98, -0.36);
  // Crisp roof cap matching body color
  addMesh(ctx.group, roundedBox(ctx, W - 0.34, 0.09, 1.62, 1, 0.04), paintMat, 0, floorY + 1.29, -0.45);
  // Rear hatch spoiler lip
  addMesh(ctx.group, boxGeom(ctx, W - 0.42, 0.08, 0.26), darkTrim, 0, floorY + 1.28, -1.36);

  // Side mirrors + front grille
  for (const sx of [-1, 1]) {
    addMesh(ctx.group, roundedBox(ctx, 0.20, 0.12, 0.14, 1, 0.03), paintMat, sx * (W / 2 + 0.08), floorY + 0.80, 0.56);
  }
  addMesh(ctx.group, boxGeom(ctx, 1.02, 0.22, 0.08), darkTrim, 0, floorY + 0.34, 2.15);

  // Optional glowing amber TAXI rooftop sign
  if (isTaxi) {
    const signTex = makeTaxiSignTex(ctx);
    const signMat = stdMat(ctx, '#ffffff', {
      map: signTex,
      emissive: '#ffb82e',
      emissiveMap: signTex,
      emissiveIntensity: 0.78,
      roughness: 0.25,
    });
    ctx.cabinGlow.push({ mat: signMat, dayIntensity: 0.55, nightIntensity: 1.75 });
    addMesh(ctx.group, roundedBox(ctx, 0.62, 0.20, 0.26, 1, 0.04), signMat, 0, floorY + 1.44, -0.15);
  }

  // Wheels resting flush at y=0
  const r = 0.33;
  for (const z of [1.28, -1.26]) {
    for (const sx of [-1, 1]) {
      createWheel(ctx, ctx.group, sx * (W / 2 - 0.06), r, z, r, 0.23, tireMat, rimMat, hubMat, ctx.forStage);
    }
  }

  // Headlights + red taillights
  for (const sx of [-0.62, 0.62]) {
    addLamp(ctx, ctx.group, 0.30, 0.13, 0.09, sx, floorY + 0.46, 2.13, '#eef8ff', 'head', 0.75, 2.5);
    addLamp(ctx, ctx.group, 0.32, 0.13, 0.09, sx, floorY + 0.58, -2.12, '#ff2630', 'tail', 0.55, 2.1);
  }
}

// ---------------------------------------------------------------------------
// 7. EMERGENCY — Indian Coast Guard / Goa Patrol Helicopter
// ---------------------------------------------------------------------------

function buildCoastGuardHeli(ctx: ModelContext): void {
  const whiteMat = stdMat(ctx, '#f5f7f9', { roughness: 0.28, metalness: 0.18 });
  const rescueOrange = stdMat(ctx, '#f25c19', { roughness: 0.30, metalness: 0.16 });
  const icgNavy = stdMat(ctx, '#143866', { roughness: 0.32, metalness: 0.22 });
  const darkMetal = stdMat(ctx, '#20262e', { roughness: 0.55, metalness: 0.52 });
  const rotorMat = stdMat(ctx, '#1e242b', { roughness: 0.46, metalness: 0.42 });
  const glass = glassMat(ctx, '#0e2030');
  const bandAccent = accentMat(ctx, { roughness: 0.28, metalness: 0.26 });
  const glowStrip = accentGlowMat(ctx, 0.20, 1.0);

  // Tubular rescue skids resting cleanly at y = 0
  const skidR = 0.09;
  const skidG = trackGeom(ctx, new THREE.CylinderGeometry(skidR, skidR, 4.9, 10));
  skidG.rotateX(Math.PI / 2);
  const strutG = trackGeom(ctx, new THREE.CylinderGeometry(0.06, 0.06, 0.88, 8));
  for (const sx of [-1.08, 1.08]) {
    addMesh(ctx.group, skidG, darkMetal, sx, skidR, 0.35, ctx.forStage, false);
    // Upturned front skid tip
    const tip = addMesh(ctx.group, trackGeom(ctx, new THREE.CylinderGeometry(skidR, skidR, 0.72, 8)), darkMetal, sx, skidR + 0.16, 2.95);
    tip.rotation.x = 1.08;
    for (const sz of [-0.95, 1.35]) {
      const st = addMesh(ctx.group, strutG, darkMetal, sx * 0.86, 0.50, sz);
      st.rotation.z = sx * -0.28;
    }
    if (ctx.forStage) {
      // Emergency pop-out flotation cylinders
      const flG = trackGeom(ctx, new THREE.CylinderGeometry(0.16, 0.16, 1.9, 10));
      flG.rotateX(Math.PI / 2);
      addMesh(ctx.group, flG, rescueOrange, sx * 1.12, skidR + 0.18, 0.35);
    }
  }

  // Main streamlined fuselage + cockpit bubble profile
  const fs = new THREE.Shape();
  fs.moveTo(-2.15, 0.90);
  fs.lineTo(1.75, 0.90);
  fs.quadraticCurveTo(3.15, 0.95, 3.55, 1.38);  // rounded radar nose (+Z)
  fs.quadraticCurveTo(3.38, 1.98, 2.15, 2.45);  // bubble canopy rake
  fs.quadraticCurveTo(1.15, 2.86, 0.15, 2.86);
  fs.lineTo(-1.85, 2.82);
  fs.quadraticCurveTo(-2.45, 2.65, -2.55, 2.15);
  fs.closePath();

  addMesh(ctx.group, extrudeSideProfile(ctx, fs, 1.98, 0.16, 12), whiteMat, 0, 0, 0, ctx.forStage, true);
  // Iconic Indian Coast Guard diagonal orange & navy stripes + dynamic accent band
  const oStripe = addMesh(ctx.group, boxGeom(ctx, 2.08, 0.38, 2.35), rescueOrange, 0, 1.56, 0.55);
  oStripe.rotation.x = 0.24;
  const bStripe = addMesh(ctx.group, boxGeom(ctx, 2.08, 0.18, 2.30), icgNavy, 0, 1.30, 0.62);
  bStripe.rotation.x = 0.24;
  addMesh(ctx.group, boxGeom(ctx, 2.08, 0.14, 2.2), bandAccent, 0, 1.02, -0.45);
  addMesh(ctx.group, boxGeom(ctx, 1.3, 0.08, 2.6), glowStrip, 0, 0.86, -0.2);

  // Bubble cockpit glazing + nose weather radar radome
  addMesh(ctx.group, roundedBox(ctx, 1.72, 1.08, 1.55, 2, 0.28), glass, 0, 1.88, 2.28);
  addMesh(ctx.group, trackGeom(ctx, new THREE.SphereGeometry(0.42, 12, 10)), darkMetal, 0, 1.24, 3.36);

  // Twin turbine engine cowlings + dark exhausts on top spine
  addMesh(ctx.group, roundedBox(ctx, 1.48, 0.68, 2.55, 2, 0.18), whiteMat, 0, 2.98, -0.35, ctx.forStage, false);
  const exG = trackGeom(ctx, new THREE.CylinderGeometry(0.18, 0.22, 0.65, 10));
  exG.rotateX(Math.PI / 2);
  for (const sx of [-0.46, 0.46]) {
    addMesh(ctx.group, exG, darkMetal, sx, 2.95, -1.78);
  }

  // Starboard (-X) orange rescue hoist winch boom
  addMesh(ctx.group, boxGeom(ctx, 0.72, 0.14, 0.18), rescueOrange, -1.32, 2.48, 0.45);
  addMesh(ctx.group, trackGeom(ctx, new THREE.CylinderGeometry(0.14, 0.14, 0.34, 8)), rescueOrange, -1.62, 2.42, 0.45);

  // Tapered tail boom (-Z) + swept vertical tail fin + horizontal stabilizers
  const boomG = trackGeom(ctx, new THREE.CylinderGeometry(0.24, 0.56, 4.95, 10));
  boomG.rotateX(-Math.PI / 2);
  addMesh(ctx.group, boomG, whiteMat, 0, 2.08, -4.55, ctx.forStage, true);
  // Orange stripe wrapping tail boom
  const bRingG = trackGeom(ctx, new THREE.CylinderGeometry(0.37, 0.41, 0.62, 10));
  bRingG.rotateX(-Math.PI / 2);
  addMesh(ctx.group, bRingG, rescueOrange, 0, 2.08, -4.75);

  const finS = new THREE.Shape();
  finS.moveTo(-6.2, 1.85);
  finS.lineTo(-7.25, 1.85);
  finS.lineTo(-7.65, 3.65);
  finS.lineTo(-6.85, 3.65);
  finS.closePath();
  addMesh(ctx.group, extrudeSideProfile(ctx, finS, 0.22, 0.04, 4), bandAccent, 0, 0, 0, ctx.forStage, false);
  addMesh(ctx.group, boxGeom(ctx, 2.35, 0.10, 0.52), rescueOrange, 0, 2.06, -5.85);

  // 4-blade Main Rotor spinning cleanly + subtle translucent blur disc!
  const mrPivot = new THREE.Group();
  mrPivot.position.set(0, 3.62, 0.0);
  addMesh(ctx.group, trackGeom(ctx, new THREE.CylinderGeometry(0.16, 0.22, 0.48, 10)), darkMetal, 0, 3.40, 0.0);
  addMesh(mrPivot, trackGeom(ctx, new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12)), darkMetal, 0, 0, 0);
  const bladeG = boxGeom(ctx, 0.34, 0.04, 5.15);
  const tipG = boxGeom(ctx, 0.35, 0.045, 0.48);
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Group();
    b.rotation.y = (i / 4) * Math.PI * 2;
    b.rotation.x = -0.025; // slight rotor coning
    addMesh(b, bladeG, rotorMat, 0, 0.05, 2.68);
    addMesh(b, tipG, rescueOrange, 0, 0.05, 5.05);
    mrPivot.add(b);
  }
  ctx.group.add(mrPivot);
  ctx.rotors.push({ obj: mrPivot, axis: 'y', radPerSec: 11.5 });

  // Translucent rotor blur disc
  const blurTex = makeRotorBlurTex(ctx);
  const blurMat = trackMat(ctx, new THREE.MeshBasicMaterial({
    map: blurTex,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const blurDiscG = trackGeom(ctx, new THREE.PlaneGeometry(10.8, 10.8));
  blurDiscG.rotateX(-Math.PI / 2);
  addMesh(ctx.group, blurDiscG, blurMat, 0, 3.68, 0);
  ctx.rotorBlurMats.push(blurMat);

  // Spinning 4-blade tail rotor
  const trPivot = new THREE.Group();
  trPivot.position.set(0.28, 3.05, -7.20);
  const tbG = boxGeom(ctx, 0.04, 1.55, 0.14);
  addMesh(trPivot, tbG, rotorMat, 0, 0, 0);
  const tb2 = addMesh(trPivot, tbG, rotorMat, 0, 0, 0);
  tb2.rotation.x = Math.PI / 2;
  ctx.group.add(trPivot);
  ctx.rotors.push({ obj: trPivot, axis: 'x', radPerSec: 28 });

  // Alternating flashing BLUE & YELLOW emergency beacon strobes + searchlight!
  const emBlue = stdMat(ctx, '#2b6cff', { emissive: '#2266ff', emissiveIntensity: 1.0, roughness: 0.15 });
  const emYellow = stdMat(ctx, '#ffd229', { emissive: '#ffc400', emissiveIntensity: 1.0, roughness: 0.15 });
  const bRed = stdMat(ctx, '#ff2630', { emissive: '#ff1f29', emissiveIntensity: 0.9, roughness: 0.15 });
  ctx.emergBlueMats.push(emBlue);
  ctx.emergYellowMats.push(emYellow);
  ctx.beaconRedMats.push(bRed);

  const strobeG = trackGeom(ctx, new THREE.SphereGeometry(0.16, 10, 10));
  addMesh(ctx.group, strobeG, emBlue, -0.42, 3.38, 0.95);
  addMesh(ctx.group, strobeG, emYellow, 0.42, 3.38, 0.95);
  addMesh(ctx.group, strobeG, emBlue, -0.58, 0.92, -0.25);
  addMesh(ctx.group, strobeG, emYellow, 0.58, 0.92, -0.25);
  addMesh(ctx.group, strobeG, bRed, 0, 3.75, -7.25);

  // Nose searchlight
  addLamp(ctx, ctx.group, 0.28, 0.24, 0.16, 0, 1.04, 3.12, '#eef9ff', 'head', 0.85, 2.8);
}

// ---------------------------------------------------------------------------
// Public Factory & Handle Lifecycle
// ---------------------------------------------------------------------------

function resolveDefaultAccent(mode: TransitMode, v: string): string {
  switch (mode) {
    case 'train':
      if (v.includes('vande')) return '#1668d4';
      if (v.includes('konkan')) return '#f0741c';
      return '#f2be22';
    case 'bus':
      if (v.includes('ev') || v.includes('smart')) return '#22c6ad';
      return '#d9a424';
    case 'ferry':
      return '#0e90b3';
    case 'ship':
      if (v.includes('cargo') || v.includes('container') || v.includes('bulk')) return '#e86a2c';
      return '#e0a92b';
    case 'plane':
      return '#4ea8de';
    case 'road':
      if (v.includes('taxi')) return '#2b7de9';
      return '#7c8cff';
    case 'emergency':
      return '#f25c19';
  }
}

export function buildTransitModel(
  mode: TransitMode,
  variant: string,
  accentHex?: string,
  forStage = false,
): TransitModelHandle {
  const v = (variant || '').toLowerCase();
  const ctx = createContext(resolveDefaultAccent(mode, v), accentHex, forStage);

  switch (mode) {
    case 'train':
      if (v.includes('vande') || v.includes('vb')) {
        buildVandeBharat(ctx);
      } else if (v.includes('swr') || v.includes('passenger') || v.includes('diesel') || v.includes('kulem')) {
        buildSwrPassenger(ctx);
      } else {
        buildKonkanExpress(ctx);
      }
      break;
    case 'bus':
      if (v.includes('ev') || v.includes('electric') || v.includes('smart')) {
        buildKtcEv(ctx);
      } else {
        buildKtcClassic(ctx);
      }
      break;
    case 'ferry':
      buildGoaFerry(ctx);
      break;
    case 'ship':
      if (v.includes('cargo') || v.includes('container') || v.includes('bulk')) {
        buildCargoShip(ctx);
      } else {
        buildCasinoShip(ctx);
      }
      break;
    case 'plane':
      buildPlane(ctx);
      break;
    case 'road':
      buildRoadVehicle(ctx, v.includes('taxi') || v.includes('cab'));
      break;
    case 'emergency':
      buildCoastGuardHeli(ctx);
      break;
  }

  let lastElapsed = -1;
  let disposed = false;

  const setAccentColor = (hex: string): void => {
    if (disposed || !hex) return;
    ctx.accentTarget.set(hex);
    // Apply an immediate partial blend so single-frame redraws reflect the change cleanly,
    // while update() smoothly finishes the transition over ~0.18s.
    ctx.accentCurrent.lerp(ctx.accentTarget, 0.42);
    ctx.accentLerping = true;
    for (let i = 0; i < ctx.accentMats.length; i++) {
      ctx.accentMats[i].color.copy(ctx.accentCurrent);
    }
    for (let i = 0; i < ctx.accentGlowMats.length; i++) {
      ctx.accentGlowMats[i].mat.emissive.copy(ctx.accentCurrent);
    }
  };

  const update = (elapsed: number, speedKmh: number, nightFactor: number): void => {
    if (disposed) return;
    const dt = lastElapsed < 0 ? 0.016 : Math.min(0.12, Math.max(0, elapsed - lastElapsed));
    lastElapsed = elapsed;

    const nf = clamp01(nightFactor);
    const speedMps = Math.max(0, speedKmh) / 3.6;

    // 1. Smooth accent recolor lerp
    if (ctx.accentLerping) {
      const alpha = 1 - Math.exp(-dt * 12);
      ctx.accentCurrent.lerp(ctx.accentTarget, alpha);
      const distSq =
        (ctx.accentCurrent.r - ctx.accentTarget.r) ** 2 +
        (ctx.accentCurrent.g - ctx.accentTarget.g) ** 2 +
        (ctx.accentCurrent.b - ctx.accentTarget.b) ** 2;
      if (distSq < 0.00004) {
        ctx.accentCurrent.copy(ctx.accentTarget);
        ctx.accentLerping = false;
      }
      for (let i = 0; i < ctx.accentMats.length; i++) {
        ctx.accentMats[i].color.copy(ctx.accentCurrent);
      }
      for (let i = 0; i < ctx.accentGlowMats.length; i++) {
        ctx.accentGlowMats[i].mat.emissive.copy(ctx.accentCurrent);
      }
    }

    // 2. Ground wheels proportional to real ground speed
    for (let i = 0; i < ctx.wheels.length; i++) {
      const w = ctx.wheels[i];
      if (w.radius && speedMps > 0.01) {
        w.obj.rotation[w.axis] += (speedMps / w.radius) * dt;
      }
    }

    // 3. Continuous rotors, jet turbofans & radar scanners
    for (let i = 0; i < ctx.rotors.length; i++) {
      const r = ctx.rotors[i];
      if (r.radPerSec) {
        r.obj.rotation[r.axis] += r.radPerSec * dt;
      }
    }
    if (ctx.rotorBlurMats.length > 0) {
      const op = 0.14 + 0.16 * Math.min(1, speedKmh / 140);
      for (let i = 0; i < ctx.rotorBlurMats.length; i++) {
        ctx.rotorBlurMats[i].opacity = op;
      }
    }

    // 4. Water vessel gentle wave roll (non-clipping above y=0)
    if (ctx.bobGroup && ctx.bobAmp > 0) {
      const t = elapsed * 1.15 + ctx.bobPhase;
      ctx.bobGroup.rotation.z = Math.sin(t) * ctx.bobAmp;
      ctx.bobGroup.rotation.x = Math.cos(t * 0.72) * ctx.bobAmp * 0.5;
    }

    // 5. Night/day lighting emission scaling
    for (let i = 0; i < ctx.headlights.length; i++) {
      const l = ctx.headlights[i];
      l.mat.emissiveIntensity = l.dayIntensity + (l.nightIntensity - l.dayIntensity) * nf;
    }
    for (let i = 0; i < ctx.taillights.length; i++) {
      const l = ctx.taillights[i];
      l.mat.emissiveIntensity = l.dayIntensity + (l.nightIntensity - l.dayIntensity) * nf;
    }
    for (let i = 0; i < ctx.cabinGlow.length; i++) {
      const l = ctx.cabinGlow[i];
      l.mat.emissiveIntensity = l.dayIntensity + (l.nightIntensity - l.dayIntensity) * nf;
    }
    for (let i = 0; i < ctx.accentGlowMats.length; i++) {
      const l = ctx.accentGlowMats[i];
      l.mat.emissiveIntensity = l.dayIntensity + (l.nightIntensity - l.dayIntensity) * nf;
    }
    for (let i = 0; i < ctx.festoonGlow.length; i++) {
      const l = ctx.festoonGlow[i];
      const shimmer = 0.90 + 0.10 * Math.sin(elapsed * 2.6 + i);
      l.mat.emissiveIntensity = (l.dayIntensity + (l.nightIntensity - l.dayIntensity) * nf) * shimmer;
    }

    // 6. Aviation / marine nav lights & strobes
    const navLevel = 0.70 + 1.35 * nf;
    for (let i = 0; i < ctx.navRedMats.length; i++) ctx.navRedMats[i].emissiveIntensity = navLevel;
    for (let i = 0; i < ctx.navGreenMats.length; i++) ctx.navGreenMats[i].emissiveIntensity = navLevel;

    const strobeOn = (elapsed % 1.25) < 0.11 || ((elapsed % 1.25) > 0.22 && (elapsed % 1.25) < 0.30);
    const strobeLevel = strobeOn ? 2.4 + 1.4 * nf : 0.18 + 0.25 * nf;
    for (let i = 0; i < ctx.strobeWhiteMats.length; i++) ctx.strobeWhiteMats[i].emissiveIntensity = strobeLevel;

    const beaconPulse = Math.max(0, Math.sin(elapsed * 5.2)) ** 6;
    const beaconLevel = 0.25 + beaconPulse * (2.6 + 1.4 * nf);
    for (let i = 0; i < ctx.beaconRedMats.length; i++) ctx.beaconRedMats[i].emissiveIntensity = beaconLevel;

    // 7. Coast Guard alternating BLUE & YELLOW emergency strobe!
    if (ctx.emergBlueMats.length > 0 || ctx.emergYellowMats.length > 0) {
      const phase = (elapsed * 3.8) % 2;
      const blueOn = phase < 0.55 || (phase > 0.72 && phase < 0.92);
      const yellowOn = (phase >= 1.0 && phase < 1.55) || (phase > 1.72 && phase < 1.92);
      const bVal = blueOn ? 3.0 + 1.6 * nf : 0.22 + 0.18 * nf;
      const yVal = yellowOn ? 3.0 + 1.6 * nf : 0.22 + 0.18 * nf;
      for (let i = 0; i < ctx.emergBlueMats.length; i++) ctx.emergBlueMats[i].emissiveIntensity = bVal;
      for (let i = 0; i < ctx.emergYellowMats.length; i++) ctx.emergYellowMats[i].emissiveIntensity = yVal;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    ctx.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry) ctx.geoms.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => ctx.mats.add(m));
        } else if (obj.material) {
          ctx.mats.add(obj.material);
        }
      }
    });
    ctx.texs.forEach((t) => t.dispose());
    ctx.mats.forEach((m) => m.dispose());
    ctx.geoms.forEach((g) => g.dispose());
    ctx.texs.clear();
    ctx.mats.clear();
    ctx.geoms.clear();
  };

  return { group: ctx.group, setAccentColor, update, dispose };
}
