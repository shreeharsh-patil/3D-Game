import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import type { GoaPlace, TimeOfDay } from '../types/goa';

export interface GoaMonumentsController {
  group: THREE.Group;
  setRiverVesselsVisible: (visible: boolean) => void;
  update: (
    elapsed: number,
    tod: TimeOfDay,
    camX?: number,
    camZ?: number,
    camZoom?: number,
  ) => void;
  dispose: () => void;
}

interface MonumentZone {
  obj: THREE.Object3D;
  x: number;
  z: number;
  showR: number;
  hideR: number;
  minZoom: number;
  hideZoom: number;
  active: boolean;
}

interface HeritageEntry {
  name: string;
  osmName?: string;
  kind?: string;
  lat: number;
  lon: number;
}

interface ArchHoleSpec {
  cx: number;
  bottomY: number;
  w: number;
  h: number;
  pointed?: boolean;
}

interface CruisingVessel {
  group: THREE.Group;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  speed: number;
  phase: number;
  wakeMeshes: THREE.Mesh[];
}

interface MooredVessel {
  group: THREE.Group;
  baseY: number;
  phase: number;
}

interface MonumentMaterials {
  laterite: THREE.MeshStandardMaterial;
  lateriteDark: THREE.MeshStandardMaterial;
  whitewash: THREE.MeshStandardMaterial;
  whitewashWarm: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  goanBlue: THREE.MeshStandardMaterial;
  basalt: THREE.MeshStandardMaterial;
  basaltDark: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  teak: THREE.MeshStandardMaterial;
  recessDark: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  mossyRock: THREE.MeshStandardMaterial;
  stainedGlass: THREE.MeshStandardMaterial;
  lanternGlass: THREE.MeshPhysicalMaterial;
  lampGlow: THREE.MeshStandardMaterial;
  boatCabinGlow: THREE.MeshStandardMaterial;
  navyHull: THREE.MeshStandardMaterial;
  crimsonHull: THREE.MeshStandardMaterial;
  tealStripe: THREE.MeshStandardMaterial;
  festoonGlow: THREE.MeshStandardMaterial;
  navRed: THREE.MeshStandardMaterial;
  navGreen: THREE.MeshStandardMaterial;
  navWhite: THREE.MeshStandardMaterial;
  palmBark: THREE.MeshStandardMaterial;
  palmFrond: THREE.MeshStandardMaterial;
  deckWhite: THREE.MeshStandardMaterial;
  stonePaver: THREE.MeshStandardMaterial;
  redDaymark: THREE.MeshStandardMaterial;
  beamMat: THREE.MeshBasicMaterial;
  beamMatSecondary: THREE.MeshBasicMaterial;
  waterCurtainA: THREE.MeshBasicMaterial;
  waterCurtainB: THREE.MeshBasicMaterial;
  mistMat: THREE.MeshBasicMaterial;
  wakeMat: THREE.MeshBasicMaterial;
  sculptWhite: THREE.MeshStandardMaterial;
}

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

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

/**
 * Triplanar box-projected UVs in real world meters so laterite blocks,
 * Mangalore roof tiles, and limewash plaster never stretch on arbitrary walls.
 */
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

function boxMesh(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  tileM = 0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (tileM > 0) applyBoxUVs(geo, tileM);
  return new THREE.Mesh(geo, mat);
}

function makeArchWallShape(w: number, h: number, arches: ArchHoleSpec[]): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-w * 0.5, 0);
  s.lineTo(w * 0.5, 0);
  s.lineTo(w * 0.5, h);
  s.lineTo(-w * 0.5, h);
  s.closePath();

  for (const a of arches) {
    const hole = new THREE.Path();
    const r = a.w * 0.5;
    const springY = a.bottomY + Math.max(0.2, a.h - r);
    hole.moveTo(a.cx - r, a.bottomY);
    hole.lineTo(a.cx - r, springY);
    if (a.pointed) {
      hole.quadraticCurveTo(a.cx - r * 0.65, a.bottomY + a.h * 0.96, a.cx, a.bottomY + a.h);
      hole.quadraticCurveTo(a.cx + r * 0.65, a.bottomY + a.h * 0.96, a.cx + r, springY);
    } else {
      hole.absarc(a.cx, springY, r, Math.PI, 0, true);
    }
    hole.lineTo(a.cx + r, a.bottomY);
    hole.closePath();
    s.holes.push(hole);
  }
  return s;
}

function extrudeCentered(
  shape: THREE.Shape,
  depth: number,
  bevel = 0.08,
  tileM = 0,
): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.7,
    bevelSegments: bevel > 0 ? 2 : 1,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth * 0.5);
  if (tileM > 0) applyBoxUVs(geo, tileM);
  geo.computeVertexNormals();
  return geo;
}

function makeVolutePedimentGeo(w: number, h: number, depth: number, tileM = 0): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hw = w * 0.5;
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  // Right S-scroll volute curving inward & upward to crown shoulder
  s.bezierCurveTo(hw * 0.95, h * 0.25, hw * 0.68, h * 0.16, hw * 0.54, h * 0.48);
  s.bezierCurveTo(hw * 0.44, h * 0.72, hw * 0.28, h * 0.68, hw * 0.2, h * 0.86);
  s.quadraticCurveTo(0, h * 1.12, -hw * 0.2, h * 0.86);
  s.bezierCurveTo(-hw * 0.28, h * 0.68, -hw * 0.44, h * 0.72, -hw * 0.54, h * 0.48);
  s.bezierCurveTo(-hw * 0.68, h * 0.16, -hw * 0.95, h * 0.25, -hw, 0);
  s.closePath();
  return extrudeCentered(s, depth, 0.12, tileM);
}

function makeCross(h: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const t = Math.max(0.12, h * 0.11);
  const plinth = boxMesh(t * 2.4, t * 1.6, t * 2.4, mat);
  plinth.position.y = t * 0.8;
  const stem = boxMesh(t, h, t, mat);
  stem.position.y = h * 0.5;
  const arm = boxMesh(h * 0.56, t * 0.9, t * 0.92, mat);
  arm.position.y = h * 0.72;
  const capTop = boxMesh(t * 1.45, t * 0.5, t * 1.3, mat);
  capTop.position.y = h;
  g.add(plinth, stem, arm, capTop);
  return g;
}

function makeUrnFinial(scale: number, mat: THREE.Material): THREE.Mesh {
  const pts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.32 * scale, 0),
    new THREE.Vector2(0.18 * scale, 0.22 * scale),
    new THREE.Vector2(0.36 * scale, 0.56 * scale),
    new THREE.Vector2(0.31 * scale, 0.86 * scale),
    new THREE.Vector2(0.14 * scale, 1.05 * scale),
    new THREE.Vector2(0.22 * scale, 1.24 * scale),
    new THREE.Vector2(0.02 * scale, 1.46 * scale),
  ];
  const geo = new THREE.LatheGeometry(pts, 10);
  return new THREE.Mesh(geo, mat);
}

function makeHangingBell(radius: number, h: number, bellMat: THREE.Material, woodMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const pts = [
    new THREE.Vector2(radius, 0),
    new THREE.Vector2(radius * 0.82, h * 0.18),
    new THREE.Vector2(radius * 0.56, h * 0.5),
    new THREE.Vector2(radius * 0.44, h * 0.84),
    new THREE.Vector2(radius * 0.22, h),
    new THREE.Vector2(0.01, h * 1.02),
  ];
  const bell = new THREE.Mesh(new THREE.LatheGeometry(pts, 14), bellMat);
  bell.position.y = -h;
  const clapper = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.16, 8, 8), bellMat);
  clapper.position.y = -h * 1.02;
  const yoke = boxMesh(radius * 1.6, radius * 0.35, radius * 0.42, woodMat);
  yoke.position.y = radius * 0.12;
  g.add(bell, clapper, yoke);
  return g;
}

function makeRoseWindow(radius: number, frameMat: THREE.Material, glassMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.88, 24), glassMat);
  glass.position.z = 0.04;
  const outer = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.16, 8, 24), frameMat);
  outer.position.z = 0.16;
  const inner = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.42, radius * 0.06, 6, 16), frameMat);
  inner.position.z = 0.16;
  g.add(glass, outer, inner);
  for (let i = 0; i < 8; i++) {
    const spoke = boxMesh(radius * 0.09, radius * 1.78, 0.18, frameMat);
    spoke.rotation.z = (i * Math.PI) / 8;
    spoke.position.z = 0.14;
    g.add(spoke);
  }
  return g;
}

function makeBalustrade(
  length: number,
  height: number,
  spacing: number,
  mat: THREE.Material,
  capMat?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const plinth = boxMesh(length, 0.22, 0.34, mat, 2.5);
  plinth.position.y = 0.11;
  const rail = boxMesh(length + 0.08, 0.16, 0.38, capMat ?? mat, 2.5);
  rail.position.y = height - 0.08;
  g.add(plinth, rail);

  const count = Math.max(2, Math.floor(length / spacing));
  const step = length / count;
  const balPts = [
    new THREE.Vector2(0.08, 0),
    new THREE.Vector2(0.09, 0.1),
    new THREE.Vector2(0.05, 0.24),
    new THREE.Vector2(0.11, 0.44),
    new THREE.Vector2(0.06, 0.68),
    new THREE.Vector2(0.09, 0.85),
    new THREE.Vector2(0.075, 1.0),
  ];
  const balH = Math.max(0.4, height - 0.38);
  const balGeo = new THREE.LatheGeometry(balPts, 7);
  balGeo.scale(1, balH, 1);

  for (let i = 0; i <= count; i++) {
    const x = -length * 0.5 + i * step;
    if (i === 0 || i === count) {
      const pier = boxMesh(0.38, height + 0.12, 0.4, mat, 2.5);
      pier.position.set(x, (height + 0.12) * 0.5, 0);
      g.add(pier);
    } else {
      const bal = new THREE.Mesh(balGeo, mat);
      bal.position.set(x, 0.22, 0);
      g.add(bal);
    }
  }
  return g;
}

function makeMerlonParapet(
  length: number,
  height: number,
  thick: number,
  wallMat: THREE.Material,
  capMat: THREE.Material,
  merlonPitch = 3.2,
): THREE.Group {
  const g = new THREE.Group();
  const base = boxMesh(length, height * 0.52, thick, wallMat, 2.4);
  base.position.y = height * 0.26;
  g.add(base);
  const count = Math.max(2, Math.floor(length / merlonPitch));
  const step = length / count;
  const mw = step * 0.56;
  const mh = height * 0.48;
  for (let i = 0; i < count; i++) {
    const x = -length * 0.5 + (i + 0.5) * step;
    const m = boxMesh(mw, mh, thick, wallMat, 2.2);
    m.position.set(x, height * 0.52 + mh * 0.5, 0);
    const cap = boxMesh(mw + 0.14, 0.18, thick + 0.14, capMat, 2.2);
    cap.position.set(x, height + 0.08, 0);
    g.add(m, cap);
  }
  return g;
}

function makeTaperedTurret(
  rTop: number,
  rBot: number,
  h: number,
  hasConicalRoof: boolean,
  lateriteMat: THREE.Material,
  trimMat: THREE.Material,
  roofMat: THREE.Material,
  recessMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    applyBoxUVs(new THREE.CylinderGeometry(rTop, rBot, h, 14), 2.4),
    lateriteMat,
  );
  body.position.y = h * 0.5;
  g.add(body);

  // Corbeled cornice ring
  const corbel = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop + 0.48, rTop * 0.96, 0.85, 14),
    trimMat,
  );
  corbel.position.y = h - 0.2;
  g.add(corbel);

  // Embrasure dark slits around upper watch turret
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const slit = boxMesh(0.42, 1.05, 0.25, recessMat);
    slit.position.set(Math.sin(a) * (rTop + 0.04), h - 1.5, Math.cos(a) * (rTop + 0.04));
    slit.rotation.y = a;
    g.add(slit);
  }

  if (hasConicalRoof) {
    const sentry = new THREE.Mesh(
      applyBoxUVs(new THREE.CylinderGeometry(rTop * 0.72, rTop * 0.76, 2.1, 10), 2.2),
      trimMat,
    );
    sentry.position.y = h + 1.15;
    const cap = new THREE.Mesh(
      applyBoxUVs(new THREE.ConeGeometry(rTop * 0.98, 2.6, 12), 2.4),
      roofMat,
    );
    cap.position.y = h + 3.45;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), roofMat);
    finial.position.y = h + 4.82;
    g.add(sentry, cap, finial);
  } else {
    const parapet = new THREE.Mesh(
      new THREE.CylinderGeometry(rTop + 0.45, rTop + 0.45, 0.9, 14, 1, true),
      lateriteMat,
    );
    parapet.position.y = h + 0.65;
    g.add(parapet);
  }
  return g;
}

function makeCoastalCannon(ironMat: THREE.Material, woodMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, 2.6, 8), ironMat);
  barrel.rotation.x = Math.PI / 2 - 0.08;
  barrel.position.set(0, 0.72, 0.4);
  const carriage = boxMesh(0.75, 0.56, 1.45, woodMat);
  carriage.position.set(0, 0.35, -0.1);
  g.add(barrel, carriage);
  return g;
}

function makePitchedRoofGeo(width: number, ridgeH: number, length: number, overhang = 0.85): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-(width * 0.5 + overhang), 0);
  s.lineTo(0, ridgeH);
  s.lineTo(width * 0.5 + overhang, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: length + overhang * 2, bevelEnabled: false });
  geo.translate(0, 0, -(length * 0.5 + overhang));
  applyBoxUVs(geo, 2.6);
  geo.computeVertexNormals();
  return geo;
}

function makeHipRoofGeo(w: number, d: number, h: number): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const ridgeHalf = Math.max(0.2, Math.abs(d - w) * 0.42);
  const alongZ = d >= w;
  const p = alongZ
    ? [
        // base
        -hw, 0, -hd,
        hw, 0, -hd,
        hw, 0, hd,
        -hw, 0, hd,
        // ridge
        0, h, -ridgeHalf,
        0, h, ridgeHalf,
      ]
    : [
        -hw, 0, -hd,
        hw, 0, -hd,
        hw, 0, hd,
        -hw, 0, hd,
        -ridgeHalf, h, 0,
        ridgeHalf, h, 0,
      ];
  const idx = alongZ
    ? [
        // south hip
        0, 4, 1,
        // east slope
        1, 4, 5, 1, 5, 2,
        // north hip
        2, 5, 3,
        // west slope
        3, 5, 4, 3, 4, 0,
      ]
    : [
        0, 4, 5, 0, 5, 1,
        1, 5, 2,
        2, 5, 4, 2, 4, 3,
        3, 4, 0,
      ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setIndex(idx);
  const nonIndexed = geo.toNonIndexed();
  geo.dispose();
  nonIndexed.computeVertexNormals();
  applyBoxUVs(nonIndexed, 2.6);
  return nonIndexed;
}

/* -------------------------------------------------------------------------- */
/*  Procedural Canvas Textures (Alpha masks, Stained Glass, Wake, Waterfall)  */
/* -------------------------------------------------------------------------- */

function makeStainedGlassTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 128);
  grad.addColorStop(0, '#ffd46e');
  grad.addColorStop(0.32, '#e27b38');
  grad.addColorStop(0.62, '#2a5f9e');
  grad.addColorStop(1, '#152542');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#11161f';
  ctx.lineWidth = 4;
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    ctx.beginPath();
    ctx.moveTo(128, 128);
    ctx.lineTo(128 + Math.cos(a) * 128, 128 + Math.sin(a) * 128);
    ctx.stroke();
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,214,102,0.75)' : 'rgba(56,189,248,0.65)';
    ctx.beginPath();
    ctx.arc(128 + Math.cos(a + 0.26) * 84, 128 + Math.sin(a + 0.26) * 84, 16, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWaterfallTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);
  // Subtle continuous sheer sheet behind bright streaks
  const base = ctx.createLinearGradient(0, 0, 256, 0);
  base.addColorStop(0, 'rgba(210, 238, 255, 0)');
  base.addColorStop(0.15, 'rgba(215, 240, 255, 0.35)');
  base.addColorStop(0.5, 'rgba(242, 250, 255, 0.55)');
  base.addColorStop(0.85, 'rgba(215, 240, 255, 0.35)');
  base.addColorStop(1, 'rgba(210, 238, 255, 0)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 512);

  for (let i = 0; i < 180; i++) {
    const x = 10 + Math.random() * 236;
    const w = 2 + Math.random() * 11;
    const y = Math.random() * 512;
    const h = 45 + Math.random() * 150;
    const alpha = 0.22 + Math.random() * 0.65;
    const edgeFade = Math.sin((x / 256) * Math.PI);
    ctx.fillStyle = `rgba(245, 252, 255, ${alpha * edgeFade})`;
    ctx.fillRect(x, y, w, h);
    if (y + h > 512) ctx.fillRect(x, 0, w, y + h - 512);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMistTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(240, 249, 255, 0.85)');
  grad.addColorStop(0.42, 'rgba(220, 240, 255, 0.38)');
  grad.addColorStop(1, 'rgba(200, 230, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBeamTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Top (tip at lantern) bright -> bottom (far edge) smooth fade to zero
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(255, 244, 186, 0.85)');
  g.addColorStop(0.28, 'rgba(255, 234, 152, 0.42)');
  g.addColorStop(0.75, 'rgba(255, 224, 130, 0.08)');
  g.addColorStop(1, 'rgba(255, 224, 130, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWakeTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);
  for (let y = 0; y < 256; y++) {
    const t = y / 255; // 0 = right behind stern, 1 = trailing far astern
    const fade = Math.pow(1 - t, 1.35);
    const spread = 14 + t * 44;
    const g = ctx.createLinearGradient(64 - spread, y, 64 + spread, y);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.16, `rgba(230,245,255,${0.55 * fade})`);
    g.addColorStop(0.32, `rgba(215,238,255,${0.2 * fade})`);
    g.addColorStop(0.5, `rgba(245,252,255,${0.32 * fade})`);
    g.addColorStop(0.68, `rgba(215,238,255,${0.2 * fade})`);
    g.addColorStop(0.84, `rgba(230,245,255,${0.55 * fade})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, 128, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePalmFrondTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);

  // Central woody midrib
  ctx.strokeStyle = '#5c7c2c';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(128, 508);
  ctx.lineTo(128, 12);
  ctx.stroke();

  // Individual feathered pinnate coconut leaflets
  for (let i = 0; i < 36; i++) {
    const t = i / 35;
    const y = 490 - t * 468;
    const envelope = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const len = 18 + envelope * 102;
    const shade = Math.floor(82 + t * 28 + (i % 3) * 8);
    ctx.fillStyle = `rgb(${Math.floor(42 + t * 22)}, ${shade}, ${Math.floor(24 + t * 14)})`;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(128, y + 4);
      ctx.quadraticCurveTo(128 + s * len * 0.55, y - 14, 128 + s * len, y + 6 - t * 22);
      ctx.quadraticCurveTo(128 + s * len * 0.5, y - 2, 128, y - 4);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDeckWindowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, '#ffe8b0');
  grad.addColorStop(0.55, '#ffc45e');
  grad.addColorStop(1, '#d98f32');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 64);
  // Subtle interior cabin dark drapes/variation
  for (let x = 0; x < 256; x += 32) {
    ctx.fillStyle = x % 64 === 0 ? 'rgba(65,35,10,0.22)' : 'rgba(255,250,230,0.18)';
    ctx.fillRect(x + 2, 4, 28, 56);
    // Horizontal & vertical window mullions
    ctx.fillStyle = '#edf2f7';
    ctx.fillRect(x, 0, 4, 64);
  }
  ctx.fillStyle = '#edf2f7';
  ctx.fillRect(0, 0, 256, 5);
  ctx.fillRect(0, 59, 256, 5);
  ctx.fillRect(0, 30, 256, 3);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* -------------------------------------------------------------------------- */
/*  PBR Material Factory                                                      */
/* -------------------------------------------------------------------------- */

function loadPbrTextures(
  loader: THREE.TextureLoader,
  prefix: string,
  mat: THREE.MeshStandardMaterial,
  loadedTexs: THREE.Texture[],
  repeatX = 1,
  repeatY = 1,
): void {
  const configure = (tex: THREE.Texture, isColor: boolean) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    loadedTexs.push(tex);
  };
  loader.load(
    `/textures/${prefix}_diff.jpg`,
    (t) => {
      configure(t, true);
      mat.map = t;
      mat.needsUpdate = true;
    },
    undefined,
    () => {
      /* fallback solid tint already applied */
    },
  );
  loader.load(
    `/textures/${prefix}_nor.jpg`,
    (t) => {
      configure(t, false);
      mat.normalMap = t;
      mat.normalScale.set(0.85, 0.85);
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
      configure(t, false);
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
/*  1. Our Lady of the Immaculate Conception Church, Panaji                   */
/* -------------------------------------------------------------------------- */

function buildImmaculateConceptionChurch(m: MonumentMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'immaculate-conception-panaji';

  // Terrace foundation platform anchored into Panaji hillside (facade faces +Z)
  const terraceH = 6.2;
  const skirt = boxMesh(32, terraceH + 5.0, 44, m.lateriteDark, 2.2);
  skirt.position.set(0, terraceH * 0.5 - 2.5, 2.5);
  const terraceWall = boxMesh(30.4, terraceH + 0.1, 41.2, m.whitewash, 2.8);
  terraceWall.position.set(0, terraceH * 0.5, 1.5);
  const terraceFloor = boxMesh(31.2, 0.45, 42.4, m.stonePaver, 2.8);
  terraceFloor.position.set(0, terraceH + 0.2, 1.5);
  g.add(skirt, terraceWall, terraceFloor);

  // Blue retaining wall horizontal trim along front terrace
  const terraceTrim = boxMesh(30.8, 0.42, 0.35, m.goanBlue);
  terraceTrim.position.set(0, terraceH - 0.12, 22.15);
  g.add(terraceTrim);

  // Upper church deck balustrade along front terrace flanking the stairs
  for (const sx of [-1, 1]) {
    const rail = makeBalustrade(11.4, 1.15, 0.72, m.whitewash, m.goanBlue);
    rail.position.set(sx * 9.5, terraceH + 0.42, 22.0);
    g.add(rail);
  }

  // Famous symmetrical double-flight zigzag external stairway (front z = 22 -> 34.5)
  const stairGroup = new THREE.Group();
  stairGroup.position.set(0, 0, 22.1);

  const addFlight = (
    xStart: number,
    zStart: number,
    yStart: number,
    xEnd: number,
    zEnd: number,
    yEnd: number,
    width: number,
  ) => {
    const dx = xEnd - xStart;
    const dz = zEnd - zStart;
    const horizLen = Math.hypot(dx, dz);
    const dy = yEnd - yStart;
    const yaw = Math.atan2(dx, dz);
    const fg = new THREE.Group();
    fg.position.set(xStart, 0, zStart);
    fg.rotation.y = yaw;

    // Solid sloped whitewashed stair stringer base (anchored y = -2 so hillside never floats!)
    const s = new THREE.Shape();
    s.moveTo(0, -2.0);
    s.lineTo(horizLen, -2.0);
    s.lineTo(horizLen, yEnd);
    s.lineTo(0, yStart);
    s.closePath();
    const baseGeo = extrudeCentered(s, width, 0.0, 2.8);
    // Align X along forward flight direction (+Z after rotY(-PI/2))
    baseGeo.rotateY(-Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, m.whitewash);
    baseMesh.position.set(0, 0, 0);
    fg.add(baseMesh);

    // Individual crisp step treads
    const steps = Math.max(6, Math.round(Math.abs(dy) / 0.28));
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const step = boxMesh(width - 0.12, 0.28, (horizLen / steps) * 1.12, m.stonePaver, 2.6);
      step.position.set(0, yStart + t * dy + 0.04, t * horizLen);
      fg.add(step);
    }

    // Sloped outer & inner balustrades with blue coping cap
    const slopeLen = Math.hypot(horizLen, dy);
    const pitch = Math.atan2(dy, horizLen);
    for (const side of [-1, 1]) {
      const rail = makeBalustrade(slopeLen, 1.05, 0.72, m.whitewash, m.goanBlue);
      rail.rotation.z = pitch;
      rail.rotation.y = -Math.PI / 2;
      rail.position.set(side * (width * 0.5 - 0.16), (yStart + yEnd) * 0.5 + 0.05, horizLen * 0.5);
      fg.add(rail);
    }
    stairGroup.add(fg);
  };

  // Lower split flights: outward from center bottom (y=0, z=12.4) to wide landings (x=±9.8, y=3.1, z=7.4)
  for (const s of [-1, 1]) {
    addFlight(s * 1.2, 12.6, 0.0, s * 9.6, 7.6, 3.1, 3.2);
    // Mid-landing terrace block
    const midLand = boxMesh(4.4, 5.1, 4.4, m.whitewash, 2.8);
    midLand.position.set(s * 10.6, 0.55, 6.2);
    const midTop = boxMesh(4.6, 0.24, 4.6, m.stonePaver, 2.8);
    midTop.position.set(s * 10.6, 3.18, 6.2);
    const midTrim = boxMesh(4.56, 0.34, 4.56, m.goanBlue);
    midTrim.position.set(s * 10.6, 2.9, 6.2);
    const midRailOut = makeBalustrade(4.4, 1.1, 0.7, m.whitewash, m.goanBlue);
    midRailOut.rotation.y = Math.PI / 2;
    midRailOut.position.set(s * 12.68, 3.28, 6.2);
    const midRailFront = makeBalustrade(4.2, 1.1, 0.7, m.whitewash, m.goanBlue);
    midRailFront.position.set(s * 10.6, 3.28, 8.32);
    const midUrn = makeUrnFinial(0.55, m.whitewash);
    midUrn.position.set(s * 12.68, 4.4, 8.32);
    stairGroup.add(midLand, midTop, midTrim, midRailOut, midRailFront, midUrn);

    // Upper converging flights: from mid-landings up to church porch terrace (x=±1.8, y=6.2, z=0.4)
    addFlight(s * 9.6, 4.8, 3.15, s * 2.0, 0.2, terraceH + 0.35, 3.2);
  }

  // Central blue-trimmed laterite cross shrine grotto nestled inside the diamond between the zigzag stairs!
  const shrineWall = boxMesh(11.6, 5.4, 1.4, m.whitewash, 2.8);
  shrineWall.position.set(0, 2.7, 4.6);
  const shrineArch = makeArchWallShape(5.2, 4.4, [{ cx: 0, bottomY: 0, w: 3.1, h: 3.5 }]);
  const shrineArchMesh = new THREE.Mesh(extrudeCentered(shrineArch, 0.7, 0.08, 2.6), m.goanBlue);
  shrineArchMesh.position.set(0, 0.2, 5.4);
  const shrineRecess = boxMesh(3.4, 3.6, 0.5, m.recessDark);
  shrineRecess.position.set(0, 1.8, 5.18);
  const shrineCross = makeCross(2.2, m.whitewash);
  shrineCross.position.set(0, 0.4, 5.55);
  const shrineLamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), m.lampGlow);
  shrineLamp.position.set(0, 2.85, 5.55);
  const bottomPlaza = boxMesh(9.4, 0.4, 3.8, m.stonePaver, 2.6);
  bottomPlaza.position.set(0, 0.05, 13.0);
  stairGroup.add(shrineWall, shrineArchMesh, shrineRecess, shrineCross, shrineLamp, bottomPlaza);
  g.add(stairGroup);

  // Main Church Body sitting at y = terraceH + 0.4
  const cBase = terraceH + 0.4;
  const nave = boxMesh(16.4, 14.5, 31.0, m.whitewash, 2.8);
  nave.position.set(0, cBase + 7.25, -0.5);
  g.add(nave);

  // Transept arms
  const transept = boxMesh(26.0, 12.6, 9.6, m.whitewash, 2.8);
  transept.position.set(0, cBase + 6.3, -8.8);
  const tRoof = new THREE.Mesh(makePitchedRoofGeo(10.6, 4.4, 27.2, 0.7), m.terracotta);
  tRoof.rotation.y = Math.PI / 2;
  tRoof.position.set(0, cBase + 12.5, -8.8);
  g.add(transept, tRoof);

  // Sloped Mangalore-tile nave roof
  const naveRoof = new THREE.Mesh(makePitchedRoofGeo(17.2, 6.2, 31.4, 0.8), m.terracotta);
  naveRoof.position.set(0, cBase + 14.4, -0.5);
  g.add(naveRoof);

  // Side nave arched windows with blue trim + buttresses
  for (const sx of [-1, 1]) {
    for (const wz of [9.0, 3.0, -3.0, -14.0]) {
      const winFrame = boxMesh(0.42, 3.8, 2.1, m.goanBlue);
      winFrame.position.set(sx * 8.22, cBase + 7.8, wz);
      const winDark = boxMesh(0.22, 3.0, 1.45, m.recessDark);
      winDark.position.set(sx * 8.38, cBase + 7.75, wz);
      const butt = boxMesh(1.4, 10.6, 1.2, m.whitewash, 2.6);
      butt.position.set(sx * 8.85, cBase + 5.3, wz + 2.8);
      const bCap = boxMesh(1.6, 0.4, 1.4, m.goanBlue);
      bCap.position.set(sx * 8.85, cBase + 10.7, wz + 2.8);
      g.add(winFrame, winDark, butt, bCap);
    }
  }

  // Pure whitewashed Baroque front facade (z = 15.2)
  const fz = 15.3;
  const facadeWall = boxMesh(21.6, 17.8, 1.6, m.whitewash, 2.8);
  facadeWall.position.set(0, cBase + 8.9, fz);
  g.add(facadeWall);

  // Horizontal blue Baroque cornices / entablatures
  for (const cy of [0.35, 8.2, 16.4, 17.8]) {
    const corn = boxMesh(22.4, 0.62, 2.15, m.goanBlue);
    corn.position.set(0, cBase + cy, fz + 0.25);
    g.add(corn);
  }
  // Paired vertical blue pilasters
  for (const px of [-10.2, -5.6, -3.1, 3.1, 5.6, 10.2]) {
    const pil = boxMesh(0.75, 17.6, 0.65, m.goanBlue);
    pil.position.set(px, cBase + 8.9, fz + 0.72);
    g.add(pil);
  }

  // Ground tier: 3 recessed blue-trimmed arched portals with dark teak double doors
  for (const [dx, dw, dh] of [
    [-7.9, 2.5, 5.0],
    [0, 3.9, 6.4],
    [7.9, 2.5, 5.0],
  ]) {
    const surround = makeArchWallShape(dw + 1.0, dh + 0.9, [{ cx: 0, bottomY: 0, w: dw, h: dh }]);
    const surroundMesh = new THREE.Mesh(extrudeCentered(surround, 0.55, 0.06, 2.2), m.goanBlue);
    surroundMesh.position.set(dx, cBase + 0.2, fz + 0.95);
    const door = boxMesh(dw - 0.15, dh - 0.4, 0.35, m.teak);
    door.position.set(dx, cBase + dh * 0.5, fz + 0.78);
    g.add(surroundMesh, door);
  }

  // Upper tier: 2 arched side choir windows + central circular rose window
  for (const wx of [-7.9, 7.9]) {
    const wf = makeArchWallShape(2.8, 4.6, [{ cx: 0, bottomY: 0.2, w: 1.7, h: 3.7 }]);
    const wfMesh = new THREE.Mesh(extrudeCentered(wf, 0.45, 0.05), m.goanBlue);
    wfMesh.position.set(wx, cBase + 9.4, fz + 0.9);
    const wg = boxMesh(1.75, 3.75, 0.25, m.recessDark);
    wg.position.set(wx, cBase + 11.4, fz + 0.76);
    g.add(wfMesh, wg);
  }
  const rose = makeRoseWindow(2.05, m.goanBlue, m.stainedGlass);
  rose.position.set(0, cBase + 12.1, fz + 0.85);
  g.add(rose);

  // Twin flanking square belfry towers (open arched belfries + bronze bells + pointed caps!)
  for (const sx of [-1, 1]) {
    const tx = sx * 8.1;
    const baseT = boxMesh(5.6, 5.2, 5.6, m.whitewash, 2.6);
    baseT.position.set(tx, cBase + 20.4, fz - 1.4);
    g.add(baseT);

    // 4-sided open arched belfry stage
    const belfryStage = new THREE.Group();
    belfryStage.position.set(tx, cBase + 23.0, fz - 1.4);
    const archWallGeo = extrudeCentered(
      makeArchWallShape(5.2, 5.6, [{ cx: 0, bottomY: 0.3, w: 2.5, h: 4.1 }]),
      0.65,
      0.06,
      2.6,
    );
    for (let f = 0; f < 4; f++) {
      const w = new THREE.Mesh(archWallGeo, m.whitewash);
      const a = (f * Math.PI) / 2;
      w.position.set(Math.sin(a) * 2.3, 0, Math.cos(a) * 2.3);
      w.rotation.y = a;
      belfryStage.add(w);
    }
    const bell = makeHangingBell(0.75, 1.35, m.bronze, m.teak);
    bell.position.set(0, 3.6, 0);
    const cornice = boxMesh(6.0, 0.52, 6.0, m.goanBlue);
    cornice.position.y = 5.7;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.85, 5.4, 4), m.whitewash);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = 8.65;
    // Blue pyramid hip ribs
    for (let c = 0; c < 4; c++) {
      const rib = boxMesh(0.24, 6.2, 0.24, m.goanBlue);
      const a = (c * Math.PI) / 2 + Math.PI / 4;
      rib.position.set(Math.sin(a) * 1.45, 8.65, Math.cos(a) * 1.45);
      rib.rotation.order = 'YXZ';
      rib.rotation.y = a;
      rib.rotation.x = -0.44;
      const urn = makeUrnFinial(0.48, m.whitewash);
      urn.position.set(Math.sin(a) * 3.15, 5.95, Math.cos(a) * 3.15);
      belfryStage.add(rib, urn);
    }
    const tCross = makeCross(1.85, m.gold);
    tCross.position.y = 11.2;
    belfryStage.add(bell, cornice, cap, tCross);
    g.add(belfryStage);
  }

  // Taller iconic central Baroque gable belfry housing Goa's 2nd largest bell!
  const centerGable = new THREE.Mesh(
    extrudeCentered(
      makeArchWallShape(9.4, 11.2, [{ cx: 0, bottomY: 1.6, w: 3.4, h: 5.4 }]),
      1.3,
      0.1,
      2.6,
    ),
    m.whitewash,
  );
  centerGable.position.set(0, cBase + 18.0, fz);
  const centerPed = new THREE.Mesh(makeVolutePedimentGeo(10.6, 5.8, 1.5, 2.6), m.whitewash);
  centerPed.position.set(0, cBase + 29.0, fz);
  const centerTrim = boxMesh(10.0, 0.55, 1.75, m.goanBlue);
  centerTrim.position.set(0, cBase + 29.1, fz + 0.1);
  const mainBell = makeHangingBell(1.22, 2.1, m.bronze, m.teak);
  mainBell.position.set(0, cBase + 24.4, fz);
  const mainCross = makeCross(3.0, m.gold);
  mainCross.position.set(0, cBase + 34.4, fz);
  const belfryLamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), m.lampGlow);
  belfryLamp.position.set(0, cBase + 21.6, fz + 0.85);
  g.add(centerGable, centerPed, centerTrim, mainBell, mainCross, belfryLamp);

  // Subtle facade uplights on front terrace
  for (const lx of [-8, 0, 8]) {
    const uplight = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 6), m.lampGlow);
    uplight.position.set(lx, cBase + 0.35, fz + 2.4);
    g.add(uplight);
  }

  return g;
}

/* -------------------------------------------------------------------------- */
/*  2. Fort Aguada & Authentic 1864 Old Lighthouse (+ 1976 Active Lighthouse) */
/* -------------------------------------------------------------------------- */

function buildLighthouseBeam(radiusEnd: number, len: number, mat: THREE.MeshBasicMaterial, name: string): THREE.Group {
  const beamGroup = new THREE.Group();
  beamGroup.name = name;
  for (const s of [-1, 1]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(radiusEnd, len, 18, 1, true), mat);
    // Open cone tip at y=+len/2 pointing -Y; rotate so tip meets lantern center and fans outward!
    cone.rotation.z = s * (Math.PI / 2);
    cone.position.x = s * (len * 0.5 + 1.8);
    beamGroup.add(cone);
  }
  return beamGroup;
}

function buildFortAguada(
  m: MonumentMaterials,
  oldLhOffset: { dx: number; dz: number },
  newLhOffset: { dx: number; dz: number } | null,
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'fort-aguada';

  // Deep rocky headland skirt & octagonal courtyard deck so zero edges float
  const skirt = new THREE.Mesh(
    applyBoxUVs(new THREE.CylinderGeometry(42, 47, 14, 8), 3.0),
    m.lateriteDark,
  );
  skirt.position.y = -5.4;
  const courtyard = new THREE.Mesh(
    applyBoxUVs(new THREE.CylinderGeometry(39.5, 40.5, 2.2, 8), 3.4),
    m.stonePaver,
  );
  courtyard.position.y = 0.7;
  g.add(skirt, courtyard);

  // Outer dry moat rim (recessed ring outside seawall)
  const moatOuter = new THREE.Mesh(
    new THREE.RingGeometry(43.5, 49.0, 8),
    m.lateriteDark,
  );
  moatOuter.rotation.x = -Math.PI / 2;
  moatOuter.position.y = -1.2;
  g.add(moatOuter);

  // Octagonal battered red-laterite seawall ramparts + merlons + circular corner watch turrets
  const sides = 8;
  const radius = 38.5;
  const segLen = 2 * radius * Math.sin(Math.PI / sides) + 2.2;
  for (let i = 0; i < sides; i++) {
    const a = (i * Math.PI * 2) / sides;
    const midX = Math.cos(a) * radius;
    const midZ = Math.sin(a) * radius;

    if (i === 0) {
      // Arched Portuguese gatehouse facing inland/east
      const gateWall = makeArchWallShape(segLen, 8.8, [{ cx: 0, bottomY: 0, w: 6.4, h: 5.8 }]);
      const gate = new THREE.Mesh(extrudeCentered(gateWall, 5.2, 0.14, 2.4), m.laterite);
      gate.position.set(midX, 0.4, midZ);
      gate.rotation.y = -a + Math.PI / 2;
      const gDoor = boxMesh(6.2, 5.4, 0.8, m.teak);
      gDoor.position.set(midX, 3.0, midZ);
      gDoor.rotation.y = -a + Math.PI / 2;
      const gPed = new THREE.Mesh(makeVolutePedimentGeo(9.4, 3.8, 1.4, 2.4), m.laterite);
      gPed.position.set(Math.cos(a) * (radius + 2.2), 9.0, Math.sin(a) * (radius + 2.2));
      gPed.rotation.y = -a + Math.PI / 2;
      const crest = boxMesh(2.0, 2.4, 0.5, m.whitewashWarm);
      crest.position.set(Math.cos(a) * (radius + 2.6), 7.6, Math.sin(a) * (radius + 2.6));
      crest.rotation.y = -a + Math.PI / 2;
      g.add(gate, gDoor, gPed, crest);
    } else {
      // Solid battered seawall curtain using trapezoidal cross-section
      const prof = new THREE.Shape();
      prof.moveTo(-2.8, -1.5);
      prof.lineTo(2.8, -1.5);
      prof.lineTo(2.1, 7.6);
      prof.lineTo(-2.1, 7.6);
      prof.closePath();
      const wallGeo = extrudeCentered(prof, segLen, 0.0, 2.4);
      wallGeo.rotateY(Math.PI / 2);
      const wall = new THREE.Mesh(wallGeo, m.laterite);
      wall.position.set(midX, 0, midZ);
      wall.rotation.y = -a + Math.PI / 2;
      g.add(wall);

      const merlons = makeMerlonParapet(segLen - 2.4, 2.1, 1.4, m.laterite, m.lateriteDark, 3.4);
      merlons.position.set(Math.cos(a) * (radius + 1.15), 7.55, Math.sin(a) * (radius + 1.15));
      merlons.rotation.y = -a + Math.PI / 2;
      g.add(merlons);

      // Coastal cannons aimed seaward on west/south bastions
      if (i >= 3 && i <= 6) {
        const cannon = makeCoastalCannon(m.iron, m.teak);
        cannon.position.set(Math.cos(a) * (radius - 1.2), 7.6, Math.sin(a) * (radius - 1.2));
        cannon.rotation.y = -a + Math.PI / 2;
        g.add(cannon);
      }
    }

    // Corner circular projecting Portuguese watch turret
    const ca = a + Math.PI / sides;
    const tx = Math.cos(ca) * (radius + 2.8);
    const tz = Math.sin(ca) * (radius + 2.8);
    const turret = makeTaperedTurret(3.6, 4.4, 9.6, i % 2 === 0, m.laterite, m.whitewashWarm, m.terracotta, m.recessDark);
    turret.position.set(tx, -0.4, tz);
    g.add(turret);
  }

  // Vaulted rainwater cistern arcade & guardhouse inside courtyard
  const cisternWall = makeArchWallShape(16.0, 4.2, [
    { cx: -4.5, bottomY: 0, w: 3.0, h: 2.9 },
    { cx: 0, bottomY: 0, w: 3.0, h: 2.9 },
    { cx: 4.5, bottomY: 0, w: 3.0, h: 2.9 },
  ]);
  const cistern = new THREE.Mesh(extrudeCentered(cisternWall, 3.4, 0.08, 2.5), m.laterite);
  cistern.position.set(16, 1.8, -14);
  cistern.rotation.y = -0.65;
  const guardHouse = boxMesh(11.0, 4.6, 7.2, m.whitewashWarm, 2.8);
  guardHouse.position.set(13, 4.0, 15);
  const gRoof = new THREE.Mesh(makeHipRoofGeo(12.2, 8.4, 2.8), m.terracotta);
  gRoof.position.set(13, 6.3, 15);
  g.add(cistern, guardHouse, gRoof);

  // Historic 1864 Old Aguada Lighthouse: 16m plain white circular masonry tower (NO red stripes!)
  const oldLh = new THREE.Group();
  oldLh.position.set(oldLhOffset.dx, 1.8, oldLhOffset.dz);
  const lhPts = [
    new THREE.Vector2(4.4, 0),
    new THREE.Vector2(4.1, 1.8),
    new THREE.Vector2(3.6, 2.5),
    new THREE.Vector2(3.35, 3.0),
    new THREE.Vector2(2.65, 11.4),
    new THREE.Vector2(2.95, 11.8),
    new THREE.Vector2(3.85, 12.6),
    new THREE.Vector2(3.85, 13.3),
    new THREE.Vector2(2.45, 13.4),
  ];
  const lhBody = new THREE.Mesh(applyBoxUVs(new THREE.LatheGeometry(lhPts, 24), 2.8), m.whitewash);
  oldLh.add(lhBody);

  // Subtle carved plinth & stringcourse band (authentic white masonry trim)
  const plinthDoorFrame = boxMesh(1.8, 3.0, 0.65, m.basalt);
  plinthDoorFrame.position.set(0, 1.5, 3.65);
  const plinthDoor = boxMesh(1.25, 2.4, 0.35, m.teak);
  plinthDoor.position.set(0, 1.25, 3.85);
  oldLh.add(plinthDoorFrame, plinthDoor);

  // Narrow spiral stair windows
  for (const [wy, wa] of [
    [5.2, 0.6],
    [7.8, 1.8],
    [10.2, 3.0],
  ]) {
    const win = boxMesh(0.65, 1.15, 0.3, m.recessDark);
    win.position.set(Math.sin(wa) * 3.0, wy, Math.cos(wa) * 3.0);
    win.rotation.y = wa;
    oldLh.add(win);
  }

  // Cantilevered iron gallery balcony with vertical stanchion posts & rails
  const galTopRail = new THREE.Mesh(new THREE.TorusGeometry(3.75, 0.08, 6, 24), m.iron);
  galTopRail.rotation.x = Math.PI / 2;
  galTopRail.position.y = 14.3;
  const galMidRail = new THREE.Mesh(new THREE.TorusGeometry(3.75, 0.06, 6, 24), m.iron);
  galMidRail.rotation.x = Math.PI / 2;
  galMidRail.position.y = 13.8;
  oldLh.add(galTopRail, galMidRail);
  for (let p = 0; p < 16; p++) {
    const a = (p * Math.PI * 2) / 16;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6), m.iron);
    post.position.set(Math.cos(a) * 3.75, 13.8, Math.sin(a) * 3.75);
    oldLh.add(post);
  }

  // Glazed Fresnel lantern room + mullions + dark copper cupola dome
  const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.45, 0.65, 16), m.iron);
  lanternBase.position.y = 13.6;
  const lanternGlass = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 2.45, 16), m.lanternGlass);
  lanternGlass.position.y = 15.15;
  for (let p = 0; p < 8; p++) {
    const a = (p * Math.PI * 2) / 8;
    const astragal = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.55, 6), m.iron);
    astragal.position.set(Math.cos(a) * 2.1, 15.15, Math.sin(a) * 2.1);
    oldLh.add(astragal);
  }
  const cupola = new THREE.Mesh(
    new THREE.SphereGeometry(2.22, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    m.copper,
  );
  cupola.position.y = 16.35;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.16, 2.0, 6), m.iron);
  spire.position.y = 19.3;
  oldLh.add(lanternBase, lanternGlass, cupola, spire);

  // Rotating volumetric dual light beam (1864 tower)
  const beam1 = buildLighthouseBeam(9.5, 108, m.beamMat, 'lighthouse-beam-1864');
  beam1.position.y = 15.15;
  oldLh.add(beam1);
  g.add(oldLh);

  // Adjacent active 1976 Aguada Lighthouse west of the fort (tapered white tower with crisp red upper daymark band)
  if (newLhOffset) {
    const actLh = new THREE.Group();
    actLh.position.set(newLhOffset.dx, -1.5, newLhOffset.dz);
    const aPlinth = new THREE.Mesh(applyBoxUVs(new THREE.CylinderGeometry(4.2, 5.2, 6.0, 16), 2.5), m.whitewash);
    aPlinth.position.y = 3.0;
    const aShaftLower = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.6, 12.0, 18), m.whitewash);
    aShaftLower.position.y = 12.0;
    const aRedBand = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.6, 3.2, 18), m.redDaymark);
    aRedBand.position.y = 19.6;
    const aShaftTop = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.35, 4.2, 18), m.whitewash);
    aShaftTop.position.y = 23.3;
    const aGallery = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 2.6, 0.9, 18), m.whitewash);
    aGallery.position.y = 25.6;
    const aRail = new THREE.Mesh(new THREE.TorusGeometry(3.05, 0.08, 6, 18), m.iron);
    aRail.rotation.x = Math.PI / 2;
    aRail.position.y = 26.6;
    const aLantern = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 2.4, 14), m.lanternGlass);
    aLantern.position.y = 27.25;
    const aCupola = new THREE.Mesh(
      new THREE.SphereGeometry(1.9, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      m.copper,
    );
    aCupola.position.y = 28.45;
    const beam2 = buildLighthouseBeam(10.5, 120, m.beamMatSecondary, 'lighthouse-beam-1976');
    beam2.position.y = 27.25;
    actLh.add(aPlinth, aShaftLower, aRedBand, aShaftTop, aGallery, aRail, aLantern, aCupola, beam2);
    g.add(actLh);
  }

  return g;
}

/* -------------------------------------------------------------------------- */
/*  3. Basilica of Bom Jesus (Old Goa)                                        */
/* -------------------------------------------------------------------------- */

function buildBasilicaBomJesus(m: MonumentMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'basilica-bom-jesus';

  // Paved laterite/stone parvis forecourt & foundation skirt
  const skirt = boxMesh(28.0, 5.2, 66.0, m.lateriteDark, 2.4);
  skirt.position.set(0, -2.5, 2.0);
  const steps = boxMesh(24.0, 0.65, 5.5, m.stonePaver, 2.4);
  steps.position.set(0, 0.32, 30.8);
  const stepTop = boxMesh(21.0, 0.55, 3.6, m.stonePaver, 2.4);
  stepTop.position.set(0, 0.85, 29.3);
  g.add(skirt, steps, stepTop);

  // Authentic exposed red-laterite nave (real ~56 x 17 x 18.5 m)
  const nave = boxMesh(17.4, 18.2, 54.0, m.laterite, 2.1);
  nave.position.set(0, 9.6, -1.0);
  g.add(nave);

  // Cruciform transept wings
  const transept = boxMesh(30.5, 16.0, 12.6, m.laterite, 2.1);
  transept.position.set(0, 8.5, -14.0);
  const tRoof = new THREE.Mesh(makePitchedRoofGeo(13.2, 5.6, 31.6, 0.8), m.terracotta);
  tRoof.rotation.y = Math.PI / 2;
  tRoof.position.set(0, 16.4, -14.0);
  g.add(transept, tRoof);

  // Pitched Mangalore-tile nave roof
  const naveRoof = new THREE.Mesh(makePitchedRoofGeo(18.2, 7.2, 54.6, 0.9), m.terracotta);
  naveRoof.position.set(0, 18.6, -1.0);
  g.add(naveRoof);

  // Rear belfry tower (authentic Old Goa detail behind east apse)
  const rearTower = boxMesh(6.2, 24.0, 6.2, m.laterite, 2.1);
  rearTower.position.set(8.2, 12.4, -22.8);
  const rearBellWall = extrudeCentered(
    makeArchWallShape(5.8, 4.8, [{ cx: 0, bottomY: 0.4, w: 2.3, h: 3.4 }]),
    0.7,
    0.06,
    2.1,
  );
  for (let f = 0; f < 4; f++) {
    const rw = new THREE.Mesh(rearBellWall, m.laterite);
    const a = (f * Math.PI) / 2;
    rw.position.set(8.2 + Math.sin(a) * 2.55, 24.4, -22.8 + Math.cos(a) * 2.55);
    rw.rotation.y = a;
    g.add(rw);
  }
  const rearCap = new THREE.Mesh(new THREE.ConeGeometry(4.2, 4.0, 4), m.terracotta);
  rearCap.rotation.y = Math.PI / 4;
  rearCap.position.set(8.2, 31.2, -22.8);
  g.add(rearTower, rearCap);

  // North & south stone flying buttresses along the nave
  for (const sx of [-1, 1]) {
    for (const bz of [-22, -4, 4, 12, 20]) {
      const pier = boxMesh(2.4, 13.8, 2.0, m.laterite, 2.0);
      pier.position.set(sx * 10.6, 7.2, bz);
      const flyer = new THREE.Shape();
      flyer.moveTo(0, 0);
      flyer.lineTo(2.6, 0);
      flyer.lineTo(2.6, 4.2);
      flyer.lineTo(0, 2.0);
      flyer.closePath();
      const flyGeo = extrudeCentered(flyer, 1.5, 0.05, 2.0);
      if (sx === 1) flyGeo.rotateY(Math.PI);
      const flyMesh = new THREE.Mesh(flyGeo, m.laterite);
      flyMesh.position.set(sx * 8.6, 12.2, bz);
      const bCap = boxMesh(2.6, 0.45, 2.2, m.basalt);
      bCap.position.set(sx * 10.6, 14.3, bz);
      g.add(pier, flyMesh, bCap);
    }
  }

  // Ornate 3-tier exposed red-laterite Baroque facade with dark carved basalt trim (z = 26.5)
  const fz = 26.6;
  const facBody = boxMesh(20.6, 22.8, 2.2, m.laterite, 2.0);
  facBody.position.set(0, 11.9, fz);
  g.add(facBody);

  // Molded horizontal basalt entablatures dividing Doric / Ionic / Corinthian tiers
  for (const ey of [1.2, 8.6, 15.6, 22.9]) {
    const corn = boxMesh(22.2, 0.78, 2.9, m.basalt);
    corn.position.set(0, ey, fz + 0.35);
    g.add(corn);
  }
  // Vertical basalt pilasters across all 3 tiers (paired outer + inner)
  for (const px of [-9.4, -4.4, 4.4, 9.4]) {
    for (const [y0, h, w] of [
      [1.2, 7.2, 1.25],
      [8.8, 6.6, 1.1],
      [15.8, 6.9, 0.95],
    ]) {
      const pil = boxMesh(w, h, 0.9, m.basalt);
      pil.position.set(px, y0 + h * 0.5, fz + 1.15);
      const cap = boxMesh(w + 0.35, 0.45, 1.15, m.basalt);
      cap.position.set(px, y0 + h - 0.15, fz + 1.22);
      g.add(pil, cap);
    }
  }

  // Tier 1 (Doric): 3 recessed arched portals with dark paneled teak double doors + central triangular pediment
  for (const [dx, dw, dh] of [
    [-6.9, 2.5, 4.9],
    [0, 3.8, 6.2],
    [6.9, 2.5, 4.9],
  ]) {
    const archSurround = makeArchWallShape(dw + 1.0, dh + 0.9, [{ cx: 0, bottomY: 0, w: dw, h: dh }]);
    const archMesh = new THREE.Mesh(extrudeCentered(archSurround, 0.75, 0.08), m.basalt);
    archMesh.position.set(dx, 1.2, fz + 1.25);
    const door = boxMesh(dw - 0.15, dh - 0.3, 0.35, m.teak);
    door.position.set(dx, 1.2 + dh * 0.5, fz + 1.05);
    g.add(archMesh, door);
  }
  const cPedShape = new THREE.Shape();
  cPedShape.moveTo(-2.7, 0);
  cPedShape.lineTo(2.7, 0);
  cPedShape.lineTo(0, 1.55);
  cPedShape.closePath();
  const cPed = new THREE.Mesh(extrudeCentered(cPedShape, 0.85, 0.06), m.basalt);
  cPed.position.set(0, 7.65, fz + 1.32);
  g.add(cPed);

  // Tier 2 (Ionic): 3 recessed rectangular choir windows w/ basalt architraves
  for (const wx of [-6.9, 0, 6.9]) {
    const wFrame = boxMesh(wx === 0 ? 3.4 : 2.6, 4.4, 0.6, m.basalt);
    wFrame.position.set(wx, 12.1, fz + 1.15);
    const wPane = boxMesh(wx === 0 ? 2.4 : 1.7, 3.5, 0.3, m.recessDark);
    wPane.position.set(wx, 12.1, fz + 1.32);
    const sill = boxMesh(wx === 0 ? 3.9 : 3.0, 0.36, 0.95, m.basalt);
    sill.position.set(wx, 9.85, fz + 1.32);
    g.add(wFrame, wPane, sill);
  }

  // Tier 3 (Corinthian): central rose window + flanking circular blind medallions
  const rose = makeRoseWindow(2.05, m.basalt, m.stainedGlass);
  rose.position.set(0, 19.3, fz + 1.18);
  g.add(rose);
  for (const ox of [-6.9, 6.9]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.2, 8, 18), m.basalt);
    ring.position.set(ox, 19.3, fz + 1.25);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.95, 16), m.recessDark);
    disc.position.set(ox, 19.3, fz + 1.15);
    g.add(ring, disc);
  }

  // Carved S-scroll volute triangular Baroque pediment + gilded IHS monogram + cross!
  const ped = new THREE.Mesh(makeVolutePedimentGeo(18.6, 7.6, 2.0, 2.1), m.laterite);
  ped.position.set(0, 23.0, fz);
  const pedTrim = new THREE.Mesh(makeVolutePedimentGeo(19.0, 7.9, 0.55, 2.1), m.basalt);
  pedTrim.position.set(0, 23.0, fz + 0.98);
  const ihsRing = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.2, 8, 20), m.gold);
  ihsRing.position.set(0, 26.2, fz + 1.38);
  const ihsCore = new THREE.Mesh(new THREE.CircleGeometry(1.08, 18), m.lateriteDark);
  ihsCore.position.set(0, 26.2, fz + 1.3);
  const ihsCross = makeCross(1.4, m.gold);
  ihsCross.position.set(0, 25.55, fz + 1.44);
  const topCross = makeCross(3.2, m.gold);
  topCross.position.set(0, 30.8, fz);
  g.add(ped, pedTrim, ihsRing, ihsCore, ihsCross, topCross);

  for (const ux of [-9.4, 9.4]) {
    const urn = makeUrnFinial(0.75, m.basalt);
    urn.position.set(ux, 23.3, fz + 0.4);
    g.add(urn);
  }

  return g;
}

/* -------------------------------------------------------------------------- */
/*  4. Se Cathedral (Old Goa) — with single surviving Golden Bell Tower       */
/* -------------------------------------------------------------------------- */

function buildSeCathedral(m: MonumentMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'se-cathedral';

  // Grand raised laterite/stone foundation plinth
  const skirt = boxMesh(46.0, 5.4, 78.0, m.lateriteDark, 2.8);
  skirt.position.set(0, -2.5, -1.0);
  const porchSteps = boxMesh(38.0, 0.7, 5.0, m.stonePaver, 2.8);
  porchSteps.position.set(0, 0.35, 34.5);
  g.add(skirt, porchSteps);

  // Massive limewashed Tuscan nave + side chapel wings (real proportions scaled cleanly)
  const nave = boxMesh(32.0, 19.6, 62.0, m.whitewashWarm, 3.0);
  nave.position.set(0, 10.2, -1.5);
  const transept = boxMesh(44.0, 17.6, 15.0, m.whitewashWarm, 3.0);
  transept.position.set(0, 9.2, -15.5);
  g.add(nave, transept);

  // Pitched Mangalore terracotta roof + hip over transept
  const naveRoof = new THREE.Mesh(makePitchedRoofGeo(33.2, 8.6, 62.8, 0.9), m.terracotta);
  naveRoof.position.set(0, 19.9, -1.5);
  const tRoof = new THREE.Mesh(makePitchedRoofGeo(15.8, 6.2, 44.8, 0.8), m.terracotta);
  tRoof.rotation.y = Math.PI / 2;
  tRoof.position.set(0, 17.9, -15.5);
  g.add(naveRoof, tRoof);

  // Grand limewashed Tuscan-Baroque frontispiece (z = 30.2)
  const fz = 30.2;
  const fac = boxMesh(33.8, 25.0, 2.8, m.whitewashWarm, 3.0);
  fac.position.set(0, 12.9, fz);
  g.add(fac);

  // Horizontal Tuscan stringcourses & cornice moldings
  for (const cy of [8.8, 17.2, 25.4]) {
    const corn = boxMesh(35.0, 0.82, 3.4, m.basalt);
    corn.position.set(0, cy, fz + 0.35);
    g.add(corn);
  }
  // Dark basalt corner quoins & paired vertical pilasters
  for (const qx of [-16.6, -5.6, 5.6, 16.6]) {
    const pil = boxMesh(1.45, 25.0, 1.0, m.basalt);
    pil.position.set(qx, 12.9, fz + 1.15);
    g.add(pil);
  }
  // Triple arched recessed portico!
  const porticoArch = makeArchWallShape(30.4, 8.4, [
    { cx: -10.8, bottomY: 0, w: 4.8, h: 6.4 },
    { cx: 0, bottomY: 0, w: 6.4, h: 7.4 },
    { cx: 10.8, bottomY: 0, w: 4.8, h: 6.4 },
  ]);
  const porticoMesh = new THREE.Mesh(extrudeCentered(porticoArch, 2.4, 0.1, 2.8), m.whitewashWarm);
  porticoMesh.position.set(0, 0.5, fz + 2.15);
  const porticoDark = boxMesh(28.0, 7.2, 0.6, m.recessDark);
  porticoDark.position.set(0, 4.1, fz + 1.45);
  for (const dx of [-10.8, 0, 10.8]) {
    const door = boxMesh(dx === 0 ? 4.4 : 3.2, dx === 0 ? 6.2 : 4.9, 0.3, m.teak);
    door.position.set(dx, dx === 0 ? 3.6 : 2.95, fz + 1.6);
    g.add(door);
  }
  g.add(porticoMesh, porticoDark);

  // Upper facade choir windows & oculus
  for (const wx of [-10.8, 0, 10.8]) {
    const wf = makeArchWallShape(wx === 0 ? 4.4 : 3.4, 5.6, [
      { cx: 0, bottomY: 0.4, w: wx === 0 ? 2.6 : 1.9, h: 4.2 },
    ]);
    const wfMesh = new THREE.Mesh(extrudeCentered(wf, 0.55, 0.06), m.basalt);
    wfMesh.position.set(wx, 10.4, fz + 1.55);
    const wDark = boxMesh(wx === 0 ? 2.65 : 1.95, 4.2, 0.25, m.recessDark);
    wDark.position.set(wx, 12.6, fz + 1.4);
    g.add(wfMesh, wDark);
  }
  const oculus = makeRoseWindow(2.3, m.basalt, m.stainedGlass);
  oculus.position.set(0, 21.3, fz + 1.45);
  g.add(oculus);

  // Central frontispiece pediment + rooftop cross
  const ped = new THREE.Mesh(makeVolutePedimentGeo(24.0, 6.4, 2.2, 2.8), m.whitewashWarm);
  ped.position.set(0, 25.5, fz);
  const cross = makeCross(3.2, m.gold);
  cross.position.set(0, 32.0, fz);
  g.add(ped, cross);

  // Asymmetrical surviving bell tower ("Golden Bell"!) on left side (+X when facing East facade from +Z)
  const tx = 13.8;
  const tz = fz - 1.2;
  const towerLower = boxMesh(9.8, 25.8, 9.8, m.whitewashWarm, 2.8);
  towerLower.position.set(tx, 13.0, tz);
  g.add(towerLower);
  // Basalt corner quoins on tower
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const q = boxMesh(1.1, 34.0, 1.1, m.basalt);
      q.position.set(tx + sx * 4.65, 17.2, tz + sz * 4.65);
      g.add(q);
    }
  }
  // Open arched belfry stage holding the famous Golden Bell
  const belfryStage = new THREE.Group();
  belfryStage.position.set(tx, 25.9, tz);
  const bellArchGeo = extrudeCentered(
    makeArchWallShape(9.4, 8.6, [{ cx: 0, bottomY: 0.6, w: 4.4, h: 6.1 }]),
    1.1,
    0.1,
    2.6,
  );
  for (let f = 0; f < 4; f++) {
    const bw = new THREE.Mesh(bellArchGeo, m.whitewashWarm);
    const a = (f * Math.PI) / 2;
    bw.position.set(Math.sin(a) * 4.2, 0, Math.cos(a) * 4.2);
    bw.rotation.y = a;
    belfryStage.add(bw);
  }
  const goldenBell = makeHangingBell(1.75, 2.8, m.gold, m.teak);
  goldenBell.position.set(0, 5.8, 0);
  const tCornice = boxMesh(10.8, 0.85, 10.8, m.basalt);
  tCornice.position.y = 8.9;
  const tDome = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6, 5.4, 4.4, 8),
    m.terracotta,
  );
  tDome.rotation.y = Math.PI / 8;
  tDome.position.y = 11.4;
  const tCross = makeCross(2.6, m.gold);
  tCross.position.y = 13.6;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const urn = makeUrnFinial(0.7, m.whitewashWarm);
      urn.position.set(sx * 4.4, 9.35, sz * 4.4);
      belfryStage.add(urn);
    }
  }
  belfryStage.add(goldenBell, tCornice, tDome, tCross);
  g.add(belfryStage);

  return g;
}

/* -------------------------------------------------------------------------- */
/*  5. Goan Laterite Forts (Reis Magos, Cabo de Rama, Terekhol)               */
/* -------------------------------------------------------------------------- */

function buildDetailedGoanFort(
  name: string,
  m: MonumentMaterials,
  opts: { sides: number; radius: number; wallH: number; skirtH: number; scale?: number; hasLowerTerrace?: boolean },
): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const { sides, radius, wallH, skirtH, scale = 1.0, hasLowerTerrace = false } = opts;

  const baseSkirt = new THREE.Mesh(
    applyBoxUVs(new THREE.CylinderGeometry(radius + 1.5, radius + 5.8, skirtH, sides), 2.8),
    m.lateriteDark,
  );
  baseSkirt.position.y = -skirtH * 0.5 + 0.8;
  const yard = new THREE.Mesh(
    applyBoxUVs(new THREE.CylinderGeometry(radius, radius + 0.5, 1.8, sides), 3.0),
    m.stonePaver,
  );
  yard.position.y = 0.2;
  g.add(baseSkirt, yard);

  const segLen = 2 * radius * Math.sin(Math.PI / sides) + 1.8;
  for (let i = 0; i < sides; i++) {
    const a = (i * Math.PI * 2) / sides;
    const mx = Math.cos(a) * radius;
    const mz = Math.sin(a) * radius;
    if (i === 0) {
      const gateWall = makeArchWallShape(segLen, wallH + 1.6, [{ cx: 0, bottomY: 0, w: 4.8, h: 4.6 }]);
      const gate = new THREE.Mesh(extrudeCentered(gateWall, 3.8, 0.12, 2.3), m.laterite);
      gate.position.set(mx, 0, mz);
      gate.rotation.y = -a + Math.PI / 2;
      const door = boxMesh(4.6, 4.4, 0.6, m.teak);
      door.position.set(mx, 2.2, mz);
      door.rotation.y = -a + Math.PI / 2;
      g.add(gate, door);
    } else {
      const prof = new THREE.Shape();
      prof.moveTo(-2.1, -1.2);
      prof.lineTo(2.1, -1.2);
      prof.lineTo(1.5, wallH);
      prof.lineTo(-1.5, wallH);
      prof.closePath();
      const wg = extrudeCentered(prof, segLen, 0.0, 2.3);
      wg.rotateY(Math.PI / 2);
      const wall = new THREE.Mesh(wg, m.laterite);
      wall.position.set(mx, 0, mz);
      wall.rotation.y = -a + Math.PI / 2;
      const merlons = makeMerlonParapet(segLen - 1.6, 1.8, 1.15, m.laterite, m.lateriteDark, 3.0);
      merlons.position.set(Math.cos(a) * (radius + 0.7), wallH - 0.05, Math.sin(a) * (radius + 0.7));
      merlons.rotation.y = -a + Math.PI / 2;
      g.add(wall, merlons);
    }

    const ca = a + Math.PI / sides;
    const turret = makeTaperedTurret(2.8, 3.5, wallH + 1.8, true, m.laterite, m.whitewashWarm, m.terracotta, m.recessDark);
    turret.position.set(Math.cos(ca) * (radius + 1.9), -0.4, Math.sin(ca) * (radius + 1.9));
    g.add(turret);
  }

  // Optional lower stepped seawall bastion (signature silhouette of Reis Magos facing Mandovi!)
  if (hasLowerTerrace) {
    const lowWall = boxMesh(radius * 1.4, 5.2, 11.0, m.laterite, 2.3);
    lowWall.position.set(0, -1.8, radius + 5.5);
    const lowMerlons = makeMerlonParapet(radius * 1.35, 1.5, 1.0, m.laterite, m.lateriteDark, 2.8);
    lowMerlons.position.set(0, 0.8, radius + 10.4);
    const stepBase = boxMesh(5.6, 4.2, 8.0, m.stonePaver, 2.4);
    stepBase.position.set(0, -1.2, radius + 13.0);
    g.add(lowWall, lowMerlons, stepBase);
  }

  // Whitewashed inner Portuguese chapel with terracotta pitched roof & belfry cross
  const chapel = new THREE.Group();
  chapel.position.set(0, 1.0, -1.5);
  const cBody = boxMesh(9.4, 7.2, 14.5, m.whitewash, 2.8);
  cBody.position.y = 3.6;
  const cRoof = new THREE.Mesh(makePitchedRoofGeo(9.8, 3.4, 14.8, 0.6), m.terracotta);
  cRoof.position.y = 7.15;
  const cFacade = boxMesh(10.0, 8.2, 0.8, m.whitewash, 2.6);
  cFacade.position.set(0, 4.1, 7.35);
  const cTrim = boxMesh(10.4, 0.4, 1.05, m.goanBlue);
  cTrim.position.set(0, 8.2, 7.42);
  const cDoor = boxMesh(2.4, 4.1, 0.35, m.teak);
  cDoor.position.set(0, 2.05, 7.75);
  const cPed = new THREE.Mesh(makeVolutePedimentGeo(6.4, 3.0, 0.9, 2.6), m.whitewash);
  cPed.position.set(0, 8.35, 7.35);
  const cCross = makeCross(1.6, m.gold);
  cCross.position.set(0, 11.4, 7.35);
  chapel.add(cBody, cRoof, cFacade, cTrim, cDoor, cPed, cCross);
  g.add(chapel);

  g.scale.setScalar(scale);
  return g;
}

/* -------------------------------------------------------------------------- */
/*  6. Dona Paula Viewpoint Jetty, Arched Pavilion & Statue                   */
/* -------------------------------------------------------------------------- */

function buildDonaPaulaJetty(m: MonumentMaterials, lengthM: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'dona-paula-jetty';

  const deckY = 3.6;
  const len = Math.max(58, Math.min(92, lengthM));

  // Concrete pier deck extending along +Z from headland root (0) out to viewpoint rock (len)
  const deck = boxMesh(10.6, 1.35, len, m.concrete, 3.2);
  deck.position.set(0, deckY - 0.65, len * 0.5);
  const apron = boxMesh(11.4, 0.38, len + 0.8, m.stonePaver, 3.0);
  apron.position.set(0, deckY + 0.05, len * 0.5);
  g.add(deck, apron);

  // Curved semi-circular lookout terrace at seaward tip (+Z)
  const tipGeo = new THREE.CylinderGeometry(11.2, 12.6, 11.6, 20);
  const tipBase = new THREE.Mesh(applyBoxUVs(tipGeo, 3.2), m.concrete);
  tipBase.position.set(0, deckY - 5.8, len);
  const tipFloor = new THREE.Mesh(
    applyBoxUVs(new THREE.CylinderGeometry(11.6, 11.6, 0.42, 20), 3.0),
    m.stonePaver,
  );
  tipFloor.position.set(0, deckY + 0.1, len);
  g.add(tipBase, tipFloor);

  // Cylindrical marine piles anchored deep beneath sea level
  for (let pz = 8; pz < len - 6; pz += 14) {
    for (const px of [-3.6, 3.6]) {
      const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.82, deckY + 8.0, 10), m.concrete);
      pile.position.set(px, (deckY - 8.0) * 0.5, pz);
      g.add(pile);
    }
    const crossBeam = boxMesh(9.4, 0.9, 1.3, m.concrete, 2.8);
    crossBeam.position.set(0, deckY - 1.4, pz);
    g.add(crossBeam);
  }

  // Coastal railings & bollard lamps along both sides of jetty
  for (const sx of [-1, 1]) {
    const railTop = boxMesh(0.14, 0.14, len - 6, m.iron);
    railTop.position.set(sx * 5.2, deckY + 1.15, len * 0.5 - 2);
    const railMid = boxMesh(0.1, 0.1, len - 6, m.iron);
    railMid.position.set(sx * 5.2, deckY + 0.7, len * 0.5 - 2);
    g.add(railTop, railMid);
    for (let pz = 4; pz <= len - 8; pz += 6.0) {
      const post = boxMesh(0.14, 1.15, 0.14, m.iron);
      post.position.set(sx * 5.2, deckY + 0.6, pz);
      g.add(post);
      if (Math.round(pz) % 12 === 4) {
        const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 1.05, 8), m.iron);
        bollard.position.set(sx * 4.5, deckY + 0.55, pz);
        const capGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.28, 8), m.lampGlow);
        capGlow.position.set(sx * 4.5, deckY + 1.1, pz);
        g.add(bollard, capGlow);
      }
    }
  }

  // Semicircular outer viewpoint railing
  const arcRail = new THREE.Mesh(new THREE.TorusGeometry(11.1, 0.1, 6, 22, Math.PI), m.iron);
  arcRail.rotation.x = Math.PI / 2;
  arcRail.rotation.z = 0;
  arcRail.position.set(0, deckY + 1.25, len);
  g.add(arcRail);

  // Whitewashed arched Portuguese lookout pavilion on the jetty head
  const pav = new THREE.Group();
  pav.position.set(-2.4, deckY + 0.3, len - 2.0);
  const pArch = makeArchWallShape(9.4, 5.2, [{ cx: 0, bottomY: 0, w: 4.8, h: 3.9 }]);
  const pGeo = extrudeCentered(pArch, 0.75, 0.08, 2.5);
  for (let f = 0; f < 4; f++) {
    const pw = new THREE.Mesh(pGeo, m.whitewash);
    const a = (f * Math.PI) / 2;
    pw.position.set(Math.sin(a) * 4.3, 0, Math.cos(a) * 4.3);
    pw.rotation.y = a;
    pav.add(pw);
  }
  const pavRoof = new THREE.Mesh(makeHipRoofGeo(11.2, 11.2, 3.6), m.terracotta);
  pavRoof.position.y = 5.15;
  const pavLamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), m.lampGlow);
  pavLamp.position.set(0, 3.9, 0);
  pav.add(pavRoof, pavLamp);
  g.add(pav);

  // Sculpted "Image of India" twin-figure monument silhouette on seaward pedestal
  const statGroup = new THREE.Group();
  statGroup.position.set(5.4, deckY + 0.3, len + 3.2);
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.9, 2.2, 8), m.basalt);
  ped.position.y = 1.1;
  const figA = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 2.4, 8), m.sculptWhite);
  figA.position.set(-0.32, 3.2, 0.1);
  figA.rotation.z = -0.09;
  const headA = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), m.sculptWhite);
  headA.position.set(-0.42, 4.65, 0.1);
  const figB = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.4, 2.2, 8), m.sculptWhite);
  figB.position.set(0.35, 3.1, -0.1);
  figB.rotation.z = 0.08;
  const headB = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), m.sculptWhite);
  headB.position.set(0.45, 4.45, -0.1);
  statGroup.add(ped, figA, headA, figB, headB);
  g.add(statGroup);

  return g;
}

/* -------------------------------------------------------------------------- */
/*  7. Dudhsagar Falls — Multi-Shelf Basalt Cliffs & 7-Arch Railway Viaduct   */
/* -------------------------------------------------------------------------- */

function buildDudhsagarFalls(m: MonumentMaterials): { group: THREE.Group; mistPuffs: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> } {
  const g = new THREE.Group();
  g.name = 'dudhsagar-falls';

  // Build crescent stratified dark basalt cliff shelves (4 cascading tiers facing +Z!)
  const addCliffShelf = (x: number, y: number, z: number, w: number, h: number, d: number, rotY = 0) => {
    const s = new THREE.Shape();
    const hw = w * 0.5;
    s.moveTo(-hw, 0);
    s.lineTo(hw, 0);
    s.lineTo(hw * 0.94, h * 0.48);
    s.lineTo(hw * 0.98, h * 0.85);
    s.lineTo(hw * 0.86, h);
    s.lineTo(-hw * 0.88, h);
    s.lineTo(-hw * 0.99, h * 0.72);
    s.lineTo(-hw * 0.92, h * 0.35);
    s.closePath();
    const geo = extrudeCentered(s, d, 1.4, 8.0);
    const mesh = new THREE.Mesh(geo, m.basaltDark);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    g.add(mesh);

    // Subtle lush mossy top ledge slab
    const cap = boxMesh(w * 0.88, 6.0, d * 0.96, m.mossyRock, 8.0);
    cap.position.set(x, y + h - 1.5, z);
    cap.rotation.y = rotY;
    g.add(cap);
  };

  // Central cascading tiers (~275m dramatic Western Ghats drop)
  addCliffShelf(0, -10, -34, 108, 72, 34);
  addCliffShelf(0, 56, -54, 118, 74, 36);
  addCliffShelf(0, 124, -76, 126, 74, 38);
  addCliffShelf(0, 192, -98, 138, 78, 42);

  // Framing crescent side canyon walls
  addCliffShelf(-72, -10, -18, 56, 185, 62, 0.38);
  addCliffShelf(72, -10, -18, 56, 185, 62, -0.38);

  // Historic Braganza Ghat 7-arch masonry railway viaduct (REAL open semicircular arches via ExtrudeGeometry!)
  const viaductLen = 168;
  const viaductH = 54;
  const archCount = 7;
  const spanPitch = viaductLen / archCount;
  const archSpecs: ArchHoleSpec[] = [];
  for (let i = 0; i < archCount; i++) {
    const cx = -viaductLen * 0.5 + (i + 0.5) * spanPitch;
    archSpecs.push({ cx, bottomY: 0, w: spanPitch * 0.68, h: viaductH - 13 });
  }
  const viaductWall = new THREE.Mesh(
    extrudeCentered(makeArchWallShape(viaductLen, viaductH, archSpecs), 9.6, 0.25, 6.0),
    m.basalt,
  );
  viaductWall.position.set(0, 82, -14);
  g.add(viaductWall);

  // Corbeled viaduct deck cornice, ballast parapet walls & twin steel railway tracks!
  const vDeckY = 82 + viaductH;
  const cornice = boxMesh(viaductLen + 2.0, 2.2, 11.4, m.basaltDark, 5.0);
  cornice.position.set(0, vDeckY + 0.8, -14);
  g.add(cornice);
  for (const sz of [-1, 1]) {
    const parapet = boxMesh(viaductLen + 1.0, 2.6, 0.9, m.basalt, 4.0);
    parapet.position.set(0, vDeckY + 3.0, -14 + sz * 5.0);
    const rail = boxMesh(viaductLen, 0.45, 0.4, m.iron);
    rail.position.set(0, vDeckY + 2.1, -14 + sz * 1.4);
    g.add(parapet, rail);
  }
  // Cutwater masonry piers extending below the viaduct arches into rock gorge
  for (let i = 0; i <= archCount; i++) {
    const px = -viaductLen * 0.5 + i * spanPitch;
    const pier = boxMesh(spanPitch * 0.34, 88, 10.6, m.basaltDark, 5.5);
    pier.position.set(px, 38, -14);
    g.add(pier);
  }

  // 4-tier dual-layer animated foaming water curtains (parallax scrolling!)
  const curtainDefs: Array<[number, number, number, number, number, number, boolean]> = [
    // Tier 4 (top crest)
    [-8, 229, -71, 32, 74, 0.22, true],
    [12, 226, -70, 24, 74, 0.24, false],
    // Tier 3 (above viaduct)
    [-12, 161, -48, 38, 76, 0.2, true],
    [16, 158, -46, 26, 76, 0.22, false],
    // Tier 2 (passing behind railway viaduct arches!)
    [-10, 94, -27, 46, 78, 0.19, true],
    [18, 92, -26, 30, 78, 0.2, false],
    // Tier 1 (plunge into pool)
    [-4, 28, -9, 54, 78, 0.22, true],
    [14, 26, -7, 34, 74, 0.25, false],
  ];
  for (const [wx, wy, wz, w, h, rotX, primary] of curtainDefs) {
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      primary ? m.waterCurtainA : m.waterCurtainB,
    );
    sheet.position.set(wx, wy, wz);
    sheet.rotation.x = rotX;
    g.add(sheet);
  }

  // Rising soft mist planes at plunge pool & mid-tier shelf
  const mistPuffs: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> = [];
  for (let i = 0; i < 10; i++) {
    const size = i < 6 ? 48 + (i % 3) * 14 : 38 + (i % 2) * 12;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.65), m.mistMat);
    const bx = i < 6 ? (i - 2.5) * 15 : (i - 7.5) * 18;
    const by = i < 6 ? 12 + (i % 3) * 6 : 74 + (i % 2) * 10;
    const bz = i < 6 ? 8 + (i % 2) * 8 : -22;
    plane.position.set(bx, by, bz);
    plane.rotation.y = (i % 3 - 1) * 0.25;
    g.add(plane);
    mistPuffs.push({ mesh: plane, baseY: by, phase: i * 1.15 });
  }

  return { group: g, mistPuffs };
}

/* -------------------------------------------------------------------------- */
/*  8. Mandovi River Casino Ships & Sunset Cruise Boats                       */
/* -------------------------------------------------------------------------- */

function makeBoatHullGeo(length: number, beam: number, depth: number): THREE.BufferGeometry {
  // Smooth parametric lofted hull: bow points +Z, transom stern at -Z!
  const stations = 12;
  const ringPts = 7; // port rail -> port chine -> keel -> stbd chine -> stbd rail (closed loop)
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= stations; i++) {
    const u = i / stations; // 0 = stern (-L/2), 1 = bow (+L/2)
    const z = -length * 0.5 + u * length;
    // Hull beam fullness: broad transom stern, wide midships, crisp flared bow
    const wTop =
      u < 0.65
        ? beam * (0.86 + 0.14 * Math.sin((u / 0.65) * Math.PI))
        : beam * Math.pow(1 - (u - 0.65) / 0.35, 0.72);
    const wBot = wTop * (u < 0.7 ? 0.8 : Math.max(0.08, 0.78 * (1 - (u - 0.7) / 0.3)));
    const sheer = u > 0.72 ? Math.pow((u - 0.72) / 0.28, 1.5) * depth * 0.28 : 0;
    const keelY = u > 0.8 ? -depth * 0.25 + (u - 0.8) * depth * 1.4 : -depth * 0.25;

    const ring: Array<[number, number]> = [
      [-wTop * 0.5, depth + sheer],
      [-wTop * 0.48, depth * 0.42 + sheer * 0.4],
      [-wBot * 0.5, keelY + 0.2],
      [0, keelY],
      [wBot * 0.5, keelY + 0.2],
      [wTop * 0.48, depth * 0.42 + sheer * 0.4],
      [wTop * 0.5, depth + sheer],
    ];
    for (const [rx, ry] of ring) {
      positions.push(rx, ry, z);
    }
    if (i < stations) {
      const b = i * ringPts;
      const n = b + ringPts;
      for (let j = 0; j < ringPts - 1; j++) {
        indices.push(b + j, b + j + 1, n + j);
        indices.push(b + j + 1, n + j + 1, n + j);
      }
      // Deck cap across top rails
      indices.push(b + 0, n + 0, b + ringPts - 1);
      indices.push(b + ringPts - 1, n + 0, n + ringPts - 1);
    }
  }
  // Stern transom cap (i=0)
  for (let j = 1; j < ringPts - 1; j++) {
    indices.push(0, j + 1, j);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function addDeckRailing(g: THREE.Group, w: number, l: number, y: number, zCenter: number, railMat: THREE.Material): void {
  const hw = w * 0.5;
  const hl = l * 0.5;
  for (const s of [-1, 1]) {
    const sideTop = boxMesh(0.12, 0.12, l, railMat);
    sideTop.position.set(s * hw, y + 0.95, zCenter);
    const sideMid = boxMesh(0.08, 0.08, l, railMat);
    sideMid.position.set(s * hw, y + 0.5, zCenter);
    g.add(sideTop, sideMid);
    for (let z = -hl; z <= hl; z += 4.2) {
      const post = boxMesh(0.1, 0.95, 0.1, railMat);
      post.position.set(s * hw, y + 0.48, zCenter + z);
      g.add(post);
    }
  }
  for (const sz of [-1, 1]) {
    const endTop = boxMesh(w, 0.12, 0.12, railMat);
    endTop.position.set(0, y + 0.95, zCenter + sz * hl);
    g.add(endTop);
  }
}

function buildMandoviVessel(
  m: MonumentMaterials,
  opts: {
    length: number;
    beam: number;
    decks: number;
    stripeMat: THREE.Material;
    accentMat: THREE.Material;
    isCasino: boolean;
    hasFestoon?: boolean;
  },
): THREE.Group {
  const g = new THREE.Group();
  const { length, beam, decks, stripeMat, accentMat, isCasino, hasFestoon = false } = opts;

  // Sculpted flared hull (bow points +Z!)
  const hullDepth = isCasino ? 4.4 : 2.6;
  const hull = new THREE.Mesh(makeBoatHullGeo(length, beam, hullDepth), stripeMat);
  g.add(hull);

  // Crisp gold/accent waterline boot stripe hugging midship sides
  const stripeBand = boxMesh(beam * 0.98, isCasino ? 0.65 : 0.4, length * 0.68, accentMat);
  stripeBand.position.set(0, hullDepth * 0.68, -length * 0.05);
  g.add(stripeBand);

  // Bow anchor rail & hawse pipe
  const bowPost = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 1.5, 6), m.iron);
  bowPost.position.set(0, hullDepth + 1.4, length * 0.44);
  g.add(bowPost);

  // Multi-tier white superstructure decks + glowing mullioned cabin window bands + balcony railings
  let curY = hullDepth;
  for (let d = 0; d < decks; d++) {
    const frac = d / Math.max(1, decks);
    const dw = beam * (0.9 - frac * 0.14);
    const dl = length * (0.76 - frac * 0.16);
    const dz = -length * (0.04 + frac * 0.03);
    const h = isCasino ? 2.85 : 2.45;

    // Glowing window interior core with mullion texture!
    const winBand = boxMesh(dw - 0.5, h * 0.72, dl - 0.8, m.boatCabinGlow);
    winBand.position.set(0, curY + h * 0.46, dz);
    g.add(winBand);

    // Structural crisp white deck slab overhang
    const slab = boxMesh(dw + 0.8, 0.55, dl + 1.2, m.deckWhite);
    slab.position.set(0, curY + h, dz);
    g.add(slab);

    addDeckRailing(g, dw + 0.65, dl + 1.0, curY + h + 0.25, dz, m.deckWhite);

    if (hasFestoon && d === decks - 1) {
      for (const sx of [-1, 1]) {
        for (let fz = -dl * 0.42; fz <= dl * 0.42; fz += 3.2) {
          const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6), m.festoonGlow);
          bulb.position.set(sx * (dw * 0.48), curY + h + 1.9, dz + fz);
          g.add(bulb);
        }
      }
    }
    curY += h + 0.35;
  }

  // Forward wheelhouse bridge with angled windscreen & golden casino crest emblem
  const bw = beam * 0.66;
  const bridge = boxMesh(bw, 2.5, length * 0.16, m.deckWhite);
  bridge.position.set(0, curY + 1.25, length * 0.16);
  const bridgeGlass = boxMesh(bw + 0.22, 1.05, length * 0.08, m.boatCabinGlow);
  bridgeGlass.position.set(0, curY + 1.5, length * 0.21);
  g.add(bridge, bridgeGlass);

  if (isCasino) {
    // Winged bridge lookouts + angled smokestack funnel + golden emblem!
    const wings = boxMesh(bw + 4.2, 1.1, 2.2, m.deckWhite);
    wings.position.set(0, curY + 1.6, length * 0.19);
    const crest = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.35, 12), m.gold);
    crest.rotation.x = Math.PI / 2;
    crest.position.set(0, curY + 0.2, length * 0.28);
    const funnel = boxMesh(beam * 0.22, 4.6, 5.2, stripeMat);
    funnel.position.set(0, curY + 2.5, -length * 0.18);
    funnel.rotation.x = -0.18;
    const fBand = boxMesh(beam * 0.23, 1.1, 5.3, accentMat);
    fBand.position.set(0, curY + 3.8, -length * 0.2);
    fBand.rotation.x = -0.18;
    g.add(wings, crest, funnel, fBand);
  } else {
    // Shaded open sunset-cruise rooftop awning + stanchions
    const awning = boxMesh(bw + 1.4, 0.3, length * 0.38, stripeMat);
    awning.position.set(0, curY + 2.2, -length * 0.12);
    for (const sx of [-1, 1]) {
      for (const sz of [-0.26, -0.08, 0.08]) {
        const post = boxMesh(0.12, 2.2, 0.12, m.deckWhite);
        post.position.set(sx * (bw * 0.5 + 0.2), curY + 1.1, length * sz);
        g.add(post);
      }
    }
    g.add(awning);
  }

  // Stacked radar mast & cross yardarm
  const mastH = isCasino ? 8.5 : 5.2;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.26, mastH, 8), m.iron);
  mast.position.set(0, curY + 2.5 + mastH * 0.5, length * 0.14);
  const yard = boxMesh(isCasino ? 5.4 : 3.2, 0.16, 0.18, m.iron);
  yard.position.set(0, curY + 2.5 + mastH * 0.65, length * 0.14);
  const mastLight = new THREE.Mesh(new THREE.SphereGeometry(0.36, 8, 8), m.navWhite);
  mastLight.position.set(0, curY + 2.5 + mastH + 0.2, length * 0.14);
  g.add(mast, yard, mastLight);

  // Port (RED, -X) and Starboard (GREEN, +X) navigation lights (bow faces +Z North!)
  const navPort = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), m.navRed);
  navPort.position.set(-(bw * 0.5 + (isCasino ? 2.1 : 0.4)), curY + 1.8, length * 0.19);
  const navStbd = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), m.navGreen);
  navStbd.position.set(bw * 0.5 + (isCasino ? 2.1 : 0.4), curY + 1.8, length * 0.19);
  g.add(navPort, navStbd);

  return g;
}

/* -------------------------------------------------------------------------- */
/*  9. Lightweight Curved Coastal Coconut Palms (2 InstancedMesh draw calls!) */
/* -------------------------------------------------------------------------- */

function buildCuratedCoconutPalms(
  m: MonumentMaterials,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  getElevationM?: (lat: number, lon: number) => number,
): Array<{ obj: THREE.Group; x: number; z: number }> {
  // Curved coconut trunk geometry via CatmullRomCurve3 + TubeGeometry (NO cones/spheres!)
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.4, 0),
    new THREE.Vector3(0.45, 3.2, 0.1),
    new THREE.Vector3(1.15, 6.8, 0.2),
    new THREE.Vector3(1.55, 10.4, 0.15),
  ]);
  const trunkGeo = new THREE.TubeGeometry(curve, 9, 0.26, 6, false);
  // Subtle natural base swell & top taper
  const tPos = trunkGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i);
    const t = Math.max(0, Math.min(1, y / 10.4));
    const cPt = curve.getPoint(t);
    const taper = 1.38 - t * 0.56;
    tPos.setX(i, cPt.x + (tPos.getX(i) - cPt.x) * taper);
    tPos.setZ(i, cPt.z + (tPos.getZ(i) - cPt.z) * taper);
  }
  trunkGeo.computeVertexNormals();

  // Merge 11 arched pinnate frond ribbon blades into a single crown BufferGeometry!
  const crownPos: number[] = [];
  const crownUv: number[] = [];
  const crownIdx: number[] = [];
  const frondCount = 11;
  const segs = 5;
  let vBase = 0;
  for (let f = 0; f < frondCount; f++) {
    const az = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.18;
    const droop = f % 3 === 0 ? 0.55 : f % 3 === 1 ? 0.25 : 0.9;
    const fLen = 4.2 + (f % 2) * 0.6;
    const fHalfW = 1.28;
    const cosA = Math.cos(az);
    const sinA = Math.sin(az);
    const rx = -sinA;
    const rz = cosA;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = t * fLen;
      const archY = Math.sin(t * Math.PI * 0.78) * 1.45 - Math.pow(t, 1.9) * (1.5 + droop);
      const px = 1.55 + cosA * dist;
      const pz = 0.15 + sinA * dist;
      const py = 10.4 + archY;
      crownPos.push(px - rx * fHalfW, py, pz - rz * fHalfW);
      crownPos.push(px + rx * fHalfW, py, pz + rz * fHalfW);
      crownUv.push(0, t, 1, t);
      if (s < segs) {
        const b = vBase + s * 2;
        crownIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    vBase += (segs + 1) * 2;
  }
  const crownGeo = new THREE.BufferGeometry();
  crownGeo.setAttribute('position', new THREE.Float32BufferAttribute(crownPos, 3));
  crownGeo.setAttribute('uv', new THREE.Float32BufferAttribute(crownUv, 2));
  crownGeo.setIndex(crownIdx);
  crownGeo.computeVertexNormals();

  const makeSpots = (lines: Array<[number, number, number, number, number, number]>) => {
    const spots: Array<[number, number, number, number]> = [];
    for (const [lat0, lon0, lat1, lon1, count, seed] of lines) {
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        const jLat = Math.sin(seed + i * 3.7) * 0.00005;
        const jLon = Math.cos(seed + i * 2.3) * 0.00005;
        spots.push([lat0 + (lat1 - lat0) * t + jLat, lon0 + (lon1 - lon0) * t + jLon, 0.85 + ((i * 37) % 10) * 0.04, seed + i * 2.1]);
      }
    }
    return spots;
  };

  // Split curated palm groves by locale so each culls cleanly at 6 km
  const clusters: Array<{ name: string; lat: number; lon: number; spots: Array<[number, number, number, number]> }> = [
    {
      name: 'coastal-coconut-palms-panaji',
      lat: 15.500,
      lon: 73.829,
      spots: makeSpots([
        [15.5008, 73.8220, 15.5006, 73.8278, 12, 1.2],
        [15.5000, 73.8295, 15.4995, 73.8355, 12, 4.1],
        [15.4982, 73.8290, 15.4988, 73.8291, 4, 7.3],
      ]),
    },
    {
      name: 'coastal-coconut-palms-miramar',
      lat: 15.476,
      lon: 73.807,
      spots: makeSpots([[15.4795, 73.8069, 15.4730, 73.8075, 18, 9.8]]),
    },
    {
      name: 'coastal-coconut-palms-dona-paula',
      lat: 15.4527,
      lon: 73.804,
      spots: makeSpots([[15.4519, 73.8038, 15.4535, 73.8041, 8, 13.4]]),
    },
    {
      name: 'coastal-coconut-palms-old-goa',
      lat: 15.5021,
      lon: 73.9119,
      spots: makeSpots([[15.5015, 73.9110, 15.5028, 73.9128, 10, 17.6]]),
    },
    {
      name: 'coastal-coconut-palms-aguada',
      lat: 15.4928,
      lon: 73.7738,
      spots: makeSpots([[15.4926, 73.7732, 15.4930, 73.7745, 7, 21.0]]),
    },
  ];

  const dummy = new THREE.Object3D();
  return clusters.map((cluster) => {
    const g = new THREE.Group();
    g.name = cluster.name;
    const trunks = new THREE.InstancedMesh(trunkGeo, m.palmBark, cluster.spots.length);
    const crowns = new THREE.InstancedMesh(crownGeo, m.palmFrond, cluster.spots.length);
    for (let i = 0; i < cluster.spots.length; i++) {
      const [lat, lon, scale, rot] = cluster.spots[i];
      const p = loc.toLocal(lon, lat);
      const y = getElevationM ? Math.max(0.2, getElevationM(lat, lon) - 0.5) : 1.0;
      dummy.position.set(p.x, y, p.z);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    g.add(trunks, crowns);
    const center = loc.toLocal(cluster.lon, cluster.lat);
    return { obj: g, x: center.x, z: center.z };
  });
}

/* -------------------------------------------------------------------------- */
/*  Public Loader                                                             */
/* -------------------------------------------------------------------------- */

export async function loadGoaMonuments3D(
  places: GoaPlace[],
  getElevationM?: (lat: number, lon: number) => number,
): Promise<GoaMonumentsController> {
  const loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const group = new THREE.Group();
  group.name = 'goa-monuments-3d';

  const loader = new THREE.TextureLoader();
  const loadedTexs: THREE.Texture[] = [];

  // Procedural canvas maps
  const stainedGlassTex = makeStainedGlassTex();
  const waterfallTexA = makeWaterfallTex();
  const waterfallTexB = makeWaterfallTex();
  waterfallTexB.offset.x = 0.37;
  const mistTex = makeMistTex();
  const beamTex = makeBeamTex();
  const wakeTex = makeWakeTex();
  const palmFrondTex = makePalmFrondTex();
  const deckWindowTex = makeDeckWindowTex();
  deckWindowTex.repeat.set(3, 1);
  loadedTexs.push(stainedGlassTex, waterfallTexA, waterfallTexB, mistTex, beamTex, wakeTex, palmFrondTex, deckWindowTex);

  const m: MonumentMaterials = {
    laterite: new THREE.MeshStandardMaterial({ color: 0xe6b5a0, roughness: 0.92, metalness: 0.03 }),
    lateriteDark: new THREE.MeshStandardMaterial({ color: 0xa6735d, roughness: 0.95, metalness: 0.03 }),
    whitewash: new THREE.MeshStandardMaterial({ color: 0xfdfcf8, roughness: 0.78, metalness: 0.02 }),
    whitewashWarm: new THREE.MeshStandardMaterial({ color: 0xf6efe0, roughness: 0.8, metalness: 0.02 }),
    terracotta: new THREE.MeshStandardMaterial({ color: 0xd99272, roughness: 0.84, metalness: 0.04 }),
    goanBlue: new THREE.MeshStandardMaterial({ color: 0x3a6ea5, roughness: 0.62, metalness: 0.06 }),
    basalt: new THREE.MeshStandardMaterial({ color: 0x676d75, roughness: 0.9, metalness: 0.06 }),
    basaltDark: new THREE.MeshStandardMaterial({ color: 0x3c4147, roughness: 0.94, metalness: 0.05 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xcbd2d9, roughness: 0.82, metalness: 0.05 }),
    stonePaver: new THREE.MeshStandardMaterial({ color: 0xb9b4a8, roughness: 0.88, metalness: 0.03 }),
    teak: new THREE.MeshStandardMaterial({ color: 0x452b1c, roughness: 0.76, metalness: 0.05 }),
    recessDark: new THREE.MeshStandardMaterial({ color: 0x1a1f28, roughness: 0.92, metalness: 0.02 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xf0ae2a, metalness: 0.92, roughness: 0.22 }),
    bronze: new THREE.MeshStandardMaterial({ color: 0xa67a3c, metalness: 0.86, roughness: 0.34 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x262d36, metalness: 0.82, roughness: 0.36 }),
    copper: new THREE.MeshStandardMaterial({ color: 0x2d453d, metalness: 0.72, roughness: 0.42 }),
    mossyRock: new THREE.MeshStandardMaterial({ color: 0x3c5234, roughness: 0.95, metalness: 0.02 }),
    stainedGlass: new THREE.MeshStandardMaterial({
      map: stainedGlassTex,
      emissive: 0x804c18,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.15,
    }),
    lanternGlass: new THREE.MeshPhysicalMaterial({
      color: 0xfff8dc,
      emissive: 0xffd275,
      emissiveIntensity: 2.2,
      roughness: 0.08,
      metalness: 0.22,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.88,
    }),
    lampGlow: new THREE.MeshStandardMaterial({
      color: 0xfff7d4,
      emissive: 0xffc864,
      emissiveIntensity: 1.9,
      roughness: 0.25,
    }),
    boatCabinGlow: new THREE.MeshStandardMaterial({
      map: deckWindowTex,
      color: 0xfff6dd,
      emissive: 0xffbe54,
      emissiveMap: deckWindowTex,
      emissiveIntensity: 1.7,
      roughness: 0.18,
      metalness: 0.35,
    }),
    festoonGlow: new THREE.MeshStandardMaterial({
      color: 0xfff5d0,
      emissive: 0xffcb66,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
    navyHull: new THREE.MeshStandardMaterial({ color: 0x162b47, roughness: 0.48, metalness: 0.22 }),
    crimsonHull: new THREE.MeshStandardMaterial({ color: 0x871d2c, roughness: 0.46, metalness: 0.2 }),
    tealStripe: new THREE.MeshStandardMaterial({ color: 0x1c6f82, roughness: 0.48, metalness: 0.18 }),
    navRed: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2211, emissiveIntensity: 2.4, roughness: 0.2 }),
    navGreen: new THREE.MeshStandardMaterial({ color: 0x34c759, emissive: 0x12d645, emissiveIntensity: 2.4, roughness: 0.2 }),
    navWhite: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeef6ff, emissiveIntensity: 2.2, roughness: 0.2 }),
    palmBark: new THREE.MeshStandardMaterial({ color: 0x6f5742, roughness: 0.94, metalness: 0.02 }),
    palmFrond: new THREE.MeshStandardMaterial({
      map: palmFrondTex,
      alphaTest: 0.42,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
    deckWhite: new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.56, metalness: 0.08 }),
    redDaymark: new THREE.MeshStandardMaterial({ color: 0xb93829, roughness: 0.65, metalness: 0.04 }),
    sculptWhite: new THREE.MeshStandardMaterial({ color: 0xf0ece2, roughness: 0.7, metalness: 0.05 }),
    beamMat: new THREE.MeshBasicMaterial({
      map: beamTex,
      color: 0xffe9a0,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    beamMatSecondary: new THREE.MeshBasicMaterial({
      map: beamTex,
      color: 0xfff0be,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    waterCurtainA: new THREE.MeshBasicMaterial({
      map: waterfallTexA,
      color: 0xf2fbff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    waterCurtainB: new THREE.MeshBasicMaterial({
      map: waterfallTexB,
      color: 0xdff3ff,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    mistMat: new THREE.MeshBasicMaterial({
      map: mistTex,
      color: 0xe6f6ff,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    wakeMat: new THREE.MeshBasicMaterial({
      map: wakeTex,
      color: 0xeaf7ff,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  };

  // Load real CC0 Poly Haven PBR textures asynchronously (zero blocking, instant tinted fallback!)
  loadPbrTextures(loader, 'laterite', m.laterite, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'laterite', m.lateriteDark, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'plaster', m.whitewash, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'plaster', m.whitewashWarm, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'terracotta', m.terracotta, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'concrete', m.concrete, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'concrete', m.basalt, loadedTexs, 1, 1);
  loadPbrTextures(loader, 'concrete', m.stonePaver, loadedTexs, 1, 1);

  // Fetch verified OSM coordinates from /data/goa-heritage.json
  let heritage: HeritageEntry[] = [];
  try {
    const res = await fetch('/data/goa-heritage.json');
    if (res.ok) heritage = await res.json();
  } catch (err) {
    console.warn('Could not load /data/goa-heritage.json:', err);
  }

  const findCoords = (query: string): { lat: number; lon: number } | null => {
    const low = query.toLowerCase();
    const h = heritage.find((e) => e.name.toLowerCase().includes(low));
    if (h) return { lat: h.lat, lon: h.lon };
    const p = places.find((e) => e.name.toLowerCase().includes(low));
    if (p) return { lat: p.lat, lon: p.lon };
    return null;
  };

  const sampleGroundY = (lat: number, lon: number, fallback: number): number => {
    return getElevationM ? Math.max(0, getElevationM(lat, lon) - 0.35) : fallback;
  };

  const zones: MonumentZone[] = [];
  const registerZone = (
    obj: THREE.Object3D,
    x: number,
    z: number,
    showR: number,
    hideR: number,
    minZoom: number,
    hideZoom: number,
  ): MonumentZone => {
    const zEntry: MonumentZone = { obj, x, z, showR, hideR, minZoom, hideZoom, active: true };
    zones.push(zEntry);
    return zEntry;
  };

  const lighthouseBeams: THREE.Object3D[] = [];
  const mooredVessels: Array<MooredVessel & { zone: MonumentZone }> = [];
  const cruisingVessels: Array<CruisingVessel & { zone: MonumentZone }> = [];
  let mistPuffs: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> = [];
  let aguadaZone: MonumentZone | null = null;
  let dudhsagarZone: MonumentZone | null = null;

  // 1. Our Lady of the Immaculate Conception Church, Panaji (facing West toward Church Square!)
  const icCoords = findCoords('Immaculate Conception') ?? { lat: 15.498545, lon: 73.829736 };
  {
    const p = loc.toLocal(icCoords.lon, icCoords.lat);
    const church = buildImmaculateConceptionChurch(m);
    church.position.set(p.x, sampleGroundY(icCoords.lat, icCoords.lon, 6.0), p.z);
    church.rotation.y = -Math.PI / 2;
    group.add(church);
    registerZone(church, p.x, p.z, 14000, 16000, 10.6, 9.9);
  }

  // 2. Fort Aguada & Authentic 1864 Old Lighthouse (+ 1976 Active Lighthouse!)
  const aguadaCoords = findCoords('Fort Aguada');
  if (aguadaCoords) {
    const p = loc.toLocal(aguadaCoords.lon, aguadaCoords.lat);
    const oldLhC = findCoords('Aguada Old Lighthouse');
    const newLhC = findCoords('Aguada Lighthouse (1976)');
    const oldP = oldLhC ? loc.toLocal(oldLhC.lon, oldLhC.lat) : { x: p.x + 7.3, z: p.z - 32.3 };
    const newP = newLhC ? loc.toLocal(newLhC.lon, newLhC.lat) : null;
    const fort = buildFortAguada(
      m,
      { dx: oldP.x - p.x, dz: oldP.z - p.z },
      newP ? { dx: newP.x - p.x, dz: newP.z - p.z } : null,
    );
    fort.position.set(p.x, sampleGroundY(aguadaCoords.lat, aguadaCoords.lon, 40), p.z);
    group.add(fort);
    aguadaZone = registerZone(fort, p.x, p.z, 14000, 16000, 10.4, 9.7);
    const b1 = fort.getObjectByName('lighthouse-beam-1864');
    const b2 = fort.getObjectByName('lighthouse-beam-1976');
    if (b1) lighthouseBeams.push(b1);
    if (b2) lighthouseBeams.push(b2);
  }

  // 3. Basilica of Bom Jesus (Old Goa, facing West across lawn!)
  const bomCoords = findCoords('Basilica of Bom Jesus');
  if (bomCoords) {
    const p = loc.toLocal(bomCoords.lon, bomCoords.lat);
    const basilica = buildBasilicaBomJesus(m);
    basilica.position.set(p.x, sampleGroundY(bomCoords.lat, bomCoords.lon, 18), p.z);
    basilica.rotation.y = -Math.PI / 2;
    group.add(basilica);
    registerZone(basilica, p.x, p.z, 14000, 16000, 10.5, 9.8);
  }

  // 4. Se Cathedral (Old Goa, facing East toward Terreiro de Sabaio square!)
  const seCoords = findCoords('Se Cathedral');
  if (seCoords) {
    const p = loc.toLocal(seCoords.lon, seCoords.lat);
    const cathedral = buildSeCathedral(m);
    cathedral.position.set(p.x, sampleGroundY(seCoords.lat, seCoords.lon, 18), p.z);
    cathedral.rotation.y = Math.PI / 2;
    group.add(cathedral);
    registerZone(cathedral, p.x, p.z, 14000, 16000, 10.5, 9.8);
  }

  // 5. Reis Magos Fort, Cabo de Rama Fort & Terekhol Fort
  const reisCoords = findCoords('Reis Magos Fort');
  if (reisCoords) {
    const p = loc.toLocal(reisCoords.lon, reisCoords.lat);
    const reis = buildDetailedGoanFort('reis-magos-fort', m, {
      sides: 6,
      radius: 26,
      wallH: 8.2,
      skirtH: 14,
      scale: 1.0,
      hasLowerTerrace: true,
    });
    reis.position.set(p.x, sampleGroundY(reisCoords.lat, reisCoords.lon, 8), p.z);
    reis.rotation.y = Math.PI; // lower terrace facing south toward Mandovi!
    group.add(reis);
    registerZone(reis, p.x, p.z, 14000, 16000, 10.5, 9.8);
  }

  const caboCoords = findCoords('Cabo de Rama Fort');
  if (caboCoords) {
    const p = loc.toLocal(caboCoords.lon, caboCoords.lat);
    const cabo = buildDetailedGoanFort('cabo-de-rama-fort', m, {
      sides: 6,
      radius: 30,
      wallH: 8.6,
      skirtH: 22,
      scale: 1.18,
    });
    cabo.position.set(p.x, sampleGroundY(caboCoords.lat, caboCoords.lon, 32), p.z);
    group.add(cabo);
    registerZone(cabo, p.x, p.z, 12000, 14000, 10.4, 9.7);
  }

  const terekholCoords = findCoords('Terekhol Fort');
  if (terekholCoords) {
    const p = loc.toLocal(terekholCoords.lon, terekholCoords.lat);
    const terekhol = buildDetailedGoanFort('terekhol-fort', m, {
      sides: 4,
      radius: 22,
      wallH: 7.6,
      skirtH: 16,
      scale: 0.95,
    });
    terekhol.position.set(p.x, sampleGroundY(terekholCoords.lat, terekholCoords.lon, 24), p.z);
    group.add(terekhol);
    registerZone(terekhol, p.x, p.z, 12000, 14000, 10.4, 9.7);
  }

  // 6. Dona Paula Viewpoint Jetty & Pavilion
  const dpJetty = findCoords('Dona Paula Jetty') ?? findCoords('Dona Paula Pier');
  const dpView = findCoords('Dona Paula Viewpoint');
  if (dpJetty) {
    const p0 = loc.toLocal(dpJetty.lon, dpJetty.lat);
    let rotY = -2.5;
    let lenM = 74;
    if (dpView) {
      const p1 = loc.toLocal(dpView.lon, dpView.lat);
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      rotY = Math.atan2(dx, dz);
      lenM = Math.max(58, Math.hypot(dx, dz));
    }
    const jetty = buildDonaPaulaJetty(m, lenM);
    jetty.position.set(p0.x, 0.0, p0.z);
    jetty.rotation.y = rotY;
    group.add(jetty);
    registerZone(jetty, p0.x, p0.z, 12000, 14000, 10.6, 9.9);
  }

  // 7. Dudhsagar Falls (4-tier basalt cliffs + 7-arch railway viaduct!)
  const dudhCoords = findCoords('Dudhsagar Falls');
  if (dudhCoords) {
    const p = loc.toLocal(dudhCoords.lon, dudhCoords.lat);
    const { group: fallsGroup, mistPuffs: puffs } = buildDudhsagarFalls(m);
    fallsGroup.position.set(p.x, sampleGroundY(dudhCoords.lat, dudhCoords.lon, 190), p.z);
    fallsGroup.rotation.y = -Math.PI / 2; // face West down Mandovi gorge!
    group.add(fallsGroup);
    dudhsagarZone = registerZone(fallsGroup, p.x, p.z, 16000, 18500, 10.0, 9.3);
    mistPuffs = puffs;
  }

  // 8. Mandovi River Casino Ships (Big Daddy & Deltin Royale) & Cruising Sunset Boats with Wake!
  const mooredSpecs: Array<{
    lat: number;
    lon: number;
    rotY: number;
    length: number;
    beam: number;
    decks: number;
    stripe: THREE.Material;
    accent: THREE.Material;
    phase: number;
  }> = [
    { lat: 15.5017, lon: 73.8316, rotY: 1.54, length: 68, beam: 20, decks: 4, stripe: m.navyHull, accent: m.gold, phase: 0.4 },
    { lat: 15.5025, lon: 73.8341, rotY: 1.58, length: 60, beam: 16, decks: 3, stripe: m.crimsonHull, accent: m.gold, phase: 1.9 },
  ];
  for (const s of mooredSpecs) {
    const p = loc.toLocal(s.lon, s.lat);
    const vessel = buildMandoviVessel(m, {
      length: s.length,
      beam: s.beam,
      decks: s.decks,
      stripeMat: s.stripe,
      accentMat: s.accent,
      isCasino: true,
    });
    vessel.position.set(p.x, 0.25, p.z);
    vessel.rotation.y = s.rotY;
    group.add(vessel);
    const zone = registerZone(vessel, p.x, p.z, 9000, 11000, 11.0, 10.2);
    mooredVessels.push({ group: vessel, baseY: 0.25, phase: s.phase, zone });
  }

  const cruiseSpecs: Array<{
    lat0: number;
    lon0: number;
    lat1: number;
    lon1: number;
    length: number;
    beam: number;
    decks: number;
    stripe: THREE.Material;
    accent: THREE.Material;
    speed: number;
    phase: number;
  }> = [
    { lat0: 15.5032, lon0: 73.8280, lat1: 15.5015, lon1: 73.8408, length: 34, beam: 9.8, decks: 2, stripe: m.tealStripe, accent: m.gold, speed: 0.015, phase: 0.1 },
    { lat0: 15.5048, lon0: 73.8394, lat1: 15.5041, lon1: 73.8218, length: 29, beam: 8.6, decks: 2, stripe: m.crimsonHull, accent: m.deckWhite, speed: 0.019, phase: 0.65 },
  ];
  for (const c of cruiseSpecs) {
    const p0 = loc.toLocal(c.lon0, c.lat0);
    const p1 = loc.toLocal(c.lon1, c.lat1);
    const vessel = buildMandoviVessel(m, {
      length: c.length,
      beam: c.beam,
      decks: c.decks,
      stripeMat: c.stripe,
      accentMat: c.accent,
      isCasino: false,
      hasFestoon: true,
    });
    // Tapered V-wake foam ribbon trailing behind stern (-Z local)
    const wakeMesh = new THREE.Mesh(new THREE.PlaneGeometry(c.beam * 2.1, c.length * 1.45), m.wakeMat);
    wakeMesh.rotation.x = -Math.PI / 2;
    wakeMesh.position.set(0, 0.08, -(c.length * 0.5 + c.length * 0.72));
    vessel.add(wakeMesh);

    vessel.position.set(p0.x, 0.22, p0.z);
    group.add(vessel);
    const zone = registerZone(
      vessel,
      (p0.x + p1.x) * 0.5,
      (p0.z + p1.z) * 0.5,
      9000,
      11000,
      11.0,
      10.2,
    );
    cruisingVessels.push({
      group: vessel,
      x0: p0.x,
      z0: p0.z,
      x1: p1.x,
      z1: p1.z,
      speed: c.speed,
      phase: c.phase,
      wakeMeshes: [wakeMesh],
      zone,
    });
  }

  // 9. Lightweight curated Coastal Coconut Palms split per locale (6 km culling!)
  const palmClusters = buildCuratedCoconutPalms(m, loc, getElevationM);
  for (const pc of palmClusters) {
    group.add(pc.obj);
    registerZone(pc.obj, pc.x, pc.z, 6000, 7500, 11.6, 10.8);
  }

  // Disable frustum culling for MapLibre's custom Mercator projectionMatrix
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh || (o as THREE.InstancedMesh).isInstancedMesh) {
      o.frustumCulled = false;
    }
  });

  const applyTodLighting = (tod: TimeOfDay) => {
    const isNight = tod === 'night';
    const isSunset = tod === 'sunset';
    const isDawn = tod === 'dawn';

    m.boatCabinGlow.emissiveIntensity = isNight ? 2.8 : isSunset ? 1.95 : isDawn ? 1.3 : 0.3;
    m.festoonGlow.emissiveIntensity = isNight ? 3.2 : isSunset ? 2.3 : isDawn ? 1.5 : 0.25;
    m.lampGlow.emissiveIntensity = isNight ? 3.0 : isSunset ? 2.2 : isDawn ? 1.4 : 0.25;
    m.lanternGlass.emissiveIntensity = isNight ? 3.4 : isSunset ? 2.4 : isDawn ? 1.6 : 0.4;
    m.stainedGlass.emissiveIntensity = isNight ? 1.15 : isSunset ? 0.65 : isDawn ? 0.45 : 0.2;

    const beamOp = isNight ? 0.3 : isSunset ? 0.18 : isDawn ? 0.14 : 0.0;
    m.beamMat.opacity = beamOp;
    m.beamMatSecondary.opacity = beamOp * 1.05;

    const navInt = isNight ? 3.0 : isSunset ? 2.3 : isDawn ? 1.6 : 0.6;
    m.navRed.emissiveIntensity = navInt;
    m.navGreen.emissiveIntensity = navInt;
    m.navWhite.emissiveIntensity = navInt;
  };

  let riverVesselsVisible = true;
  const setRiverVesselsVisible = (visible: boolean) => {
    riverVesselsVisible = visible;
    for (const mv of mooredVessels) mv.group.visible = visible && mv.zone.active;
    for (const cv of cruisingVessels) cv.group.visible = visible && cv.zone.active;
  };

  let lastTod: TimeOfDay | null = null;
  const update = (
    elapsed: number,
    tod: TimeOfDay,
    camX?: number,
    camZ?: number,
    camZoom?: number,
  ) => {
    const hasCam =
      typeof camX === 'number' &&
      Number.isFinite(camX) &&
      typeof camZ === 'number' &&
      Number.isFinite(camZ);
    const hasZoom = typeof camZoom === 'number' && Number.isFinite(camZoom);

    let anyActive = false;
    for (const z of zones) {
      if (hasCam) {
        const dist = Math.hypot(camX - z.x, camZ - z.z);
        const canShow = dist <= z.showR && (!hasZoom || camZoom >= z.minZoom);
        const shouldHide = dist > z.hideR || (hasZoom && camZoom < z.hideZoom);
        if (z.active && shouldHide) z.active = false;
        else if (!z.active && canShow) z.active = true;
      } else if (hasZoom) {
        if (z.active && camZoom < z.hideZoom) z.active = false;
        else if (!z.active && camZoom >= z.minZoom) z.active = true;
      } else {
        z.active = true;
      }
      z.obj.visible = z.active;
      if (z.active) anyActive = true;
    }

    if (!riverVesselsVisible) {
      for (const mv of mooredVessels) mv.group.visible = false;
      for (const cv of cruisingVessels) cv.group.visible = false;
    }

    if (!anyActive) return;

    // Dual-speed waterfall parallax scroll & mist only when Dudhsagar is visible
    if (dudhsagarZone?.active) {
      waterfallTexA.offset.y = -(elapsed * 0.42) % 1;
      waterfallTexB.offset.y = -(elapsed * 0.28) % 1;
      for (const puff of mistPuffs) {
        puff.mesh.position.y = puff.baseY + Math.sin(elapsed * 0.55 + puff.phase) * 4.5;
        puff.mesh.scale.setScalar(0.95 + Math.sin(elapsed * 0.4 + puff.phase) * 0.09);
      }
    }

    // Rotating volumetric lighthouse beams only when Fort Aguada is visible
    if (aguadaZone?.active) {
      for (let i = 0; i < lighthouseBeams.length; i++) {
        lighthouseBeams[i].rotation.y = elapsed * (i === 0 ? 0.68 : -0.82);
        lighthouseBeams[i].visible = tod !== 'noon';
      }
    }

    // Gentle wave roll & bob on visible moored casino ships
    if (riverVesselsVisible) {
      for (const mv of mooredVessels) {
        if (!mv.zone.active) continue;
        mv.group.rotation.z = Math.sin(elapsed * 0.78 + mv.phase) * 0.022;
        mv.group.position.y = mv.baseY + Math.sin(elapsed * 1.05 + mv.phase) * 0.16;
      }

      // Smooth cruising sunset vessels & wake scroll only when visible
      let anyCruisingVisible = false;
      for (const cv of cruisingVessels) {
        if (!cv.zone.active) continue;
        anyCruisingVisible = true;
        const cycle = (elapsed * cv.speed + cv.phase) % 2;
        const forward = cycle <= 1;
        const u = forward ? cycle : 2 - cycle;
        const x = cv.x0 + (cv.x1 - cv.x0) * u;
        const z = cv.z0 + (cv.z1 - cv.z0) * u;
        cv.group.position.set(x, 0.22 + Math.sin(elapsed * 1.3 + cv.phase) * 0.14, z);
        const dx = forward ? cv.x1 - cv.x0 : cv.x0 - cv.x1;
        const dz = forward ? cv.z1 - cv.z0 : cv.z0 - cv.z1;
        cv.group.rotation.y = Math.atan2(dx, dz);
        cv.group.rotation.z = Math.sin(elapsed * 1.15 + cv.phase) * 0.022;
        for (const wm of cv.wakeMeshes) {
          wm.scale.x = 0.94 + Math.sin(elapsed * 2.2 + cv.phase) * 0.07;
        }
      }
      if (anyCruisingVisible) {
        wakeTex.offset.y = (elapsed * 0.55) % 1;
      }
    }

    if (tod !== lastTod) {
      lastTod = tod;
      applyTodLighting(tod);
    }
  };

  const dispose = () => {
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        if (mesh.geometry && !seenGeo.has(mesh.geometry)) {
          seenGeo.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (mat && !seenMat.has(mat)) {
            seenMat.add(mat);
            mat.dispose();
          }
        }
      }
    });
    for (const tex of loadedTexs) tex.dispose();
  };

  applyTodLighting('sunset');
  return { group, setRiverVesselsVisible, update, dispose };
}
