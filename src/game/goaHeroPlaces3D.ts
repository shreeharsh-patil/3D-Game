import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import type { TimeOfDay } from '../types/goa';

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

export interface GoaHeroPlacesController {
  group: THREE.Group;
  getPlaceSearchEntries: () => Array<{ name: string; lat: number; lon: number; zoom: number }>;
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
/*  Coordinate System (exact match to goaMonuments3D / goaDistricts3D)        */
/* -------------------------------------------------------------------------- */

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const MAX_BUILDS_PER_FRAME = 2;
const M_PER_DEG_LAT = 110650;
const M_PER_DEG_LON = 107271.9;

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

function hashSeed(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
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

interface ArchHoleSpec {
  cx: number;
  bottomY: number;
  w: number;
  h: number;
  pointed?: boolean;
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
      hole.quadraticCurveTo(a.cx - r * 0.62, a.bottomY + a.h * 0.96, a.cx, a.bottomY + a.h);
      hole.quadraticCurveTo(a.cx + r * 0.62, a.bottomY + a.h * 0.96, a.cx + r, springY);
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
    bevelSize: bevel * 0.65,
    bevelSegments: bevel > 0 ? 1 : 0,
    curveSegments: 12,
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
  s.bezierCurveTo(hw * 0.95, h * 0.28, hw * 0.66, h * 0.16, hw * 0.54, h * 0.5);
  s.bezierCurveTo(hw * 0.44, h * 0.72, hw * 0.28, h * 0.68, hw * 0.2, h * 0.86);
  s.quadraticCurveTo(0, h * 1.12, -hw * 0.2, h * 0.86);
  s.bezierCurveTo(-hw * 0.28, h * 0.68, -hw * 0.44, h * 0.72, -hw * 0.54, h * 0.5);
  s.bezierCurveTo(-hw * 0.66, h * 0.16, -hw * 0.95, h * 0.28, -hw, 0);
  s.closePath();
  return extrudeCentered(s, depth, 0.1, tileM);
}

function makeTrianglePedimentGeo(w: number, h: number, depth: number, tileM = 0): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w * 0.5, 0);
  s.lineTo(w * 0.5, 0);
  s.lineTo(0, h);
  s.closePath();
  return extrudeCentered(s, depth, 0.08, tileM);
}

function boxMesh(w: number, h: number, d: number, mat: THREE.Material, tileM = 0): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (tileM > 0) applyBoxUVs(geo, tileM);
  return new THREE.Mesh(geo, mat);
}

function cylMesh(
  rt: number,
  rb: number,
  h: number,
  seg: number,
  mat: THREE.Material,
  tileM = 0,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (tileM > 0) applyBoxUVs(geo, tileM);
  return new THREE.Mesh(geo, mat);
}

function hipRoofMesh(w: number, d: number, h: number, mat: THREE.Material, tileM = 3.2): THREE.Mesh {
  // Pyramid-based hipped roof scaled to rectangle, with crisp ridge
  const ridge = Math.max(0.2, w - d);
  const hw = w * 0.5;
  const hd = d * 0.5;
  const hr = w >= d ? ridge * 0.5 : 0;
  const hz = w < d ? Math.max(0.1, (d - w) * 0.5) : 0;
  const verts = new Float32Array([
    // Front (+Z)
    -hw, 0, hd,  hw, 0, hd,  hr, h, hz,
    -hw, 0, hd,  hr, h, hz,  -hr, h, hz,
    // Back (-Z)
    hw, 0, -hd,  -hw, 0, -hd,  -hr, h, -hz,
    hw, 0, -hd,  -hr, h, -hz,  hr, h, -hz,
    // Left (-X)
    -hw, 0, -hd,  -hw, 0, hd,  -hr, h, hz,
    -hw, 0, -hd,  -hr, h, hz,  -hr, h, -hz,
    // Right (+X)
    hw, 0, hd,  hw, 0, -hd,  hr, h, -hz,
    hw, 0, hd,  hr, h, -hz,  hr, h, hz,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  applyBoxUVs(geo, tileM);
  return new THREE.Mesh(geo, mat);
}

function makeCross(h: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const t = Math.max(0.11, h * 0.11);
  const plinth = boxMesh(t * 2.4, t * 1.4, t * 2.4, mat);
  plinth.position.y = t * 0.7;
  const stem = boxMesh(t, h, t, mat);
  stem.position.y = h * 0.5;
  const arm = boxMesh(h * 0.58, t * 0.88, t * 0.9, mat);
  arm.position.y = h * 0.72;
  g.add(plinth, stem, arm);
  return g;
}

function makeUrnFinial(scale: number, mat: THREE.Material): THREE.Mesh {
  const pts = [
    new THREE.Vector2(0.02, 0),
    new THREE.Vector2(0.3 * scale, 0),
    new THREE.Vector2(0.16 * scale, 0.24 * scale),
    new THREE.Vector2(0.34 * scale, 0.56 * scale),
    new THREE.Vector2(0.28 * scale, 0.88 * scale),
    new THREE.Vector2(0.12 * scale, 1.06 * scale),
    new THREE.Vector2(0.2 * scale, 1.24 * scale),
    new THREE.Vector2(0.01, 1.48 * scale),
  ];
  return new THREE.Mesh(new THREE.LatheGeometry(pts, 10), mat);
}

function makeKalasha(scale: number, mat: THREE.Material): THREE.Mesh {
  const pts = [
    new THREE.Vector2(0.02, 0),
    new THREE.Vector2(0.42 * scale, 0),
    new THREE.Vector2(0.26 * scale, 0.25 * scale),
    new THREE.Vector2(0.48 * scale, 0.62 * scale),
    new THREE.Vector2(0.34 * scale, 0.96 * scale),
    new THREE.Vector2(0.18 * scale, 1.15 * scale),
    new THREE.Vector2(0.24 * scale, 1.38 * scale),
    new THREE.Vector2(0.11 * scale, 1.72 * scale),
    new THREE.Vector2(0.01, 2.2 * scale),
  ];
  return new THREE.Mesh(new THREE.LatheGeometry(pts, 12), mat);
}

function makeHangingBell(r: number, h: number, bellMat: THREE.Material, woodMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const pts = [
    new THREE.Vector2(r, 0),
    new THREE.Vector2(r * 0.82, h * 0.22),
    new THREE.Vector2(r * 0.56, h * 0.56),
    new THREE.Vector2(r * 0.42, h * 0.85),
    new THREE.Vector2(r * 0.16, h),
    new THREE.Vector2(0.01, h * 1.04),
  ];
  const bell = new THREE.Mesh(new THREE.LatheGeometry(pts, 10), bellMat);
  bell.position.y = -h * 1.1;
  const yoke = boxMesh(r * 2.2, r * 0.34, r * 0.46, woodMat);
  yoke.position.y = -h * 0.08;
  g.add(bell, yoke);
  return g;
}

function makeCupolaDome(radius: number, height: number, mat: THREE.Material, seg = 16): THREE.Mesh {
  const pts: THREE.Vector2[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * (Math.PI * 0.5);
    pts.push(new THREE.Vector2(Math.max(0.01, Math.cos(ang) * radius), Math.sin(ang) * height));
  }
  return new THREE.Mesh(new THREE.LatheGeometry(pts, seg), mat);
}

function makeShikharaDome(radius: number, height: number, mat: THREE.Material): THREE.Mesh {
  // Subtle bulbous Goan lotus dome silhouette
  const pts = [
    new THREE.Vector2(radius * 0.92, 0),
    new THREE.Vector2(radius * 1.04, height * 0.24),
    new THREE.Vector2(radius * 0.98, height * 0.48),
    new THREE.Vector2(radius * 0.72, height * 0.74),
    new THREE.Vector2(radius * 0.36, height * 0.91),
    new THREE.Vector2(0.02, height),
  ];
  return new THREE.Mesh(new THREE.LatheGeometry(pts, 14), mat);
}

function makeDeepstambh(
  tiers: number,
  baseRadius: number,
  totalHeight: number,
  m: HeroMaterials,
): THREE.Group {
  const g = new THREE.Group();
  const base = cylMesh(baseRadius * 1.25, baseRadius * 1.4, 1.3, 8, m.laterite, 3.0);
  base.position.y = 0.65;
  g.add(base);
  const tierH = (totalHeight - 1.3) / tiers;
  for (let i = 0; i < tiers; i++) {
    const f = i / Math.max(1, tiers - 1);
    const rBot = baseRadius * (1.0 - f * 0.38);
    const rTop = baseRadius * (0.94 - f * 0.38);
    const y0 = 1.3 + i * tierH;
    const shaft = cylMesh(rTop, rBot, tierH * 0.84, 8, i % 2 === 0 ? m.limewash : m.limewashWarm, 4.0);
    shaft.position.y = y0 + tierH * 0.42;
    const ledge = cylMesh(rTop * 1.18, rBot * 1.08, tierH * 0.18, 8, m.saffronPlaster, 3.0);
    ledge.position.y = y0 + tierH * 0.88;
    g.add(shaft, ledge);
    // Oil-lamp diya niches around each octagonal tier
    const lamps = 8;
    for (let k = 0; k < lamps; k++) {
      const a = (k / lamps) * Math.PI * 2 + Math.PI / 8;
      const lr = rTop * 1.15;
      const diya = new THREE.Mesh(new THREE.SphereGeometry(0.11, 5, 4), m.lampWarm);
      diya.position.set(Math.cos(a) * lr, y0 + tierH * 0.99, Math.sin(a) * lr);
      g.add(diya);
    }
  }
  const cap = makeShikharaDome(baseRadius * 0.56, 1.8, m.limewash);
  cap.position.y = totalHeight;
  const finial = makeKalasha(0.55, m.gold);
  finial.position.y = totalHeight + 1.75;
  g.add(cap, finial);
  return g;
}

function makePalmTree(height: number, leanRad: number, seed: number, m: HeroMaterials): THREE.Group {
  const g = new THREE.Group();
  const segs = 4;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < segs; i++) {
    const sh = height / segs;
    const t = i / segs;
    const seg = cylMesh(0.16 - t * 0.04, 0.21 - t * 0.04, sh * 1.08, 6, m.wood);
    const tilt = leanRad * (0.4 + t * 0.9);
    seg.position.set(cx + Math.sin(tilt) * sh * 0.5, cy + Math.cos(tilt) * sh * 0.5, 0);
    seg.rotation.z = -tilt;
    g.add(seg);
    cx += Math.sin(tilt) * sh;
    cy += Math.cos(tilt) * sh;
  }
  const crown = new THREE.Group();
  crown.position.set(cx, cy, 0);
  const fronds = 7;
  for (let k = 0; k < fronds; k++) {
    const yaw = (k / fronds) * Math.PI * 2 + hashSeed(seed + k) * 0.35;
    const pitch = 0.28 + hashSeed(seed + k * 7) * 0.42;
    const f = boxMesh(0.42, 0.06, 2.7 + hashSeed(seed + k * 3) * 0.6, k % 2 === 0 ? m.foliageGreen : m.foliageDark);
    const holder = new THREE.Group();
    holder.rotation.y = yaw;
    f.position.set(0, -0.18, 1.35);
    f.rotation.x = pitch;
    holder.add(f);
    crown.add(holder);
  }
  g.add(crown);
  return g;
}

function makeRainTree(scale: number, m: HeroMaterials): THREE.Group {
  const g = new THREE.Group();
  const trunk = cylMesh(0.32 * scale, 0.48 * scale, 3.6 * scale, 7, m.wood);
  trunk.position.y = 1.8 * scale;
  const canopyA = new THREE.Mesh(new THREE.SphereGeometry(3.4 * scale, 9, 6), m.foliageDark);
  canopyA.scale.set(1.35, 0.55, 1.25);
  canopyA.position.y = 4.4 * scale;
  const canopyB = new THREE.Mesh(new THREE.SphereGeometry(2.5 * scale, 8, 5), m.foliageGreen);
  canopyB.scale.set(1.25, 0.52, 1.2);
  canopyB.position.set(1.1 * scale, 4.9 * scale, 0.6 * scale);
  g.add(trunk, canopyA, canopyB);
  return g;
}

function makeLanternPost(height: number, m: HeroMaterials): THREE.Group {
  const g = new THREE.Group();
  const pole = cylMesh(0.06, 0.1, height, 6, m.iron);
  pole.position.y = height * 0.5;
  const globe = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), m.lampWarm);
  globe.position.y = height + 0.16;
  const cap = cylMesh(0.03, 0.24, 0.16, 6, m.iron);
  cap.position.y = height + 0.34;
  g.add(pole, globe, cap);
  return g;
}

function makeFestoonString(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  sag: number,
  bulbCount: number,
  m: HeroMaterials,
): THREE.Group {
  const g = new THREE.Group();
  const mid = new THREE.Vector3().lerpVectors(p0, p1, 0.5);
  mid.y -= sag;
  const curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
  const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.025, 4, false), m.iron);
  g.add(wire);
  for (let i = 1; i <= bulbCount; i++) {
    const t = i / (bulbCount + 1);
    const pos = curve.getPoint(t);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 5, 4), m.festoonGlow);
    bulb.position.copy(pos);
    bulb.position.y -= 0.08;
    g.add(bulb);
  }
  return g;
}

function addRetainingSkirt(
  group: THREE.Group,
  w: number,
  d: number,
  skirtH: number,
  mat: THREE.Material,
  tileM = 3.5,
): void {
  const h = Math.max(4.5, skirtH);
  const skirt = boxMesh(w, h, d, mat, tileM);
  skirt.position.y = -h * 0.5;
  group.add(skirt);
}

/* -------------------------------------------------------------------------- */
/*  Shared Material Library (Realistic PBR vs Vector Matte Silhouette)        */
/* -------------------------------------------------------------------------- */

interface TexturedMatEntry {
  mat: THREE.MeshStandardMaterial;
  prefix: 'laterite' | 'plaster' | 'terracotta' | 'concrete' | 'wood' | 'paving' | 'sand';
  realColor: number;
  vecColor: number;
  realRoughness: number;
  realMetalness: number;
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}

interface HeroMaterials {
  laterite: THREE.MeshStandardMaterial;
  lateriteDark: THREE.MeshStandardMaterial;
  limewash: THREE.MeshStandardMaterial;
  limewashWarm: THREE.MeshStandardMaterial;
  ochrePlaster: THREE.MeshStandardMaterial;
  saffronPlaster: THREE.MeshStandardMaterial;
  crimsonTrim: THREE.MeshStandardMaterial;
  tealTrim: THREE.MeshStandardMaterial;
  cobaltTrim: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  basalt: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  driftwood: THREE.MeshStandardMaterial;
  stonePaver: THREE.MeshStandardMaterial;
  beachSand: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  recessDark: THREE.MeshStandardMaterial;
  stainedGlass: THREE.MeshStandardMaterial;
  windowWarm: THREE.MeshStandardMaterial;
  lampWarm: THREE.MeshStandardMaterial;
  festoonGlow: THREE.MeshStandardMaterial;
  uplightGlow: THREE.MeshStandardMaterial;
  beaconRed: THREE.MeshStandardMaterial;
  waterPool: THREE.MeshStandardMaterial;
  foliageGreen: THREE.MeshStandardMaterial;
  foliageDark: THREE.MeshStandardMaterial;
  thatch: THREE.MeshStandardMaterial;
  guardRed: THREE.MeshStandardMaterial;
  guardYellow: THREE.MeshStandardMaterial;
  flagSaffron: THREE.MeshStandardMaterial;
  flagGreen: THREE.MeshStandardMaterial;
  awnings: THREE.MeshStandardMaterial[];
  hutWalls: THREE.MeshStandardMaterial[];
  boatHulls: THREE.MeshStandardMaterial[];
  texturedEntries: TexturedMatEntry[];
  allMats: THREE.Material[];
}

function createHeroMaterials(
  loader: THREE.TextureLoader,
  loadedTexs: THREE.Texture[],
): HeroMaterials {
  const texturedEntries: TexturedMatEntry[] = [];
  const allMats: THREE.Material[] = [];

  const regPbr = (
    prefix: TexturedMatEntry['prefix'],
    realColor: number,
    vecColor: number,
    roughness = 0.86,
    metalness = 0.03,
    polyOffset = false,
  ): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      color: realColor,
      roughness,
      metalness,
      polygonOffset: polyOffset,
      polygonOffsetFactor: polyOffset ? -1 : 0,
      polygonOffsetUnits: polyOffset ? -1 : 0,
    });
    texturedEntries.push({
      mat,
      prefix,
      realColor,
      vecColor,
      realRoughness: roughness,
      realMetalness: metalness,
      map: null,
      normalMap: null,
      roughnessMap: null,
    });
    allMats.push(mat);
    return mat;
  };

  const regStd = (params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial(params);
    allMats.push(mat);
    return mat;
  };

  const m: HeroMaterials = {
    laterite: regPbr('laterite', 0xebb096, 0xc8846c, 0.9, 0.03),
    lateriteDark: regPbr('laterite', 0xc2846a, 0x9c6752, 0.93, 0.03),
    limewash: regPbr('plaster', 0xfbf8f1, 0xf2eee6, 0.78, 0.02),
    limewashWarm: regPbr('plaster', 0xf3e8d2, 0xe7dac2, 0.82, 0.02),
    ochrePlaster: regPbr('plaster', 0xe6b450, 0xd9a848, 0.8, 0.02),
    saffronPlaster: regPbr('plaster', 0xe07b32, 0xcf6c27, 0.82, 0.02),
    crimsonTrim: regPbr('plaster', 0xa8332b, 0x962b24, 0.8, 0.03),
    tealTrim: regPbr('plaster', 0x2f7d78, 0x286b67, 0.74, 0.05),
    cobaltTrim: regPbr('plaster', 0x2e5f9c, 0x285186, 0.74, 0.05),
    terracotta: regPbr('terracotta', 0xce7450, 0xb86444, 0.84, 0.04),
    concrete: regPbr('concrete', 0xdce1e6, 0xc2c9d1, 0.82, 0.05),
    basalt: regPbr('concrete', 0x6f7680, 0x565c66, 0.9, 0.06),
    wood: regPbr('wood', 0xab7d56, 0x8a613f, 0.82, 0.03),
    driftwood: regPbr('wood', 0xdac09b, 0xb99d77, 0.86, 0.02),
    stonePaver: regPbr('concrete', 0xece3d2, 0xc9c0af, 0.86, 0.02, true),
    beachSand: regPbr('sand', 0xe7d6b1, 0xd8c69f, 0.96, 0.01, true),
    gold: regStd({ color: 0xf0b22f, metalness: 0.9, roughness: 0.22 }),
    bronze: regStd({ color: 0xa67a3e, metalness: 0.85, roughness: 0.34 }),
    iron: regStd({ color: 0x252c35, metalness: 0.78, roughness: 0.38 }),
    recessDark: regStd({ color: 0x1a202b, roughness: 0.9, metalness: 0.04 }),
    stainedGlass: regStd({
      color: 0xf2c97c,
      emissive: 0xd98a2b,
      emissiveIntensity: 0.55,
      roughness: 0.24,
      metalness: 0.14,
    }),
    windowWarm: regStd({
      color: 0xfff0c8,
      emissive: 0xffb84d,
      emissiveIntensity: 0.45,
      roughness: 0.22,
      metalness: 0.22,
    }),
    lampWarm: regStd({
      color: 0xfff7d6,
      emissive: 0xffc65c,
      emissiveIntensity: 1.4,
      roughness: 0.22,
    }),
    festoonGlow: regStd({
      color: 0xfff4cf,
      emissive: 0xffbe4f,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    }),
    uplightGlow: regStd({
      color: 0xfff3d4,
      emissive: 0xffb447,
      emissiveIntensity: 0.85,
      roughness: 0.3,
    }),
    beaconRed: regStd({
      color: 0xff4538,
      emissive: 0xff2614,
      emissiveIntensity: 1.5,
      roughness: 0.25,
    }),
    waterPool: regStd({
      color: 0x1f7e8e,
      emissive: 0x0c2e38,
      emissiveIntensity: 0.2,
      roughness: 0.14,
      metalness: 0.28,
      transparent: true,
      opacity: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
    foliageGreen: regStd({ color: 0x3b7a3f, roughness: 0.86, metalness: 0.02 }),
    foliageDark: regStd({ color: 0x28562e, roughness: 0.9, metalness: 0.02 }),
    thatch: regStd({ color: 0xd9c28a, roughness: 0.96, metalness: 0.01 }),
    guardRed: regStd({ color: 0xd6392a, roughness: 0.56, metalness: 0.08 }),
    guardYellow: regStd({ color: 0xf2c230, roughness: 0.52, metalness: 0.06 }),
    flagSaffron: regStd({ color: 0xf28524, roughness: 0.72, side: THREE.DoubleSide }),
    flagGreen: regStd({ color: 0x1b7d3e, roughness: 0.72, side: THREE.DoubleSide }),
    awnings: [
      regStd({ color: 0xd14d38, roughness: 0.78 }),
      regStd({ color: 0x2b6cb0, roughness: 0.78 }),
      regStd({ color: 0xe3ad32, roughness: 0.78 }),
      regStd({ color: 0x2d8a61, roughness: 0.78 }),
    ],
    hutWalls: [
      regStd({ color: 0x38b2ac, roughness: 0.72 }), // Palolem turquoise
      regStd({ color: 0xf4a261, roughness: 0.72 }), // Sunset coral
      regStd({ color: 0xe9c46a, roughness: 0.72 }), // Marigold yellow
      regStd({ color: 0xf7f2e6, roughness: 0.75 }), // Limewash white
      regStd({ color: 0xe76f51, roughness: 0.72 }), // Goan terracotta
      regStd({ color: 0x4ea8de, roughness: 0.72 }), // Konkan sky blue
    ],
    boatHulls: [
      regStd({ color: 0x1e5c94, roughness: 0.58, metalness: 0.08 }),
      regStd({ color: 0xc24632, roughness: 0.58, metalness: 0.08 }),
      regStd({ color: 0x287854, roughness: 0.58, metalness: 0.08 }),
      regStd({ color: 0xede6d8, roughness: 0.62, metalness: 0.05 }),
    ],
    texturedEntries,
    allMats,
  };

  // Deduplicate texture loads across the 7 shared /textures/ PBR families
  const prefixes: Array<TexturedMatEntry['prefix']> = [
    'laterite',
    'plaster',
    'terracotta',
    'concrete',
    'wood',
    'paving',
    'sand',
  ];

  let currentRealistic = true;
  const bindTex = (prefix: TexturedMatEntry['prefix'], slot: 'map' | 'normalMap' | 'roughnessMap', tex: THREE.Texture) => {
    for (const entry of texturedEntries) {
      if (entry.prefix !== prefix) continue;
      entry[slot] = tex;
      if (currentRealistic) {
        entry.mat[slot] = tex;
        if (slot === 'normalMap') entry.mat.normalScale.set(0.85, 0.85);
        entry.mat.needsUpdate = true;
      }
    }
  };

  for (const prefix of prefixes) {
    const configTex = (t: THREE.Texture, isColor: boolean) => {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      loadedTexs.push(t);
    };
    loader.load(`/textures/${prefix}_diff.jpg`, (t) => {
      configTex(t, true);
      bindTex(prefix, 'map', t);
    }, undefined, () => { /* keep solid tint */ });
    loader.load(`/textures/${prefix}_nor.jpg`, (t) => {
      configTex(t, false);
      bindTex(prefix, 'normalMap', t);
    }, undefined, () => { /* optional */ });
    loader.load(`/textures/${prefix}_rough.jpg`, (t) => {
      configTex(t, false);
      bindTex(prefix, 'roughnessMap', t);
    }, undefined, () => { /* optional */ });
  }

  // Attach mode hook via closure on texturedEntries symbol (cleaner: separate function below)
  (m as HeroMaterials & { _setRealisticFlag?: (v: boolean) => void })._setRealisticFlag = (v: boolean) => {
    currentRealistic = v;
  };

  return m;
}

function applyMaterialMode(m: HeroMaterials, isRealistic: boolean): void {
  const hook = (m as HeroMaterials & { _setRealisticFlag?: (v: boolean) => void })._setRealisticFlag;
  if (hook) hook(isRealistic);
  for (const e of m.texturedEntries) {
    if (isRealistic) {
      e.mat.map = e.map;
      e.mat.normalMap = e.normalMap;
      e.mat.roughnessMap = e.roughnessMap;
      e.mat.color.setHex(e.realColor);
      e.mat.roughness = e.realRoughness;
      e.mat.metalness = e.realMetalness;
    } else {
      e.mat.map = null;
      e.mat.normalMap = null;
      e.mat.roughnessMap = null;
      e.mat.color.setHex(e.vecColor);
      e.mat.roughness = 0.8;
      e.mat.metalness = 0.04;
    }
    e.mat.needsUpdate = true;
  }
}

function applyTodLighting(m: HeroMaterials, tod: TimeOfDay, isRealistic: boolean): void {
  const isNight = tod === 'night';
  const isSunset = tod === 'sunset';
  const isDawn = tod === 'dawn';
  const boost = isRealistic ? 1.0 : 0.85;

  m.lampWarm.emissiveIntensity = (isNight ? 3.1 : isSunset ? 2.1 : isDawn ? 1.3 : 0.2) * boost;
  m.festoonGlow.emissiveIntensity = (isNight ? 3.4 : isSunset ? 2.4 : isDawn ? 1.4 : 0.18) * boost;
  m.uplightGlow.emissiveIntensity = (isNight ? 2.4 : isSunset ? 1.45 : isDawn ? 0.9 : 0.12) * boost;
  m.windowWarm.emissiveIntensity = (isNight ? 2.2 : isSunset ? 1.35 : isDawn ? 0.75 : 0.16) * boost;
  m.stainedGlass.emissiveIntensity = (isNight ? 1.35 : isSunset ? 0.8 : isDawn ? 0.45 : 0.22) * boost;
  m.beaconRed.emissiveIntensity = isNight ? 2.8 : isSunset ? 1.8 : 0.9;
  m.waterPool.emissiveIntensity = isNight ? 0.55 : isSunset ? 0.3 : 0.12;
}

/* -------------------------------------------------------------------------- */
/*  Elevation Sampling Helper (anti-float / anti-bury)                        */
/* -------------------------------------------------------------------------- */

interface SiteElev {
  centerY: number;
  maxY: number;
  minY: number;
  baseY: number;
  skirtH: number;
}

function sampleSiteElev(
  elevFn: (lat: number, lon: number) => number,
  lat: number,
  lon: number,
  spanM: number,
): SiteElev {
  const dLat = spanM / M_PER_DEG_LAT;
  const dLon = spanM / M_PER_DEG_LON;
  const centerY = Math.max(0.2, elevFn(lat, lon));
  const s1 = Math.max(0.2, elevFn(lat + dLat, lon));
  const s2 = Math.max(0.2, elevFn(lat - dLat, lon));
  const s3 = Math.max(0.2, elevFn(lat, lon + dLon));
  const s4 = Math.max(0.2, elevFn(lat, lon - dLon));
  const minY = Math.min(centerY, s1, s2, s3, s4);
  const maxY = Math.max(centerY, s1, s2, s3, s4);
  // Anchor slightly above center terrain (clamped to avoid excessive plinth on sharp peaks)
  const baseY = Math.min(maxY, Math.max(centerY, (centerY + maxY) * 0.5 - 0.35));
  const skirtH = Math.max(5.5, baseY - minY + 5.0);
  return { centerY, maxY, minY, baseY, skirtH };
}

/* -------------------------------------------------------------------------- */
/*  Hero Place Builders (15 distinct architectural landmarks)                 */
/* -------------------------------------------------------------------------- */

/** 1. Arch of Viceroys (1599, Old Goa riverfront ceremonial gate) */
function buildArchOfViceroys(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-arch-of-viceroys';

  const plaza = boxMesh(22, 0.4, 14, m.stonePaver, 3.0);
  plaza.position.y = 0.2;
  g.add(plaza);
  addRetainingSkirt(g, 22, 14, skirtH, m.lateriteDark, 3.2);

  // Main triumphal laterite arch block with crisp arched gateway hole
  const archShape = makeArchWallShape(13.2, 10.6, [{ cx: 0, bottomY: 0, w: 4.8, h: 6.4 }]);
  const archGeo = extrudeCentered(archShape, 3.2, 0.1, 2.8);
  const archBody = new THREE.Mesh(archGeo, m.laterite);
  archBody.position.y = 0.4;
  g.add(archBody);

  // Basalt stone arch surround & double pilasters on both faces
  for (const side of [-1, 1]) {
    const zf = side * 1.68;
    for (const px of [-4.6, -3.1, 3.1, 4.6]) {
      const pil = boxMesh(0.68, 9.6, 0.42, m.basalt, 2.5);
      pil.position.set(px, 5.2, zf);
      g.add(pil);
    }
    // Uplight fixtures flanking portal
    for (const ux of [-3.4, 3.4]) {
      const up = boxMesh(0.45, 0.28, 0.45, m.uplightGlow);
      up.position.set(ux, 0.56, side * 2.4);
      g.add(up);
    }
  }

  // Moulded cornice & stepped entablature
  const cornice = boxMesh(14.6, 0.82, 4.1, m.basalt, 3.0);
  cornice.position.y = 11.2;
  const upperBand = boxMesh(10.8, 4.2, 3.0, m.lateriteDark, 2.8);
  upperBand.position.y = 13.7;
  g.add(cornice, upperBand);

  // Upper Vasco da Gama niche + gilded statue silhouette + pediment
  const niche = boxMesh(2.4, 3.1, 0.4, m.recessDark);
  niche.position.set(0, 13.6, 1.5);
  const statueBase = cylMesh(0.55, 0.62, 0.4, 8, m.basalt);
  statueBase.position.set(0, 12.25, 1.72);
  const statueBody = cylMesh(0.32, 0.42, 1.9, 8, m.gold);
  statueBody.position.set(0, 13.4, 1.72);
  const statueHead = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), m.gold);
  statueHead.position.set(0, 14.55, 1.72);
  const topPed = new THREE.Mesh(makeVolutePedimentGeo(8.2, 2.8, 2.4, 2.5), m.basalt);
  topPed.position.y = 15.8;
  const crownCross = makeCross(1.8, m.gold);
  crownCross.position.y = 18.8;
  g.add(niche, statueBase, statueBody, statueHead, topPed, crownCross);

  // Flanking low riverside walls with urn finials
  for (const sx of [-1, 1]) {
    const wing = boxMesh(5.2, 2.6, 1.2, m.laterite, 3.0);
    wing.position.set(sx * 9.0, 1.7, 0);
    const urn = makeUrnFinial(0.75, m.basalt);
    urn.position.set(sx * 6.8, 11.6, 0);
    const lamp = makeLanternPost(3.4, m);
    lamp.position.set(sx * 8.2, 0.4, 3.6);
    g.add(wing, urn, lamp);
  }

  return g;
}

/** 2. Church of St. Cajetan (Corinthian-Baroque domed church, Old Goa) */
function buildChurchOfStCajetan(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-st-cajetan';

  const plinth = boxMesh(46, 1.4, 54, m.stonePaver, 4.0);
  plinth.position.y = 0.7;
  g.add(plinth);
  addRetainingSkirt(g, 46, 54, skirtH, m.lateriteDark, 4.0);

  // Main Greek-cross plan limewashed nave + transept
  const nave = boxMesh(24, 15.5, 36, m.limewash, 5.0);
  nave.position.set(0, 9.15, -2);
  const transept = boxMesh(36, 14.8, 16, m.limewash, 5.0);
  transept.position.set(0, 8.8, -4);
  const naveRoof = hipRoofMesh(25.2, 37.2, 4.2, m.terracotta, 3.5);
  naveRoof.position.set(0, 16.9, -2);
  const tranRoof = hipRoofMesh(37.2, 17.2, 3.6, m.terracotta, 3.5);
  tranRoof.position.set(0, 16.2, -4);
  g.add(nave, transept, naveRoof, tranRoof);

  // Iconic monumental Corinthian portico facade (+Z facing riverfront/square)
  const frontWall = new THREE.Mesh(
    extrudeCentered(
      makeArchWallShape(24.6, 16.2, [
        { cx: 0, bottomY: 0, w: 4.8, h: 7.4 },
        { cx: -6.8, bottomY: 0, w: 3.1, h: 5.6 },
        { cx: 6.8, bottomY: 0, w: 3.1, h: 5.6 },
      ]),
      1.8,
      0.1,
      4.0,
    ),
    m.limewash,
  );
  frontWall.position.set(0, 1.4, 15.8);
  g.add(frontWall);

  // Dark portal recesses & glowing clerestory rose window
  for (const [px, pw, ph] of [[0, 4.6, 7.2], [-6.8, 2.9, 5.4], [6.8, 2.9, 5.4]]) {
    const rec = boxMesh(pw, ph, 0.5, m.recessDark);
    rec.position.set(px, 1.4 + ph * 0.5, 15.1);
    g.add(rec);
  }
  const rose = cylMesh(1.9, 1.9, 0.4, 14, m.stainedGlass);
  rose.rotation.x = Math.PI / 2;
  rose.position.set(0, 12.2, 16.75);
  g.add(rose);

  // 4 grand Corinthian columns + classical triangular pediment
  for (const cx of [-9.4, -3.6, 3.6, 9.4]) {
    const col = cylMesh(0.62, 0.72, 14.2, 10, m.limewashWarm, 3.5);
    col.position.set(cx, 8.5, 17.5);
    const cap = boxMesh(1.8, 0.9, 1.8, m.limewashWarm);
    cap.position.set(cx, 15.8, 17.5);
    g.add(col, cap);
  }
  const entab = boxMesh(25.8, 1.4, 3.4, m.limewashWarm, 4.0);
  entab.position.set(0, 16.9, 16.9);
  const pediment = new THREE.Mesh(makeTrianglePedimentGeo(24.0, 6.2, 2.8, 4.0), m.limewash);
  pediment.position.set(0, 17.6, 16.6);
  const frontCross = makeCross(2.6, m.gold);
  frontCross.position.set(0, 23.8, 16.8);
  g.add(entab, pediment, frontCross);

  // Twin flanking square bell turrets with cupolas
  for (const sx of [-1, 1]) {
    const tower = boxMesh(5.8, 22.0, 5.8, m.limewash, 4.5);
    tower.position.set(sx * 13.8, 12.4, 13.8);
    const tCorn = boxMesh(6.6, 0.7, 6.6, m.limewashWarm);
    tCorn.position.set(sx * 13.8, 23.4, 13.8);
    const belfry = boxMesh(4.6, 4.6, 4.6, m.limewashWarm, 4.0);
    belfry.position.set(sx * 13.8, 26.0, 13.8);
    const bOpen = boxMesh(2.2, 2.6, 4.9, m.recessDark);
    bOpen.position.set(sx * 13.8, 25.8, 13.8);
    const dome = makeCupolaDome(2.6, 3.4, m.limewash, 12);
    dome.position.set(sx * 13.8, 28.3, 13.8);
    const fin = makeUrnFinial(0.85, m.gold);
    fin.position.set(sx * 13.8, 31.6, 13.8);
    g.add(tower, tCorn, belfry, bOpen, dome, fin);
  }

  // Grand central octagonal drum + St. Peter's ribbed hemispherical dome + lantern
  const drumBase = cylMesh(10.2, 10.6, 2.2, 8, m.limewashWarm, 4.0);
  drumBase.position.set(0, 19.2, -3.2);
  const drum = cylMesh(9.4, 9.4, 9.5, 16, m.limewash, 4.5);
  drum.position.set(0, 25.0, -3.2);
  g.add(drumBase, drum);

  // Glowing drum clerestory windows + paired pilasters
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const win = boxMesh(1.9, 4.2, 0.45, m.stainedGlass);
    win.position.set(Math.sin(a) * 9.35, 25.0, -3.2 + Math.cos(a) * 9.35);
    win.rotation.y = a;
    const pil = boxMesh(0.75, 9.6, 0.85, m.limewashWarm);
    const pa = a + Math.PI / 8;
    pil.position.set(Math.sin(pa) * 9.5, 25.0, -3.2 + Math.cos(pa) * 9.5);
    pil.rotation.y = pa;
    g.add(win, pil);
  }

  const drumCorn = cylMesh(10.1, 10.1, 1.0, 16, m.limewashWarm);
  drumCorn.position.set(0, 30.0, -3.2);
  const mainDome = makeCupolaDome(9.2, 10.8, m.limewash, 20);
  mainDome.position.set(0, 30.4, -3.2);
  // Subtle ribbed dome accents
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rib = boxMesh(0.32, 10.2, 0.52, m.limewashWarm);
    rib.position.set(Math.sin(a) * 6.4, 34.4, -3.2 + Math.cos(a) * 6.4);
    rib.rotation.y = a;
    rib.rotation.x = -0.62;
    g.add(rib);
  }
  const lantern = cylMesh(2.2, 2.35, 5.0, 10, m.limewashWarm);
  lantern.position.set(0, 43.2, -3.2);
  const lanternGlow = cylMesh(1.7, 1.7, 2.8, 10, m.uplightGlow);
  lanternGlow.position.set(0, 43.0, -3.2);
  const lanternCap = makeCupolaDome(2.4, 2.8, m.limewash, 12);
  lanternCap.position.set(0, 45.7, -3.2);
  const topCross = makeCross(3.2, m.gold);
  topCross.position.set(0, 48.3, -3.2);
  g.add(drumCorn, mainDome, lantern, lanternGlow, lanternCap, topCross);

  // Entry stairs + forecourt lamps
  for (let i = 0; i < 4; i++) {
    const step = boxMesh(18 + i * 1.2, 0.36, 1.1, m.basalt, 2.5);
    step.position.set(0, 1.4 - i * 0.34, 19.6 + i * 1.0);
    g.add(step);
  }
  for (const sx of [-10.5, 10.5]) {
    const lamp = makeLanternPost(4.0, m);
    lamp.position.set(sx, 1.4, 22.8);
    g.add(lamp);
  }

  return g;
}

/** 3. Convent of Santa Monica (vast 3-story cloister + flying buttresses, Old Goa) */
function buildConventOfSantaMonica(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-santa-monica';

  const W = 56;
  const D = 50;
  const wingT = 10.5;
  const wallH = 12.6;

  const base = boxMesh(W + 6, 1.2, D + 6, m.stonePaver, 4.0);
  base.position.y = 0.6;
  g.add(base);
  addRetainingSkirt(g, W + 6, D + 6, skirtH, m.lateriteDark, 4.0);

  // Four cloister wings around a lush central garden quadrangle
  const north = boxMesh(W, wallH, wingT, m.limewashWarm, 5.0);
  north.position.set(0, 1.2 + wallH * 0.5, D * 0.5 - wingT * 0.5);
  const south = boxMesh(W, wallH, wingT, m.limewashWarm, 5.0);
  south.position.set(0, 1.2 + wallH * 0.5, -D * 0.5 + wingT * 0.5);
  const east = boxMesh(wingT, wallH, D - wingT * 2, m.limewashWarm, 5.0);
  east.position.set(W * 0.5 - wingT * 0.5, 1.2 + wallH * 0.5, 0);
  const west = boxMesh(wingT, wallH, D - wingT * 2, m.limewashWarm, 5.0);
  west.position.set(-W * 0.5 + wingT * 0.5, 1.2 + wallH * 0.5, 0);
  g.add(north, south, east, west);

  // Terracotta Mangalore-tiled hipped roofs enclosing all 4 wings
  const rN = hipRoofMesh(W + 1.4, wingT + 1.6, 3.8, m.terracotta, 3.5);
  rN.position.set(0, 1.2 + wallH, D * 0.5 - wingT * 0.5);
  const rS = hipRoofMesh(W + 1.4, wingT + 1.6, 3.8, m.terracotta, 3.5);
  rS.position.set(0, 1.2 + wallH, -D * 0.5 + wingT * 0.5);
  const rE = hipRoofMesh(wingT + 1.6, D - wingT * 0.5, 3.8, m.terracotta, 3.5);
  rE.position.set(W * 0.5 - wingT * 0.5, 1.2 + wallH, 0);
  const rW = hipRoofMesh(wingT + 1.6, D - wingT * 0.5, 3.8, m.terracotta, 3.5);
  rW.position.set(-W * 0.5 + wingT * 0.5, 1.2 + wallH, 0);
  g.add(rN, rS, rE, rW);

  // Iconic massive tapered flying buttresses along all 4 outer laterite walls
  for (let i = -2; i <= 2; i++) {
    for (const s of [-1, 1]) {
      // North/South buttresses
      const bx = i * 10.5;
      const butZ = boxMesh(1.8, 10.5, 4.2, m.laterite, 3.0);
      butZ.position.set(bx, 6.45, s * (D * 0.5 + 1.8));
      const capZ = boxMesh(2.0, 0.9, 4.5, m.lateriteDark, 3.0);
      capZ.position.set(bx, 11.8, s * (D * 0.5 + 1.6));
      capZ.rotation.x = s * 0.36;
      g.add(butZ, capZ);
      // East/West buttresses
      if (Math.abs(i) <= 1) {
        const bz = i * 11.5;
        const butX = boxMesh(4.2, 10.5, 1.8, m.laterite, 3.0);
        butX.position.set(s * (W * 0.5 + 1.8), 6.45, bz);
        const capX = boxMesh(4.5, 0.9, 2.0, m.lateriteDark, 3.0);
        capX.position.set(s * (W * 0.5 + 1.6), 11.8, bz);
        capX.rotation.z = -s * 0.36;
        g.add(butX, capX);
      }
    }
  }

  // Arched glowing window rows along outer facade (3 monastic stories)
  for (const wy of [4.2, 8.0, 11.4]) {
    for (let i = -2; i <= 2; i++) {
      for (const s of [-1, 1]) {
        const wZ = boxMesh(1.6, 2.1, 0.35, m.windowWarm);
        wZ.position.set(i * 10.5 + 5.2, wy, s * (D * 0.5 + 0.08));
        if (i < 2) g.add(wZ);
      }
    }
  }

  // Chapel entrance gable & bell-cote on East side
  const chapelPed = new THREE.Mesh(makeVolutePedimentGeo(13.0, 5.4, 1.6, 3.8), m.limewash);
  chapelPed.position.set(0, 1.2 + wallH, D * 0.5 - 0.5);
  const bellCote = makeCross(2.6, m.gold);
  bellCote.position.set(0, 1.2 + wallH + 5.4, D * 0.5 - 0.5);
  g.add(chapelPed, bellCote);

  // Inner courtyard garden, stone well & cross
  const garden = boxMesh(W - wingT * 2 - 1, 0.35, D - wingT * 2 - 1, m.foliageGreen);
  garden.position.y = 1.38;
  const well = cylMesh(2.0, 2.2, 1.2, 10, m.laterite, 2.5);
  well.position.y = 2.0;
  const cross = makeCross(3.8, m.limewash);
  cross.position.set(0, 1.55, 6.5);
  g.add(garden, well, cross);

  for (const [tx, tz] of [[-9, -7], [9, -7], [-9, 7], [9, 7]]) {
    const t = makePalmTree(8.5, 0.14, tx * 3 + tz, m);
    t.position.set(tx, 1.5, tz);
    g.add(t);
  }
  for (const sx of [-18, 18]) {
    const lamp = makeLanternPost(3.6, m);
    lamp.position.set(sx, 1.2, D * 0.5 + 2.2);
    g.add(lamp);
  }

  return g;
}

/** 4. Shri Mangueshi Temple (Priol / Ponda — iconic 7-story deepstambh + tank + shikhara!) */
function buildShriMangueshiTemple(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-mangueshi-temple';

  // Grand courtyard terrace
  const court = boxMesh(58, 1.6, 48, m.stonePaver, 4.0);
  court.position.y = 0.8;
  g.add(court);
  addRetainingSkirt(g, 58, 48, skirtH, m.lateriteDark, 3.8);

  // Perimeter saffron-capped courtyard wall
  const wallH = 2.6;
  const wN = boxMesh(57, wallH, 1.1, m.limewash, 4.0); wN.position.set(0, 1.6 + wallH * 0.5, 23.2);
  const wE = boxMesh(1.1, wallH, 47, m.limewash, 4.0); wE.position.set(28.2, 1.6 + wallH * 0.5, 0);
  const wW = boxMesh(1.1, wallH, 47, m.limewash, 4.0); wW.position.set(-28.2, 1.6 + wallH * 0.5, 0);
  const wSL = boxMesh(22, wallH, 1.1, m.limewash, 4.0); wSL.position.set(-17.6, 1.6 + wallH * 0.5, -23.2);
  const wSR = boxMesh(22, wallH, 1.1, m.limewash, 4.0); wSR.position.set(17.6, 1.6 + wallH * 0.5, -23.2);
  g.add(wN, wE, wW, wSL, wSR);

  // Sacred stepped water tank (tali) on the South-West forecourt (open 4-wall basin so water gleams!)
  const tx0 = -16.5;
  const tz0 = -10.5;
  const tankW = 18;
  const tankD = 15;
  const tWallN = boxMesh(tankW, 1.3, 1.6, m.laterite, 3.0); tWallN.position.set(tx0, 2.25, tz0 + tankD * 0.5 - 0.8);
  const tWallS = boxMesh(tankW, 1.3, 1.6, m.laterite, 3.0); tWallS.position.set(tx0, 2.25, tz0 - tankD * 0.5 + 0.8);
  const tWallE = boxMesh(1.6, 1.3, tankD - 3.2, m.laterite, 3.0); tWallE.position.set(tx0 + tankW * 0.5 - 0.8, 2.25, tz0);
  const tWallW = boxMesh(1.6, 1.3, tankD - 3.2, m.laterite, 3.0); tWallW.position.set(tx0 - tankW * 0.5 + 0.8, 2.25, tz0);
  const tankWater = boxMesh(tankW - 3.1, 0.25, tankD - 3.1, m.waterPool);
  tankWater.position.set(tx0, 2.48, tz0);
  g.add(tWallN, tWallS, tWallE, tWallW, tankWater);
  // Corner shrine lamp pillars on tank
  for (const [tx, tz] of [[-24.2, -16.8], [-8.8, -16.8], [-24.2, -4.2], [-8.8, -4.2]]) {
    const p = boxMesh(1.2, 2.2, 1.2, m.saffronPlaster);
    p.position.set(tx, 2.7, tz);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.24, 6, 5), m.lampWarm);
    l.position.set(tx, 4.0, tz);
    g.add(p, l);
  }

  // Iconic 7-story octagonal white-and-saffron Deepstambh lamp tower!
  const deepstambh = makeDeepstambh(7, 2.8, 18.8, m);
  deepstambh.position.set(11.5, 1.6, -12.5);
  g.add(deepstambh);

  // Pillared Sabhamandap assembly hall
  const sabhaBase = boxMesh(20, 1.4, 24, m.laterite, 3.5);
  sabhaBase.position.set(4.5, 2.3, 4.5);
  const sabhaHall = boxMesh(18, 7.2, 22, m.limewash, 4.5);
  sabhaHall.position.set(4.5, 6.6, 4.5);
  // Saffron dado band & arched pillared arcade facade
  const dado = boxMesh(18.3, 1.6, 22.3, m.saffronPlaster, 3.5);
  dado.position.set(4.5, 3.8, 4.5);
  const sabhaRoof = hipRoofMesh(21.4, 24.8, 4.2, m.terracotta, 3.2);
  sabhaRoof.position.set(4.5, 10.2, 4.5);
  g.add(sabhaBase, sabhaHall, dado, sabhaRoof);

  // Glowing sabhamandap arch openings on front & sides
  for (const ax of [-1.2, 4.5, 10.2]) {
    const arch = boxMesh(2.8, 4.4, 0.5, m.windowWarm);
    arch.position.set(ax, 5.6, -6.55);
    const col = cylMesh(0.45, 0.5, 6.4, 8, m.limewashWarm);
    col.position.set(ax + 1.85, 6.2, -7.2);
    g.add(arch, col);
  }

  // Garbhagriha sanctum with multi-tier Goan white-and-saffron Shikhara dome + golden kalasha!
  const sanctum = boxMesh(13.5, 8.6, 13.5, m.limewash, 4.0);
  sanctum.position.set(4.5, 5.9, 17.5);
  const sanctBand = boxMesh(14.0, 1.8, 14.0, m.saffronPlaster, 3.5);
  sanctBand.position.set(4.5, 10.4, 17.5);
  const drum1 = cylMesh(5.6, 6.2, 3.2, 8, m.limewash, 3.5);
  drum1.position.set(4.5, 12.8, 17.5);
  const trim1 = cylMesh(6.0, 6.0, 0.65, 8, m.saffronPlaster);
  trim1.position.set(4.5, 14.5, 17.5);
  const mainDome = makeShikharaDome(5.2, 7.6, m.limewash);
  mainDome.position.set(4.5, 14.8, 17.5);
  const goldKalasha = makeKalasha(1.25, m.gold);
  goldKalasha.position.set(4.5, 22.3, 17.5);
  g.add(sanctum, sanctBand, drum1, trim1, mainDome, goldKalasha);

  // Miniature corner lotus domes surrounding main shikhara
  for (const [dx, dz] of [[-4.8, -4.8], [4.8, -4.8], [-4.8, 4.8], [4.8, 4.8]]) {
    const smD = makeShikharaDome(1.65, 2.8, m.saffronPlaster);
    smD.position.set(4.5 + dx, 11.2, 17.5 + dz);
    const smK = makeKalasha(0.42, m.gold);
    smK.position.set(4.5 + dx, 13.9, 17.5 + dz);
    g.add(smD, smK);
  }

  // Ornate saffron Mahadwar entrance gate (-Z front)
  const gateShape = makeArchWallShape(11.6, 8.8, [{ cx: 0, bottomY: 0, w: 4.4, h: 5.8, pointed: true }]);
  const gate = new THREE.Mesh(extrudeCentered(gateShape, 3.2, 0.08, 3.0), m.saffronPlaster);
  gate.position.set(0, 1.6, -23.2);
  const gateRoof = hipRoofMesh(12.8, 4.4, 2.4, m.terracotta, 3.0);
  gateRoof.position.set(0, 10.4, -23.2);
  const gateBell = makeHangingBell(0.45, 0.85, m.gold, m.wood);
  gateBell.position.set(0, 7.2, -23.2);
  const gKal = makeKalasha(0.6, m.gold);
  gKal.position.set(0, 12.75, -23.2);
  g.add(gate, gateRoof, gateBell, gKal);

  // Flanking temple palms & lamps
  for (const [px, pz] of [[-23, 18], [-22, 6], [23, 16], [22, -4], [22, -17]]) {
    const palm = makePalmTree(9.5, 0.16, px * 5 + pz, m);
    palm.position.set(px, 1.6, pz);
    g.add(palm);
  }
  for (const lx of [-8.5, 19.5]) {
    const lamp = makeLanternPost(3.8, m);
    lamp.position.set(lx, 1.6, -18.5);
    g.add(lamp);
  }

  return g;
}

/** 5. Shri Shanta Durga Temple (Kavlem / Ponda — crimson/gold/ivory tiered dome!) */
function buildShriShantaDurgaTemple(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-shanta-durga-temple';

  const court = boxMesh(54, 1.4, 46, m.stonePaver, 4.0);
  court.position.y = 0.7;
  g.add(court);
  addRetainingSkirt(g, 54, 46, skirtH, m.lateriteDark, 4.0);

  // Flanking whitewashed agarshala rest-hall colonnades
  for (const sx of [-1, 1]) {
    const wing = boxMesh(7.2, 5.4, 34, m.limewashWarm, 4.0);
    wing.position.set(sx * 22.4, 4.1, 2);
    const wRoof = hipRoofMesh(8.4, 35.4, 2.4, m.terracotta, 3.2);
    wRoof.position.set(sx * 22.4, 6.8, 2);
    g.add(wing, wRoof);
    for (let z = -10; z <= 12; z += 5.5) {
      const wWin = boxMesh(0.4, 2.4, 1.8, m.windowWarm);
      wWin.position.set(sx * 18.75, 4.1, z);
      g.add(wWin);
    }
  }

  // Grand crimson-and-white central temple hall
  const hallBase = boxMesh(21, 1.6, 28, m.laterite, 3.5);
  hallBase.position.set(0, 2.2, 6);
  const hall = boxMesh(19, 7.6, 25, m.crimsonTrim, 4.0);
  hall.position.set(0, 6.8, 6);
  const hallTrim = boxMesh(19.6, 1.1, 25.6, m.limewash, 4.0);
  hallTrim.position.set(0, 10.6, 6);
  const hallRoof = hipRoofMesh(22.2, 28.0, 3.8, m.terracotta, 3.2);
  hallRoof.position.set(0, 11.15, 6);
  g.add(hallBase, hall, hallTrim, hallRoof);

  // Signature tiered octagonal crimson, ivory & gold dome roof above garbhagriha
  const drumA = cylMesh(6.8, 7.4, 3.0, 8, m.limewash, 3.5);
  drumA.position.set(0, 13.8, 12.2);
  const eaveA = cylMesh(8.4, 8.6, 0.75, 8, m.crimsonTrim);
  eaveA.position.set(0, 15.5, 12.2);
  const drumB = cylMesh(5.2, 5.8, 2.6, 8, m.gold);
  drumB.position.set(0, 17.1, 12.2);
  const roofDome = makeShikharaDome(4.9, 6.8, m.crimsonTrim);
  roofDome.position.set(0, 18.3, 12.2);
  const kalasha = makeKalasha(1.35, m.gold);
  kalasha.position.set(0, 25.0, 12.2);
  g.add(drumA, eaveA, drumB, roofDome, kalasha);

  // Glowing golden-framed portico arches (-Z entrance facing court)
  for (const ax of [-4.8, 0, 4.8]) {
    const a = boxMesh(2.6, 4.2, 0.45, m.windowWarm);
    a.position.set(ax, 5.2, -6.55);
    g.add(a);
  }

  // 6-story Deepstambh lamp tower
  const deep = makeDeepstambh(6, 2.4, 15.2, m);
  deep.position.set(-9.5, 1.4, -13.5);
  g.add(deep);

  // Brass-bell Mahadwar gateway (-Z)
  const gateShape = makeArchWallShape(12.2, 8.4, [{ cx: 0, bottomY: 0, w: 4.8, h: 5.8, pointed: true }]);
  const gate = new THREE.Mesh(extrudeCentered(gateShape, 3.4, 0.08, 3.0), m.limewash);
  gate.position.set(0, 1.4, -21.2);
  const gateTrim = boxMesh(12.8, 1.1, 3.8, m.crimsonTrim);
  gateTrim.position.set(0, 9.6, -21.2);
  const gateRoof = hipRoofMesh(13.6, 4.6, 2.4, m.terracotta, 3.0);
  gateRoof.position.set(0, 10.15, -21.2);
  const bell = makeHangingBell(0.5, 0.95, m.gold, m.wood);
  bell.position.set(0, 6.8, -21.2);
  g.add(gate, gateTrim, gateRoof, bell);

  // Forecourt garden palms & warm lamp posts
  for (const [px, pz] of [[11, -13], [12, -4], [-12, -3], [11, 18], [-11, 18]]) {
    const p = makePalmTree(9.2, 0.14, px * 7 + pz, m);
    p.position.set(px, 1.4, pz);
    g.add(p);
  }
  for (const lx of [-5.5, 5.5]) {
    const lamp = makeLanternPost(3.6, m);
    lamp.position.set(lx, 1.4, -16.8);
    g.add(lamp);
  }

  return g;
}

/** 6. Safa Shahouri Mosque (1560 Bijapur-style stone arcade + stepped water tank!) */
function buildSafaShahouriMosque(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-safa-mosque';

  const site = boxMesh(48, 1.0, 44, m.stonePaver, 4.0);
  site.position.y = 0.5;
  g.add(site);
  addRetainingSkirt(g, 48, 44, skirtH, m.lateriteDark, 4.0);

  // Raised plinth & rectangular prayer hall (-Z north half)
  const plinth = boxMesh(22, 1.8, 16, m.laterite, 3.0);
  plinth.position.set(-8.5, 1.9, -9.5);
  const hall = boxMesh(20, 6.2, 13.5, m.limewash, 4.0);
  hall.position.set(-8.5, 5.9, -9.5);
  const facadeShape = makeArchWallShape(20.4, 6.2, [
    { cx: -6.0, bottomY: 0, w: 3.6, h: 4.8, pointed: true },
    { cx: 0, bottomY: 0, w: 4.2, h: 5.2, pointed: true },
    { cx: 6.0, bottomY: 0, w: 3.6, h: 4.8, pointed: true },
  ]);
  const arcade = new THREE.Mesh(extrudeCentered(facadeShape, 0.9, 0.06, 3.5), m.limewashWarm);
  arcade.position.set(-8.5, 2.8, -2.5);
  // Warm interior glow behind triple pointed arches
  const innerGlow = boxMesh(16.5, 4.4, 0.4, m.windowWarm);
  innerGlow.position.set(-8.5, 5.0, -3.4);
  const roof = hipRoofMesh(22.4, 15.8, 3.6, m.terracotta, 3.0);
  roof.position.set(-8.5, 9.0, -9.5);
  g.add(plinth, hall, arcade, innerGlow, roof);

  // Four Bijapur corner turret finials
  for (const [cx, cz] of [[-18.6, -16.4], [1.6, -16.4], [-18.6, -2.6], [1.6, -2.6]]) {
    const t = cylMesh(0.7, 0.85, 8.2, 8, m.limewashWarm, 3.0);
    t.position.set(cx, 6.8, cz);
    const dome = makeCupolaDome(0.85, 1.3, m.limewash, 10);
    dome.position.set(cx, 10.9, cz);
    g.add(t, dome);
  }

  // Iconic stepped masonry water tank (hauz) with glowing recessed mihrab-style lamp niches!
  const tankX = 9.5;
  const tankZ = 7.5;
  const tankRimW = 24;
  const tankRimD = 22;
  const nW = boxMesh(tankRimW, 2.4, 2.0, m.laterite, 2.8); nW.position.set(tankX, 2.0, tankZ + tankRimD * 0.5 - 1);
  const sW = boxMesh(tankRimW, 2.4, 2.0, m.laterite, 2.8); sW.position.set(tankX, 2.0, tankZ - tankRimD * 0.5 + 1);
  const eW = boxMesh(2.0, 2.4, tankRimD - 4, m.laterite, 2.8); eW.position.set(tankX + tankRimW * 0.5 - 1, 2.0, tankZ);
  const wW = boxMesh(2.0, 2.4, tankRimD - 4, m.laterite, 2.8); wW.position.set(tankX - tankRimW * 0.5 + 1, 2.0, tankZ);
  const water = boxMesh(tankRimW - 4.2, 0.35, tankRimD - 4.2, m.waterPool);
  water.position.set(tankX, 1.25, tankZ);
  g.add(nW, sW, eW, wW, water);

  // Inner pointed-niche oil lamps around all 4 tank walls
  for (let i = -3; i <= 3; i++) {
    for (const s of [-1, 1]) {
      const lampZ = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.72, 0.25), m.lampWarm);
      lampZ.position.set(tankX + i * 2.6, 2.15, tankZ + s * (tankRimD * 0.5 - 2.05));
      g.add(lampZ);
    }
    if (Math.abs(i) <= 2) {
      for (const s of [-1, 1]) {
        const lampX = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.72, 0.55), m.lampWarm);
        lampX.position.set(tankX + s * (tankRimW * 0.5 - 2.05), 2.15, tankZ + i * 2.8);
        g.add(lampX);
      }
    }
  }

  for (const [px, pz] of [[-18, 12], [-10, 15], [19, -12], [11, -14]]) {
    const p = makePalmTree(9.0, 0.14, px * 3 + pz, m);
    p.position.set(px, 1.0, pz);
    g.add(p);
  }

  return g;
}

/** 7. Goa Legislative Assembly & Secretariat Complex (Porvorim plateau landmark!) */
function buildGoaLegislativeAssembly(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-goa-assembly';

  // Grand terraced landscaped plaza overlooking NH-66 & Mandovi/Panaji
  const plaza = boxMesh(116, 1.6, 86, m.stonePaver, 5.0);
  plaza.position.y = 0.8;
  g.add(plaza);
  addRetainingSkirt(g, 116, 86, skirtH, m.lateriteDark, 4.5);

  // Sweeping stepped circular podium beneath the Assembly chamber
  const pod1 = cylMesh(31, 33, 2.2, 32, m.laterite, 4.0); pod1.position.set(0, 2.7, -4);
  const pod2 = cylMesh(27, 28.5, 2.0, 32, m.concrete, 4.0); pod2.position.set(0, 4.8, -4);
  const pod3 = cylMesh(24, 24.8, 1.6, 32, m.limewash, 4.0); pod3.position.set(0, 6.6, -4);
  g.add(pod1, pod2, pod3);

  // Monumental glazed circular Assembly Hall with iconic white/laterite colonnade fins
  const core = cylMesh(21.5, 21.5, 10.6, 28, m.limewash, 4.5);
  core.position.set(0, 12.7, -4);
  const glassBand = cylMesh(21.65, 21.65, 4.4, 28, m.windowWarm);
  glassBand.position.set(0, 13.0, -4);
  g.add(core, glassBand);

  const finCount = 24;
  for (let i = 0; i < finCount; i++) {
    const a = (i / finCount) * Math.PI * 2;
    const fin = boxMesh(0.82, 12.4, 2.6, i % 2 === 0 ? m.limewashWarm : m.laterite, 3.0);
    fin.position.set(Math.sin(a) * 22.8, 13.6, -4 + Math.cos(a) * 22.8);
    fin.rotation.y = a;
    g.add(fin);
  }

  // Soaring shallow white ribbed Assembly dome + skylight lantern + tricolor flagstaff
  const domeRim = cylMesh(25.2, 24.5, 1.4, 32, m.limewashWarm, 4.0);
  domeRim.position.set(0, 18.8, -4);
  const dome = makeCupolaDome(23.8, 9.8, m.limewash, 32);
  dome.position.set(0, 19.3, -4);
  const lantern = cylMesh(4.6, 5.2, 2.6, 16, m.uplightGlow);
  lantern.position.set(0, 29.4, -4);
  const lanternCap = makeCupolaDome(5.2, 1.6, m.laterite, 16);
  lanternCap.position.set(0, 30.6, -4);
  g.add(domeRim, dome, lantern, lanternCap);

  // Subtle architectural dome ribs
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rib = boxMesh(0.42, 0.55, 22.5, m.concrete);
    rib.position.set(Math.sin(a) * 11.4, 25.0, -4 + Math.cos(a) * 11.4);
    rib.rotation.y = a;
    rib.rotation.x = 0.42;
    g.add(rib);
  }

  // Flanking Secretariat (East) & VIP/Ministerial (West) terraced arcade wings
  for (const sx of [-1, 1]) {
    const wing = boxMesh(34, 13.8, 22, m.limewash, 5.0);
    wing.position.set(sx * 38.5, 8.5, 6);
    wing.rotation.y = -sx * 0.22;
    const wingBase = boxMesh(35, 2.2, 23, m.laterite, 4.0);
    wingBase.position.set(sx * 38.5, 2.7, 6);
    wingBase.rotation.y = -sx * 0.22;
    const wingEave = boxMesh(36.2, 1.2, 24.4, m.terracotta, 4.0);
    wingEave.position.set(sx * 38.5, 16.0, 6);
    wingEave.rotation.y = -sx * 0.22;
    g.add(wingBase, wing, wingEave);

    // Horizontal glazed window bands facing plaza (-Z south overlook)
    for (const wy of [6.5, 10.2, 13.6]) {
      const strip = boxMesh(28, 1.65, 0.45, m.windowWarm);
      strip.position.set(sx * 38.5 + Math.sin(-sx * 0.22) * 11.05, wy, 6 + Math.cos(-sx * 0.22) * 11.05);
      strip.rotation.y = -sx * 0.22;
      g.add(strip);
    }
    const wingRoof = hipRoofMesh(35.8, 23.8, 3.2, m.terracotta, 4.0);
    wingRoof.position.set(sx * 38.5, 16.6, 6);
    wingRoof.rotation.y = -sx * 0.22;
    g.add(wingRoof);
  }

  // Axial southern entrance stairs, reflecting pool & Indian tricolor flagpole
  for (let i = 0; i < 6; i++) {
    const step = boxMesh(18 + i * 2.0, 0.82, 2.0, m.concrete, 3.5);
    step.position.set(0, 5.4 - i * 0.72, 20.5 + i * 1.9);
    g.add(step);
  }
  const poolRim = boxMesh(28, 0.7, 11, m.concrete, 3.0);
  poolRim.position.set(0, 1.95, 34.5);
  const poolWater = boxMesh(25.6, 0.28, 8.6, m.waterPool);
  poolWater.position.set(0, 2.42, 34.5);
  const mast = cylMesh(0.18, 0.32, 19.0, 8, m.concrete);
  mast.position.set(0, 11.1, 28.0);
  const flagGroup = new THREE.Group();
  flagGroup.position.set(2.3, 19.0, 28.0);
  flagGroup.name = 'assembly-flag';
  const fTop = boxMesh(4.4, 0.9, 0.08, m.flagSaffron); fTop.position.y = 0.9;
  const fMid = boxMesh(4.4, 0.9, 0.08, m.limewash);
  const fBot = boxMesh(4.4, 0.9, 0.08, m.flagGreen); fBot.position.y = -0.9;
  flagGroup.add(fTop, fMid, fBot);
  g.add(poolRim, poolWater, mast, flagGroup);

  // Landscaped palm plaza & night architectural uplight bollards
  for (const px of [-24, -17, 17, 24]) {
    const palm = makePalmTree(10.5, 0.1, px * 3, m);
    palm.position.set(px, 1.6, 33.5);
    g.add(palm);
  }
  for (const lx of [-28, -14, 14, 28]) {
    const lamp = makeLanternPost(4.4, m);
    lamp.position.set(lx, 1.6, 26.5);
    g.add(lamp);
  }

  return g;
}

/** 8. Holy Spirit Church & Largo de Igreja (Margao heritage square!) */
function buildHolySpiritChurchMargao(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-holy-spirit-margao';

  // Largo de Igreja cobbled heritage square + raised church podium
  const square = boxMesh(54, 0.9, 64, m.stonePaver, 4.0);
  square.position.set(0, 0.45, 8);
  const podium = boxMesh(30, 1.4, 42, m.laterite, 3.5);
  podium.position.set(0, 1.4, -5);
  g.add(square, podium);
  addRetainingSkirt(g, 54, 64, skirtH, m.lateriteDark, 4.0);

  // Main limewashed nave & terracotta roof
  const nave = boxMesh(20, 14.5, 36, m.limewash, 5.0);
  nave.position.set(0, 9.35, -7);
  const roof = hipRoofMesh(21.4, 37.4, 4.4, m.terracotta, 3.2);
  roof.position.set(0, 16.6, -7);
  g.add(nave, roof);

  // Iconic Indian-Baroque facade (+Z facing Largo de Igreja!)
  const facade = new THREE.Mesh(
    extrudeCentered(
      makeArchWallShape(20.6, 15.2, [
        { cx: 0, bottomY: 0, w: 4.4, h: 6.8 },
        { cx: -5.8, bottomY: 0, w: 2.8, h: 5.0 },
        { cx: 5.8, bottomY: 0, w: 2.8, h: 5.0 },
      ]),
      1.6,
      0.1,
      4.0,
    ),
    m.limewash,
  );
  facade.position.set(0, 2.1, 10.6);
  g.add(facade);

  for (const [px, pw, ph] of [[0, 4.2, 6.6], [-5.8, 2.6, 4.8], [5.8, 2.6, 4.8]]) {
    const rec = boxMesh(pw, ph, 0.45, m.recessDark);
    rec.position.set(px, 2.1 + ph * 0.5, 10.0);
    g.add(rec);
  }
  const rose = cylMesh(1.8, 1.8, 0.4, 14, m.stainedGlass);
  rose.rotation.x = Math.PI / 2;
  rose.position.set(0, 11.8, 11.5);
  const ped = new THREE.Mesh(makeVolutePedimentGeo(18.6, 7.6, 1.6, 4.0), m.limewash);
  ped.position.set(0, 17.2, 10.6);
  const pedCross = makeCross(2.6, m.gold);
  pedCross.position.set(0, 25.0, 10.6);
  g.add(rose, ped, pedCross);

  // Twin soaring 4-story bell towers with belfries, bells & cupolas
  for (const sx of [-1, 1]) {
    const tx = sx * 12.6;
    const tBody = boxMesh(5.8, 22.0, 5.8, m.limewash, 4.0);
    tBody.position.set(tx, 13.1, 10.2);
    const tTrimA = boxMesh(6.5, 0.7, 6.5, m.ochrePlaster); tTrimA.position.set(tx, 10.0, 10.2);
    const tTrimB = boxMesh(6.5, 0.7, 6.5, m.ochrePlaster); tTrimB.position.set(tx, 17.5, 10.2);
    const tTop = boxMesh(6.5, 0.7, 6.5, m.ochrePlaster); tTop.position.set(tx, 24.0, 10.2);
    const belfry = boxMesh(4.4, 4.4, 4.4, m.limewashWarm); belfry.position.set(tx, 26.4, 10.2);
    const bOpen = boxMesh(2.0, 2.5, 4.7, m.recessDark); bOpen.position.set(tx, 26.3, 10.2);
    const bell = makeHangingBell(0.45, 0.9, m.bronze, m.wood); bell.position.set(tx, 27.6, 10.2);
    const cupola = makeCupolaDome(2.5, 3.6, m.limewash, 12); cupola.position.set(tx, 28.6, 10.2);
    const fin = makeUrnFinial(0.8, m.gold); fin.position.set(tx, 32.1, 10.2);
    g.add(tBody, tTrimA, tTrimB, tTop, belfry, bOpen, bell, cupola, fin);
  }

  // Largo de Igreja octagonal stone cross plinth & baroque street lamps
  const crossBase = cylMesh(3.0, 3.6, 1.4, 8, m.laterite, 2.5);
  crossBase.position.set(0, 1.6, 26.5);
  const sqCross = makeCross(5.2, m.limewash);
  sqCross.position.set(0, 2.3, 26.5);
  g.add(crossBase, sqCross);

  for (const [lx, lz] of [[-12, 18], [12, 18], [-12, 31], [12, 31]]) {
    const lamp = makeLanternPost(3.9, m);
    lamp.position.set(lx, 0.9, lz);
    g.add(lamp);
  }
  for (const [tx, tz] of [[-19, 25], [19, 25]]) {
    const rt = makeRainTree(0.95, m);
    rt.position.set(tx, 0.9, tz);
    g.add(rt);
  }

  return g;
}

/** 9. Margao Municipal Garden (ornate octagonal bandstand + shimmering fountain!) */
function buildMargaoMunicipalGarden(
  m: HeroMaterials,
  skirtH: number,
): { group: THREE.Group; animate: (elapsed: number) => void } {
  const g = new THREE.Group();
  g.name = 'hero-margao-garden';

  const pad = boxMesh(46, 0.8, 46, m.foliageGreen);
  pad.position.y = 0.4;
  g.add(pad);
  addRetainingSkirt(g, 46, 46, skirtH, m.lateriteDark, 4.0);

  // Radiating stone paver walkways
  const pathA = boxMesh(44, 0.25, 4.6, m.stonePaver, 3.0); pathA.position.y = 0.9;
  const pathB = boxMesh(4.6, 0.25, 44, m.stonePaver, 3.0); pathB.position.y = 0.9;
  const ring = cylMesh(10.5, 10.5, 0.26, 20, m.stonePaver, 3.5); ring.position.y = 0.92;
  g.add(pathA, pathB, ring);

  // Tiered central fountain with animated shimmering water jet
  const fBasin = cylMesh(4.6, 4.9, 0.8, 16, m.limewashWarm, 3.0); fBasin.position.y = 1.3;
  const fWater = cylMesh(4.1, 4.1, 0.25, 16, m.waterPool); fWater.position.y = 1.65;
  const fPed = cylMesh(0.6, 0.9, 2.2, 10, m.limewash); fPed.position.y = 2.6;
  const fBowl = cylMesh(1.6, 0.8, 0.45, 12, m.limewashWarm); fBowl.position.y = 3.7;
  const jet = cylMesh(0.18, 0.42, 2.4, 8, m.waterPool);
  jet.position.y = 4.9;
  g.add(fBasin, fWater, fPed, fBowl, jet);

  // Ornate white-and-teal octagonal heritage bandstand kiosk (North quadrant)
  const bx = 0;
  const bz = -14.5;
  const bBase = cylMesh(4.4, 4.7, 1.1, 8, m.stonePaver, 3.0); bBase.position.set(bx, 1.35, bz);
  const bRoof = cylMesh(0.25, 5.1, 2.4, 8, m.tealTrim, 3.0); bRoof.position.set(bx, 6.4, bz);
  const bFin = makeUrnFinial(0.6, m.gold); bFin.position.set(bx, 7.6, bz);
  g.add(bBase, bRoof, bFin);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const col = cylMesh(0.14, 0.16, 3.6, 6, m.limewash);
    col.position.set(bx + Math.cos(a) * 3.85, 3.6, bz + Math.sin(a) * 3.85);
    g.add(col);
  }
  const bandGlow = new THREE.Mesh(new THREE.SphereGeometry(0.32, 7, 5), m.lampWarm);
  bandGlow.position.set(bx, 5.1, bz);
  g.add(bandGlow);

  // Low perimeter stone wall, lush rain trees & park globe lamps
  for (const [tx, tz] of [[-14, -14], [14, -14], [-14, 14], [14, 14]]) {
    const tree = makeRainTree(1.05, m);
    tree.position.set(tx, 0.8, tz);
    g.add(tree);
  }
  for (const [lx, lz] of [[-8.5, 0], [8.5, 0], [0, 8.5], [-16, 3], [16, 3]]) {
    const lamp = makeLanternPost(3.3, m);
    lamp.position.set(lx, 0.9, lz);
    g.add(lamp);
  }

  return {
    group: g,
    animate: (elapsed: number) => {
      const s = 0.88 + Math.sin(elapsed * 5.2) * 0.16;
      jet.scale.set(1, s, 1);
      jet.position.y = 3.9 + 1.0 * s;
    },
  };
}

/** 10. Mapusa Municipal Market (iconic curved arcade pavilion + clock gate + bazaar stalls!) */
function buildMapusaMunicipalMarket(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-mapusa-market';

  const pad = boxMesh(62, 0.9, 52, m.stonePaver, 4.0);
  pad.position.y = 0.45;
  g.add(pad);
  addRetainingSkirt(g, 62, 52, skirtH, m.lateriteDark, 4.0);

  // Sweeping curved northern market arcade wings (6 angled bazaar bays!)
  const bays = 6;
  const arcR = 23;
  for (let i = 0; i < bays; i++) {
    const a = -1.05 + (i / (bays - 1)) * 2.1;
    const bx = Math.sin(a) * arcR;
    const bz = 6 - Math.cos(a) * arcR;
    const bay = boxMesh(9.4, 5.2, 8.2, m.limewashWarm, 4.0);
    bay.position.set(bx, 3.5, bz);
    bay.rotation.y = -a;
    const roof = hipRoofMesh(10.2, 9.4, 2.4, m.terracotta, 3.0);
    roof.position.set(bx, 6.1, bz);
    roof.rotation.y = -a;
    const awning = boxMesh(8.2, 0.25, 2.8, m.awnings[i % m.awnings.length]);
    awning.position.set(bx - Math.sin(a) * 4.8, 3.6, bz + Math.cos(a) * 4.8);
    awning.rotation.y = -a;
    awning.rotation.x = 0.28;
    const glow = boxMesh(6.2, 2.6, 0.35, m.windowWarm);
    glow.position.set(bx - Math.sin(a) * 4.15, 2.8, bz + Math.cos(a) * 4.15);
    glow.rotation.y = -a;
    g.add(bay, roof, awning, glow);
  }

  // Symmetrical side bazaar stall wings
  for (const sx of [-1, 1]) {
    const wing = boxMesh(9.2, 4.8, 28, m.limewash, 4.0);
    wing.position.set(sx * 24.5, 3.3, 6);
    const wRoof = hipRoofMesh(10.4, 29.4, 2.5, m.terracotta, 3.2);
    wRoof.position.set(sx * 24.5, 5.7, 6);
    g.add(wing, wRoof);
    for (let k = 0; k < 4; k++) {
      const z = -4 + k * 6.5;
      const aw = boxMesh(2.6, 0.22, 5.4, m.awnings[(k + (sx > 0 ? 2 : 0)) % m.awnings.length]);
      aw.position.set(sx * 18.8, 3.4, z);
      aw.rotation.z = sx * 0.28;
      g.add(aw);
    }
  }

  // Central covered vendor island pavilion
  const centerPav = boxMesh(18, 4.2, 12, m.concrete, 4.0);
  centerPav.position.set(0, 3.0, 4.5);
  const centerRoof = hipRoofMesh(19.6, 13.6, 2.8, m.terracotta, 3.0);
  centerRoof.position.set(0, 5.1, 4.5);
  g.add(centerPav, centerRoof);

  // Monumental whitewashed arched entry clock/bell gate (+Z main square entrance)
  const gateShape = makeArchWallShape(16.0, 9.6, [{ cx: 0, bottomY: 0, w: 6.4, h: 6.2 }]);
  const gate = new THREE.Mesh(extrudeCentered(gateShape, 3.2, 0.08, 3.5), m.limewash);
  gate.position.set(0, 0.9, 22.8);
  const clockTower = boxMesh(5.6, 5.6, 4.2, m.ochrePlaster, 3.0);
  clockTower.position.set(0, 12.6, 22.8);
  const clockFace = cylMesh(1.4, 1.4, 0.35, 16, m.lampWarm);
  clockFace.rotation.x = Math.PI / 2;
  clockFace.position.set(0, 13.0, 24.95);
  const clockRoof = hipRoofMesh(6.2, 4.8, 2.6, m.terracotta, 2.8);
  clockRoof.position.set(0, 15.4, 22.8);
  g.add(gate, clockTower, clockFace, clockRoof);

  // Overhead warm Friday Bazaar festoon string lights
  g.add(makeFestoonString(new THREE.Vector3(-18, 5.8, -2), new THREE.Vector3(18, 5.8, -2), 1.4, 8, m));
  g.add(makeFestoonString(new THREE.Vector3(-18, 5.8, 12), new THREE.Vector3(18, 5.8, 12), 1.4, 8, m));
  g.add(makeFestoonString(new THREE.Vector3(0, 5.8, -2), new THREE.Vector3(0, 7.6, 21), 1.2, 6, m));

  return g;
}

/** 11. Chapel of St. Sebastian (1818 Fontainhas heritage chapel) */
function buildStSebastianChapel(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-st-sebastian-chapel';

  const pad = boxMesh(18, 0.6, 24, m.stonePaver, 3.0);
  pad.position.y = 0.3;
  g.add(pad);
  addRetainingSkirt(g, 18, 24, skirtH, m.lateriteDark, 3.2);

  const nave = boxMesh(9.4, 6.8, 14.2, m.limewash, 3.5);
  nave.position.set(0, 4.0, -2.2);
  const roof = hipRoofMesh(10.6, 15.4, 3.0, m.terracotta, 2.8);
  roof.position.set(0, 7.4, -2.2);
  g.add(nave, roof);

  // Crisp white facade with cobalt/teal pilasters & arched entrance
  const facade = new THREE.Mesh(
    extrudeCentered(makeArchWallShape(9.8, 7.2, [{ cx: 0, bottomY: 0, w: 2.4, h: 4.0 }]), 0.9, 0.06, 3.0),
    m.limewash,
  );
  facade.position.set(0, 0.6, 4.9);
  const door = boxMesh(2.2, 3.8, 0.35, m.wood);
  door.position.set(0, 2.5, 4.65);
  for (const px of [-4.2, -1.9, 1.9, 4.2]) {
    const pil = boxMesh(0.42, 7.2, 0.35, m.tealTrim);
    pil.position.set(px, 4.2, 5.4);
    g.add(pil);
  }
  const ped = new THREE.Mesh(makeVolutePedimentGeo(9.4, 3.4, 0.9, 3.0), m.limewash);
  ped.position.set(0, 7.8, 4.9);
  const bell = makeHangingBell(0.28, 0.55, m.bronze, m.wood);
  bell.position.set(0, 9.5, 4.9);
  const cross = makeCross(1.6, m.gold);
  cross.position.set(0, 11.4, 4.9);
  const win = cylMesh(0.7, 0.7, 0.25, 10, m.stainedGlass);
  win.rotation.x = Math.PI / 2;
  win.position.set(0, 6.0, 5.4);
  g.add(facade, door, ped, bell, cross, win);

  // Tiny cobbled forecourt cross & warm wrought-iron lanterns
  const fCross = makeCross(2.8, m.limewash);
  fCross.position.set(-4.2, 0.6, 9.2);
  const lampL = makeLanternPost(3.1, m); lampL.position.set(-3.2, 0.6, 7.0);
  const lampR = makeLanternPost(3.1, m); lampR.position.set(3.2, 0.6, 7.0);
  g.add(fCross, lampL, lampR);

  return g;
}

/** 12. Maruti Mandir (Altinho/Fontainhas hilltop clear-zone!) */
function buildMarutiMandirAltinho(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-maruti-mandir';

  const court = boxMesh(26, 1.2, 24, m.stonePaver, 3.5);
  court.position.y = 0.6;
  g.add(court);
  addRetainingSkirt(g, 26, 24, skirtH, m.lateriteDark, 3.5);

  const hall = boxMesh(11.5, 5.8, 13.0, m.limewash, 3.5);
  hall.position.set(0, 4.1, 1.0);
  const band = boxMesh(12.0, 1.2, 13.5, m.saffronPlaster);
  band.position.set(0, 2.6, 1.0);
  const roof = hipRoofMesh(13.0, 14.4, 2.8, m.terracotta, 3.0);
  roof.position.set(0, 7.0, 1.0);
  const entryGlow = boxMesh(2.8, 3.8, 0.4, m.windowWarm);
  entryGlow.position.set(0, 3.2, -5.55);
  g.add(hall, band, roof, entryGlow);

  const drum = cylMesh(3.2, 3.6, 2.2, 8, m.saffronPlaster);
  drum.position.set(0, 8.8, 4.2);
  const dome = makeShikharaDome(3.1, 4.8, m.limewash);
  dome.position.set(0, 9.9, 4.2);
  const kal = makeKalasha(0.75, m.gold);
  kal.position.set(0, 14.6, 4.2);
  g.add(drum, dome, kal);

  const deep = makeDeepstambh(4, 1.3, 8.2, m);
  deep.position.set(6.8, 1.2, -6.2);
  g.add(deep);

  // Grand ridge stairway approaching from Mala/Fontainhas side
  for (let i = 0; i < 6; i++) {
    const s = boxMesh(5.6, 0.42, 0.9, m.laterite, 2.5);
    s.position.set(0, 1.0 - i * 0.25, -8.5 - i * 0.95);
    g.add(s);
  }

  return g;
}

/** 13. Dona Paula Chapel (hillside headland chapel) */
function buildDonaPaulaChapel(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-dona-paula-chapel';

  const pad = boxMesh(16, 0.8, 22, m.stonePaver, 3.0);
  pad.position.y = 0.4;
  g.add(pad);
  addRetainingSkirt(g, 16, 22, skirtH, m.lateriteDark, 3.2);

  const nave = boxMesh(8.4, 6.0, 12.6, m.limewash, 3.5);
  nave.position.set(0, 3.8, -1.8);
  const roof = hipRoofMesh(9.4, 13.8, 2.6, m.terracotta, 2.8);
  roof.position.set(0, 6.8, -1.8);
  const ped = new THREE.Mesh(makeVolutePedimentGeo(8.8, 3.2, 0.85, 3.0), m.limewash);
  ped.position.set(0, 6.8, 4.4);
  const door = boxMesh(2.2, 3.6, 0.4, m.windowWarm);
  door.position.set(0, 2.6, 4.55);
  const cross = makeCross(1.6, m.gold);
  cross.position.set(0, 10.2, 4.4);
  const lamp = makeLanternPost(3.2, m);
  lamp.position.set(-3.8, 0.8, 7.6);
  g.add(nave, roof, ped, door, cross, lamp);

  return g;
}

/** 14. Dona Paula Cliffside Pavilion (inland headland belvedere overlooking Mormugao Bay) */
function buildDonaPaulaPavilion(m: HeroMaterials, skirtH: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hero-dona-paula-pavilion';

  // Stout red-laterite rock terrace bastion + whitewashed coastal balustrade
  const bastion = boxMesh(20, 2.8, 16, m.laterite, 3.2);
  bastion.position.y = 1.4;
  g.add(bastion);
  addRetainingSkirt(g, 20, 16, Math.max(8, skirtH), m.lateriteDark, 3.5);

  const deck = boxMesh(19.6, 0.35, 15.6, m.stonePaver, 3.0);
  deck.position.y = 2.98;
  g.add(deck);
  for (const s of [-1, 1]) {
    const railZ = boxMesh(19.4, 0.9, 0.4, m.limewash); railZ.position.set(0, 3.55, s * 7.5);
    const railX = boxMesh(0.4, 0.9, 14.6, m.limewash); railX.position.set(s * 9.5, 3.55, 0);
    g.add(railZ, railX);
  }

  // Octagonal domed whitewashed Goan belvedere cupola
  const pavFloor = cylMesh(4.6, 4.8, 0.5, 8, m.limewashWarm); pavFloor.position.y = 3.35;
  const pavDome = makeCupolaDome(4.5, 3.2, m.limewash, 12); pavDome.position.y = 7.2;
  const fin = makeUrnFinial(0.7, m.gold); fin.position.y = 10.4;
  g.add(pavFloor, pavDome, fin);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const col = cylMesh(0.2, 0.24, 3.7, 7, m.limewash);
    col.position.set(Math.cos(a) * 3.85, 5.4, Math.sin(a) * 3.85);
    g.add(col);
  }
  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.32, 7, 5), m.lampWarm);
  lantern.position.y = 6.2;
  g.add(lantern);

  for (const [px, pz] of [[-7.2, -5.2], [7.2, 4.8]]) {
    const p = makePalmTree(8.2, 0.22, px + pz, m);
    p.position.set(px, 3.1, pz);
    g.add(p);
  }

  return g;
}

/** 15. Missing Laterite Bastion Forts (Alorna Fort & Corjuem Fort) */
function buildLateriteBastionFort(
  name: string,
  radius: number,
  wallH: number,
  m: HeroMaterials,
  skirtH: number,
): THREE.Group {
  const g = new THREE.Group();
  g.name = `hero-${name}`;

  const floor = boxMesh(radius * 1.9, 1.0, radius * 1.9, m.stonePaver, 4.0);
  floor.position.y = 0.5;
  g.add(floor);
  addRetainingSkirt(g, radius * 2.0, radius * 2.0, Math.max(8, skirtH), m.lateriteDark, 4.0);

  const thick = 2.6;
  const span = radius * 1.85;
  const wN = boxMesh(span, wallH, thick, m.laterite, 3.5); wN.position.set(0, 0.5 + wallH * 0.5, -radius * 0.9);
  const wE = boxMesh(thick, wallH, span, m.laterite, 3.5); wE.position.set(radius * 0.9, 0.5 + wallH * 0.5, 0);
  const wW = boxMesh(thick, wallH, span, m.laterite, 3.5); wW.position.set(-radius * 0.9, 0.5 + wallH * 0.5, 0);
  const gateWall = new THREE.Mesh(
    extrudeCentered(makeArchWallShape(span, wallH, [{ cx: 0, bottomY: 0, w: 4.0, h: 4.8 }]), thick, 0.08, 3.5),
    m.laterite,
  );
  gateWall.position.set(0, 0.5, radius * 0.9);
  g.add(wN, wE, wW, gateWall);

  // Corner circular bastion turrets + crenellated merlons
  for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const bastion = cylMesh(4.4, 4.8, wallH + 1.8, 12, m.laterite, 3.2);
    bastion.position.set(cx * radius * 0.92, 0.5 + (wallH + 1.8) * 0.5, cz * radius * 0.92);
    const cap = cylMesh(4.7, 4.7, 0.65, 12, m.lateriteDark);
    cap.position.set(cx * radius * 0.92, 0.5 + wallH + 1.8, cz * radius * 0.92);
    g.add(bastion, cap);
  }
  for (let i = -3; i <= 3; i++) {
    for (const s of [-1, 1]) {
      const mZ = boxMesh(1.6, 1.1, 1.1, m.lateriteDark);
      mZ.position.set(i * (radius * 0.22), 0.5 + wallH + 0.55, s * radius * 0.9);
      const mX = boxMesh(1.1, 1.1, 1.6, m.lateriteDark);
      mX.position.set(s * radius * 0.9, 0.5 + wallH + 0.55, i * (radius * 0.22));
      g.add(mZ, mX);
    }
  }

  // Interior guardhouse & charming whitewashed fort chapel
  const guard = boxMesh(8.8, 4.2, 5.2, m.lateriteDark, 3.2);
  guard.position.set(-radius * 0.3, 3.1, -radius * 0.28);
  const gRoof = hipRoofMesh(9.8, 6.2, 2.0, m.terracotta, 3.0);
  gRoof.position.set(-radius * 0.3, 5.2, -radius * 0.28);
  const chapel = boxMesh(5.6, 4.4, 8.2, m.limewash, 3.5);
  chapel.position.set(radius * 0.3, 3.2, -radius * 0.15);
  const cRoof = hipRoofMesh(6.4, 9.0, 2.1, m.terracotta, 2.8);
  cRoof.position.set(radius * 0.3, 5.4, -radius * 0.15);
  const cCross = makeCross(1.4, m.gold);
  cCross.position.set(radius * 0.3, 7.6, radius * 0.05);
  const lantern = makeLanternPost(3.6, m);
  lantern.position.set(3.2, 1.0, radius * 0.7);
  g.add(guard, gRoof, chapel, cRoof, cCross, lantern);

  return g;
}

/* -------------------------------------------------------------------------- */
/*  Signature Goan Beach Boardwalks, Shack Clusters, Boats & Festoon Lights   */
/* -------------------------------------------------------------------------- */

interface BeachHeroSpec {
  id: string;
  name: string;
  lat: number;
  lon: number;
  seaFacingDeg: number;
  spreadM: number;
  shacks: number;
  colorfulHuts: boolean;
  hasBoardwalkArch: boolean;
  umbrellas: number;
  towers: number;
  canoes: number;
  palms: number;
  boardwalkOnlyOffsetM?: number;
}

const HERO_BEACHES: BeachHeroSpec[] = [
  // Palolem enrichment offset slightly north along the crescent (pulled landward onto dry sand!)
  { id: 'beach-palolem-boardwalk', name: 'Palolem Beach Boardwalk & Huts', lat: 15.0110, lon: 74.0211, seaFacingDeg: 248, spreadM: 290, shacks: 5, colorfulHuts: true, hasBoardwalkArch: true, umbrellas: 8, towers: 1, canoes: 3, palms: 9, boardwalkOnlyOffsetM: -14 },
  { id: 'beach-morjim', name: 'Morjim Beach', lat: 15.6225, lon: 73.7308, seaFacingDeg: 258, spreadM: 320, shacks: 4, colorfulHuts: false, hasBoardwalkArch: true, umbrellas: 9, towers: 1, canoes: 3, palms: 7 },
  { id: 'beach-anjuna', name: 'Anjuna Beach', lat: 15.57615, lon: 73.73984, seaFacingDeg: 255, spreadM: 290, shacks: 4, colorfulHuts: true, hasBoardwalkArch: false, umbrellas: 8, towers: 1, canoes: 2, palms: 6 },
  { id: 'beach-vagator', name: 'Vagator Beach', lat: 15.5983, lon: 73.7348, seaFacingDeg: 260, spreadM: 240, shacks: 3, colorfulHuts: false, hasBoardwalkArch: false, umbrellas: 6, towers: 1, canoes: 2, palms: 6 },
  { id: 'beach-agonda', name: 'Agonda Beach', lat: 15.04258, lon: 73.98524, seaFacingDeg: 258, spreadM: 300, shacks: 4, colorfulHuts: true, hasBoardwalkArch: false, umbrellas: 7, towers: 1, canoes: 3, palms: 8 },
  { id: 'beach-colva', name: 'Colva Beach', lat: 15.27565, lon: 73.91373, seaFacingDeg: 254, spreadM: 360, shacks: 5, colorfulHuts: false, hasBoardwalkArch: true, umbrellas: 10, towers: 2, canoes: 3, palms: 8 },
  { id: 'beach-candolim', name: 'Candolim Beach', lat: 15.51788, lon: 73.7629, seaFacingDeg: 258, spreadM: 300, shacks: 4, colorfulHuts: false, hasBoardwalkArch: false, umbrellas: 8, towers: 1, canoes: 2, palms: 6 },
  { id: 'beach-benaulim', name: 'Benaulim Beach', lat: 15.25325, lon: 73.92002, seaFacingDeg: 252, spreadM: 260, shacks: 3, colorfulHuts: false, hasBoardwalkArch: false, umbrellas: 6, towers: 1, canoes: 3, palms: 6 },
  { id: 'beach-cavelossim', name: 'Cavelossim Beach', lat: 15.17105, lon: 73.94247, seaFacingDeg: 250, spreadM: 280, shacks: 3, colorfulHuts: false, hasBoardwalkArch: false, umbrellas: 7, towers: 1, canoes: 2, palms: 7 },
  // Calangute & Baga timber boardwalk promenades offset landward behind goaDistricts3D's sand shacks
  { id: 'beach-calangute-boardwalk', name: 'Calangute Beach Boardwalk', lat: 15.5426, lon: 73.7562, seaFacingDeg: 252, spreadM: 280, shacks: 3, colorfulHuts: false, hasBoardwalkArch: true, umbrellas: 0, towers: 0, canoes: 0, palms: 6, boardwalkOnlyOffsetM: -18 },
  { id: 'beach-baga-boardwalk', name: 'Baga Beach Boardwalk', lat: 15.5576, lon: 73.7510, seaFacingDeg: 262, spreadM: 250, shacks: 3, colorfulHuts: false, hasBoardwalkArch: true, umbrellas: 0, towers: 0, canoes: 0, palms: 5, boardwalkOnlyOffsetM: -18 },
];

function buildOutriggerBoat(hullMat: THREE.Material, m: HeroMaterials): THREE.Group {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(0, -3.5);
  s.quadraticCurveTo(0.7, -1.5, 0.72, 0);
  s.quadraticCurveTo(0.7, 1.7, 0, 3.7);
  s.quadraticCurveTo(-0.7, 1.7, -0.72, 0);
  s.quadraticCurveTo(-0.7, -1.5, 0, -3.5);
  const hullGeo = new THREE.ExtrudeGeometry(s, {
    depth: 0.68,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 1,
  });
  hullGeo.rotateX(-Math.PI / 2);
  const hull = new THREE.Mesh(hullGeo, hullMat);
  const float = cylMesh(0.11, 0.12, 4.3, 6, m.driftwood);
  float.rotation.x = Math.PI / 2;
  float.position.set(2.0, 0.24, 0);
  const b1 = cylMesh(0.05, 0.05, 2.2, 5, m.wood);
  b1.rotation.z = Math.PI / 2;
  b1.position.set(1.0, 0.45, -1.0);
  const b2 = cylMesh(0.05, 0.05, 2.2, 5, m.wood);
  b2.rotation.z = Math.PI / 2;
  b2.position.set(1.0, 0.45, 1.0);
  g.add(hull, float, b1, b2);
  return g;
}

function buildLifeguardTower(m: HeroMaterials): THREE.Group {
  const g = new THREE.Group();
  for (const [sx, sz] of [[-1.0, -1.0], [1.0, -1.0], [-1.0, 1.0], [1.0, 1.0]]) {
    const leg = boxMesh(0.18, 4.2, 0.18, m.wood);
    leg.position.set(sx, 1.6, sz);
    g.add(leg);
  }
  const deck = boxMesh(2.5, 0.22, 2.5, m.wood); deck.position.y = 3.1;
  const railF = boxMesh(2.5, 0.9, 0.12, m.guardYellow); railF.position.set(0, 3.65, 1.18);
  const railL = boxMesh(0.12, 0.9, 2.4, m.guardYellow); railL.position.set(-1.18, 3.65, 0);
  const railR = boxMesh(0.12, 0.9, 2.4, m.guardYellow); railR.position.set(1.18, 3.65, 0);
  const roof = boxMesh(3.1, 0.18, 3.1, m.guardRed); roof.position.set(0, 5.4, 0.1); roof.rotation.x = 0.14;
  g.add(deck, railF, railL, railR, roof);
  for (const [sx, sz] of [[-1.06, -1.06], [1.06, -1.06], [-1.06, 1.06], [1.06, 1.06]]) {
    const post = boxMesh(0.12, 2.1, 0.12, m.guardRed);
    post.position.set(sx, 4.3, sz);
    g.add(post);
  }
  return g;
}

function buildBeachBoardwalkCluster(
  spec: BeachHeroSpec,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  elevFn: (lat: number, lon: number) => number,
  m: HeroMaterials,
): THREE.Group {
  const g = new THREE.Group();
  g.name = `hero-${spec.id}`;

  const center = loc.toLocal(spec.lon, spec.lat);
  const seaRad = THREE.MathUtils.degToRad(spec.seaFacingDeg);
  const seaX = Math.sin(seaRad);
  const seaZ = Math.cos(seaRad);
  const alongX = -seaZ;
  const alongZ = seaX;
  const baseShift = spec.boardwalkOnlyOffsetM ?? 0;

  const sampleLocal = (offAlong: number, offSea: number) => {
    const dx = alongX * offAlong + seaX * (offSea + baseShift);
    const dz = alongZ * offAlong + seaZ * (offSea + baseShift);
    const lat = spec.lat + dz / M_PER_DEG_LAT;
    const lon = spec.lon + dx / M_PER_DEG_LON;
    const y = Math.max(0.45, elevFn(lat, lon));
    return { dx, dz, y };
  };

  // Continuous elevated timber boardwalk promenade segments hugging shoreline
  const segCount = 6;
  const segLen = (spec.spreadM * 0.72) / segCount;
  const poleTops: THREE.Vector3[] = [];
  for (let i = 0; i < segCount; i++) {
    const frac = (i + 0.5) / segCount - 0.5;
    const offA = frac * spec.spreadM * 0.72;
    const p = sampleLocal(offA, -16);
    const plank = boxMesh(segLen + 0.6, 0.35, 3.2, m.driftwood, 2.5);
    plank.position.set(p.dx, p.y + 0.35, p.dz);
    plank.rotation.y = seaRad;
    const stilt = boxMesh(segLen * 0.9, 2.4, 2.6, m.wood, 2.5);
    stilt.position.set(p.dx, p.y - 0.95, p.dz);
    stilt.rotation.y = seaRad;
    g.add(plank, stilt);

    const post = cylMesh(0.08, 0.1, 3.2, 5, m.wood);
    post.position.set(p.dx, p.y + 1.9, p.dz);
    g.add(post);
    poleTops.push(new THREE.Vector3(p.dx, p.y + 3.45, p.dz));
  }
  for (let i = 0; i < poleTops.length - 1; i++) {
    g.add(makeFestoonString(poleTops[i], poleTops[i + 1], 0.65, 5, m));
  }

  // Optional coastal boardwalk timber entrance arch
  if (spec.hasBoardwalkArch) {
    const p = sampleLocal(0, -24);
    const archG = new THREE.Group();
    archG.position.set(p.dx, p.y, p.dz);
    archG.rotation.y = seaRad;
    const pL = boxMesh(0.45, 4.8, 0.45, m.wood); pL.position.set(-2.8, 2.4, 0);
    const pR = boxMesh(0.45, 4.8, 0.45, m.wood); pR.position.set(2.8, 2.4, 0);
    const beam = boxMesh(6.8, 0.72, 0.7, m.guardYellow); beam.position.set(0, 4.9, 0);
    const lampL = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), m.festoonGlow); lampL.position.set(-2.2, 4.5, 0.3);
    const lampR = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), m.festoonGlow); lampR.position.set(2.2, 4.5, 0.3);
    archG.add(pL, pR, beam, lampL, lampR);
    g.add(archG);
  }

  // Signature thatched beach shacks (plus colorful Palolem/Agonda stilt huts!)
  for (let i = 0; i < spec.shacks; i++) {
    const frac = spec.shacks === 1 ? 0 : i / (spec.shacks - 1) - 0.5;
    const p = sampleLocal(frac * spec.spreadM * 0.72, -26 - (i % 2) * 3.5);
    const sh = new THREE.Group();
    sh.position.set(p.dx, p.y, p.dz);
    sh.rotation.y = seaRad + (hashSeed(i * 19 + spec.lat * 10) - 0.5) * 0.14;

    if (spec.colorfulHuts && i % 2 === 1) {
      const deck = boxMesh(5.6, 1.8, 5.2, m.wood, 2.5); deck.position.y = 0.05;
      const body = boxMesh(4.6, 2.7, 4.2, m.hutWalls[(i + Math.round(spec.lon * 10)) % m.hutWalls.length]);
      body.position.y = 2.25;
      const door = boxMesh(1.4, 2.0, 0.25, m.windowWarm); door.position.set(0, 1.9, 2.15);
      const roof = hipRoofMesh(5.8, 5.4, 2.0, m.thatch, 2.8); roof.position.y = 3.6;
      sh.add(deck, body, door, roof);
    } else {
      const deck = boxMesh(7.6, 1.6, 5.8, m.driftwood, 2.8); deck.position.y = 0.0;
      const bar = boxMesh(4.2, 1.05, 0.8, m.wood); bar.position.set(0, 1.32, 1.6);
      const back = boxMesh(6.6, 2.4, 0.3, m.wood); back.position.set(0, 2.0, -2.2);
      const glow = boxMesh(4.0, 0.65, 0.2, m.festoonGlow); glow.position.set(0, 3.05, 2.65);
      const roof = hipRoofMesh(8.4, 6.6, 2.4, m.thatch, 3.0); roof.position.y = 3.2;
      sh.add(deck, bar, back, glow, roof);
      for (const [bx, bz] of [[-3.3, -2.2], [3.3, -2.2], [-3.3, 2.2], [3.3, 2.2]]) {
        const post = cylMesh(0.11, 0.13, 2.8, 6, m.wood);
        post.position.set(bx, 2.0, bz);
        sh.add(post);
      }
    }
    g.add(sh);
  }

  // Striped sun umbrellas + twin sunbeds
  for (let i = 0; i < spec.umbrellas; i++) {
    const frac = i / Math.max(1, spec.umbrellas - 1) - 0.5;
    const p = sampleLocal(frac * spec.spreadM * 0.78, -2 + (i % 2) * 5.5);
    const u = new THREE.Group();
    u.position.set(p.dx, p.y, p.dz);
    u.rotation.y = seaRad;
    const pole = cylMesh(0.05, 0.06, 2.2, 6, m.wood); pole.position.y = 1.0;
    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(1.55, 0.58, 8),
      m.awnings[i % m.awnings.length],
    );
    canopy.position.y = 2.15;
    const bedL = boxMesh(0.75, 0.28, 1.9, m.driftwood); bedL.position.set(-0.92, 0.22, 0.3);
    const bedR = boxMesh(0.75, 0.28, 1.9, m.driftwood); bedR.position.set(0.92, 0.22, 0.3);
    u.add(pole, canopy, bedL, bedR);
    g.add(u);
  }

  // Red & yellow Drishti lifeguard watchtowers
  for (let i = 0; i < spec.towers; i++) {
    const frac = spec.towers === 1 ? 0.12 : i === 0 ? -0.32 : 0.32;
    const p = sampleLocal(frac * spec.spreadM * 0.75, 6);
    const tower = buildLifeguardTower(m);
    tower.position.set(p.dx, p.y, p.dz);
    tower.rotation.y = seaRad;
    g.add(tower);
  }

  // Traditional painted Goan fishing outrigger canoes
  for (let i = 0; i < spec.canoes; i++) {
    const frac = spec.canoes === 1 ? 0 : i / (spec.canoes - 1) - 0.5;
    const p = sampleLocal(frac * spec.spreadM * 0.56 + 14, 14);
    const boat = buildOutriggerBoat(m.boatHulls[(i + spec.canoes) % m.boatHulls.length], m);
    boat.position.set(p.dx, Math.max(0.35, p.y), p.dz);
    boat.rotation.y = seaRad + (hashSeed(i * 13 + spec.lat) - 0.5) * 0.45;
    g.add(boat);
  }

  // Flanking coconut palms framing the boardwalk
  for (let i = 0; i < spec.palms; i++) {
    const frac = i / Math.max(1, spec.palms - 1) - 0.5;
    const p = sampleLocal(frac * spec.spreadM * 0.85, -34 - (i % 2) * 4);
    const palm = makePalmTree(8.5 + hashSeed(i * 9 + spec.lon) * 3.8, 0.18, i * 17 + spec.lat, m);
    palm.position.set(p.dx, p.y, p.dz);
    g.add(palm);
  }

  // Keep reference to center so TS doesn't complain about unused local
  void center;
  return g;
}

/* -------------------------------------------------------------------------- */
/*  Lazy Place Registry & Loader                                              */
/* -------------------------------------------------------------------------- */

interface HeroPlaceRecord {
  id: string;
  name: string;
  lat: number;
  lon: number;
  searchZoom: number;
  loadRadiusM: number;
  hideRadiusM: number;
  minZoom: number;
  vectorVisible: boolean;
  x: number;
  z: number;
  built: boolean;
  group: THREE.Group | null;
  buildFn: (mats: HeroMaterials) => { group: THREE.Group; animate?: (elapsed: number) => void };
  animateFn?: (elapsed: number) => void;
}

export async function loadGoaHeroPlaces3D(
  elevFn: (lat: number, lon: number) => number,
): Promise<GoaHeroPlacesController> {
  const loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  const rootGroup = new THREE.Group();
  rootGroup.name = 'goa-hero-places-3d';

  const loader = new THREE.TextureLoader();
  const loadedTexs: THREE.Texture[] = [];
  const mats = createHeroMaterials(loader, loadedTexs);

  const records: HeroPlaceRecord[] = [];
  const addPlace = (cfg: {
    id: string;
    name: string;
    lat: number;
    lon: number;
    searchZoom: number;
    loadRadiusM: number;
    hideRadiusM: number;
    minZoom: number;
    vectorVisible: boolean;
    spanM?: number;
    rotY?: number;
    build: (m: HeroMaterials, skirtH: number) => THREE.Group | { group: THREE.Group; animate: (elapsed: number) => void };
  }) => {
    const p = loc.toLocal(cfg.lon, cfg.lat);
    records.push({
      id: cfg.id,
      name: cfg.name,
      lat: cfg.lat,
      lon: cfg.lon,
      searchZoom: cfg.searchZoom,
      loadRadiusM: cfg.loadRadiusM,
      hideRadiusM: cfg.hideRadiusM,
      minZoom: cfg.minZoom,
      vectorVisible: cfg.vectorVisible,
      x: p.x,
      z: p.z,
      built: false,
      group: null,
      buildFn: (m) => {
        const elev = sampleSiteElev(elevFn, cfg.lat, cfg.lon, cfg.spanM ?? 20);
        const res = cfg.build(m, elev.skirtH);
        const grp = res instanceof THREE.Group ? res : res.group;
        const anim = res instanceof THREE.Group ? undefined : res.animate;
        grp.position.set(p.x, elev.baseY, p.z);
        if (cfg.rotY) grp.rotation.y = cfg.rotY;
        return { group: grp, animate: anim };
      },
    });
  };

  // --- Old Goa UNESCO / Heritage missing pieces ---
  addPlace({
    id: 'arch-of-viceroys',
    name: 'Arch of Viceroys',
    lat: 15.505773,
    lon: 73.91362,
    searchZoom: 17.5,
    loadRadiusM: 6500,
    hideRadiusM: 9200,
    minZoom: 11.4,
    vectorVisible: true,
    spanM: 12,
    rotY: 0, // facing North toward Old Goa riverfront & South toward Se Cathedral
    build: (m, skirtH) => buildArchOfViceroys(m, skirtH),
  });

  addPlace({
    id: 'st-cajetan-church',
    name: 'Church of St. Cajetan',
    lat: 15.505623,
    lon: 73.915207,
    searchZoom: 17.2,
    loadRadiusM: 7500,
    hideRadiusM: 10500,
    minZoom: 11.0,
    vectorVisible: true,
    spanM: 24,
    rotY: -Math.PI / 2, // portico facing West toward Arch of Viceroys
    build: (m, skirtH) => buildChurchOfStCajetan(m, skirtH),
  });

  addPlace({
    id: 'convent-santa-monica',
    name: 'Convent of Santa Monica',
    lat: 15.501839,
    lon: 73.907651,
    searchZoom: 16.9,
    loadRadiusM: 7500,
    hideRadiusM: 10500,
    minZoom: 11.0,
    vectorVisible: true,
    spanM: 28,
    rotY: 0.12,
    build: (m, skirtH) => buildConventOfSantaMonica(m, skirtH),
  });

  // --- Ponda Temple & Heritage Core ---
  addPlace({
    id: 'shri-mangueshi-temple',
    name: 'Shri Mangueshi Temple',
    lat: 15.44485,
    lon: 73.96635,
    searchZoom: 17.0,
    loadRadiusM: 9000,
    hideRadiusM: 12500,
    minZoom: 10.8,
    vectorVisible: true,
    spanM: 26,
    rotY: 0.25,
    build: (m, skirtH) => buildShriMangueshiTemple(m, skirtH),
  });

  addPlace({
    id: 'shri-shanta-durga-temple',
    name: 'Shri Shanta Durga Temple',
    lat: 15.39615,
    lon: 73.98549,
    searchZoom: 17.0,
    loadRadiusM: 9000,
    hideRadiusM: 12500,
    minZoom: 10.8,
    vectorVisible: true,
    spanM: 26,
    rotY: -0.18,
    build: (m, skirtH) => buildShriShantaDurgaTemple(m, skirtH),
  });

  addPlace({
    id: 'safa-shahouri-mosque',
    name: 'Safa Shahouri Mosque',
    lat: 15.40645,
    lon: 74.00005,
    searchZoom: 17.1,
    loadRadiusM: 8000,
    hideRadiusM: 11000,
    minZoom: 11.0,
    vectorVisible: true,
    spanM: 24,
    rotY: 0.08,
    build: (m, skirtH) => buildSafaShahouriMosque(m, skirtH),
  });

  // --- Porvorim Civic Landmark ---
  addPlace({
    id: 'goa-legislative-assembly',
    name: 'Goa Legislative Assembly & Secretariat',
    lat: 15.50945,
    lon: 73.83735,
    searchZoom: 16.5,
    loadRadiusM: 11000,
    hideRadiusM: 14500,
    minZoom: 10.6,
    vectorVisible: true,
    spanM: 42,
    rotY: Math.PI, // sweeping facade & plaza overlooking South toward Mandovi/Panaji
    build: (m, skirtH) => {
      const grp = buildGoaLegislativeAssembly(m, skirtH);
      const flag = grp.getObjectByName('assembly-flag');
      return {
        group: grp,
        animate: (elapsed: number) => {
          if (flag) flag.rotation.y = Math.sin(elapsed * 2.2) * 0.14;
        },
      };
    },
  });

  // --- Margao Heritage Core ---
  addPlace({
    id: 'holy-spirit-church-margao',
    name: 'Holy Spirit Church & Largo de Igreja',
    lat: 15.28175,
    lon: 73.95915,
    searchZoom: 17.0,
    loadRadiusM: 9000,
    hideRadiusM: 12500,
    minZoom: 10.8,
    vectorVisible: true,
    spanM: 28,
    rotY: -0.35,
    build: (m, skirtH) => buildHolySpiritChurchMargao(m, skirtH),
  });

  addPlace({
    id: 'margao-municipal-garden',
    name: 'Margao Municipal Garden',
    lat: 15.2737,
    lon: 73.9579,
    searchZoom: 17.0,
    loadRadiusM: 7000,
    hideRadiusM: 10000,
    minZoom: 11.2,
    vectorVisible: true,
    spanM: 22,
    build: (m, skirtH) => buildMargaoMunicipalGarden(m, skirtH),
  });

  // --- Mapusa & Panaji Heritage ---
  addPlace({
    id: 'mapusa-municipal-market',
    name: 'Mapusa Municipal Market',
    lat: 15.58855,
    lon: 73.8120,
    searchZoom: 16.8,
    loadRadiusM: 8000,
    hideRadiusM: 11500,
    minZoom: 11.0,
    vectorVisible: true,
    spanM: 28,
    build: (m, skirtH) => buildMapusaMunicipalMarket(m, skirtH),
  });

  addPlace({
    id: 'st-sebastian-chapel',
    name: 'Chapel of St. Sebastian (Fontainhas)',
    lat: 15.49619,
    lon: 73.83075,
    searchZoom: 17.6,
    loadRadiusM: 4800,
    hideRadiusM: 7200,
    minZoom: 11.6,
    vectorVisible: true,
    spanM: 10,
    rotY: -Math.PI / 2, // facade facing West toward Fontainhas square
    build: (m, skirtH) => buildStSebastianChapel(m, skirtH),
  });

  addPlace({
    id: 'maruti-mandir-altinho',
    name: 'Maruti Mandir (Altinho)',
    lat: 15.496291,
    lon: 73.836382,
    searchZoom: 17.4,
    loadRadiusM: 5500,
    hideRadiusM: 8200,
    minZoom: 11.4,
    vectorVisible: true,
    spanM: 12,
    rotY: Math.PI / 2, // ridge stairway facing West toward Mala/Fontainhas
    build: (m, skirtH) => buildMarutiMandirAltinho(m, skirtH),
  });

  // --- Dona Paula Headland & Missing Forts ---
  addPlace({
    id: 'dona-paula-chapel',
    name: 'Dona Paula Chapel',
    lat: 15.455168,
    lon: 73.80335,
    searchZoom: 17.3,
    loadRadiusM: 6000,
    hideRadiusM: 8800,
    minZoom: 11.4,
    vectorVisible: true,
    spanM: 10,
    rotY: -Math.PI * 0.65,
    build: (m, skirtH) => buildDonaPaulaChapel(m, skirtH),
  });

  addPlace({
    id: 'dona-paula-pavilion',
    name: 'Dona Paula Viewpoint Pavilion',
    lat: 15.45255,
    lon: 73.80415,
    searchZoom: 17.4,
    loadRadiusM: 6500,
    hideRadiusM: 9500,
    minZoom: 11.2,
    vectorVisible: true,
    spanM: 10,
    rotY: Math.PI * 0.85,
    build: (m, skirtH) => buildDonaPaulaPavilion(m, skirtH),
  });

  addPlace({
    id: 'alorna-fort',
    name: 'Alorna Fort',
    lat: 15.70025,
    lon: 73.90546,
    searchZoom: 16.5,
    loadRadiusM: 9500,
    hideRadiusM: 13000,
    minZoom: 10.8,
    vectorVisible: true,
    spanM: 22,
    build: (m, skirtH) => buildLateriteBastionFort('alorna-fort', 21, 7.2, m, skirtH),
  });

  addPlace({
    id: 'corjuem-fort',
    name: 'Corjuem Fort',
    lat: 15.59683,
    lon: 73.89281,
    searchZoom: 16.6,
    loadRadiusM: 9000,
    hideRadiusM: 12500,
    minZoom: 10.8,
    vectorVisible: true,
    spanM: 20,
    build: (m, skirtH) => buildLateriteBastionFort('corjuem-fort', 19, 6.8, m, skirtH),
  });

  // --- Signature Beach Boardwalks, Shack Clusters, Outrigger Boats & Festoons ---
  for (const spec of HERO_BEACHES) {
    const p = loc.toLocal(spec.lon, spec.lat);
    records.push({
      id: spec.id,
      name: spec.name,
      lat: spec.lat,
      lon: spec.lon,
      searchZoom: 16.2,
      loadRadiusM: 7500,
      hideRadiusM: 10800,
      minZoom: 11.3,
      vectorVisible: false, // keep Vector map clean (no beach clutter overlapping vector shore!)
      x: p.x,
      z: p.z,
      built: false,
      group: null,
      buildFn: (m) => {
        const grp = buildBeachBoardwalkCluster(spec, loc, elevFn, m);
        grp.position.set(p.x, 0, p.z); // each prop sampled its own real DEM y!
        return { group: grp };
      },
    });
  }

  let lastTod: TimeOfDay | null = null;
  let lastRealistic: boolean | null = null;
  const disposableGeos = new Set<THREE.BufferGeometry>();

  const collectGeos = (grp: THREE.Group) => {
    grp.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false; // required for MapLibre custom Mercator projectionMatrix
        if (mesh.geometry) disposableGeos.add(mesh.geometry);
      }
    });
  };

  const getPlaceSearchEntries = () =>
    records.map((r) => ({ name: r.name, lat: r.lat, lon: r.lon, zoom: r.searchZoom }));

  const update = (
    elapsed: number,
    tod: TimeOfDay,
    camLat: number,
    camLon: number,
    camZoom: number,
    isRealistic: boolean,
  ) => {
    if (lastRealistic !== isRealistic) {
      lastRealistic = isRealistic;
      applyMaterialMode(mats, isRealistic);
      applyTodLighting(mats, tod, isRealistic);
      lastTod = tod;
    } else if (lastTod !== tod) {
      lastTod = tod;
      applyTodLighting(mats, tod, isRealistic);
    }

    const cam = loc.toLocal(camLon, camLat);
    const pending: Array<{ rec: HeroPlaceRecord; dist: number }> = [];
    let anyVisible = false;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const dx = rec.x - cam.x;
      const dz = rec.z - cam.z;
      const dist = Math.hypot(dx, dz);

      if (!rec.built) {
        if ((isRealistic || rec.vectorVisible) && dist <= rec.loadRadiusM && camZoom >= rec.minZoom) {
          pending.push({ rec, dist });
        }
        continue;
      }

      const grp = rec.group!;
      if (!isRealistic && !rec.vectorVisible) {
        grp.visible = false;
        continue;
      }

      // Distance + zoom hysteresis so places never pop or flicker on boundary pans
      if (grp.visible) {
        if (dist > rec.hideRadiusM || camZoom < rec.minZoom - 0.5) {
          grp.visible = false;
          continue;
        }
      } else {
        if (dist <= rec.loadRadiusM && camZoom >= rec.minZoom) {
          grp.visible = true;
        } else {
          continue;
        }
      }

      anyVisible = true;
      if (rec.animateFn) rec.animateFn(elapsed);
    }

    // Build at most MAX_BUILDS_PER_FRAME nearest unbuilt places so zooming stays silky smooth
    if (pending.length > 0) {
      pending.sort((a, b) => a.dist - b.dist);
      const count = Math.min(MAX_BUILDS_PER_FRAME, pending.length);
      for (let i = 0; i < count; i++) {
        const { rec } = pending[i];
        const built = rec.buildFn(mats);
        collectGeos(built.group);
        rec.group = built.group;
        rec.animateFn = built.animate;
        rec.built = true;
        rec.group.visible = isRealistic || rec.vectorVisible;
        rootGroup.add(rec.group);
        if (rec.group.visible) anyVisible = true;
      }
    }

    // Gentle living shimmer for temple deepstambh oil lamps & beach festoon bulbs at dusk/night
    if (anyVisible && (tod === 'night' || tod === 'sunset')) {
      const baseLamp = (tod === 'night' ? 3.1 : 2.1) * (isRealistic ? 1.0 : 0.85);
      mats.lampWarm.emissiveIntensity = baseLamp * (0.94 + 0.08 * Math.sin(elapsed * 4.4));
      const baseFest = (tod === 'night' ? 3.4 : 2.4) * (isRealistic ? 1.0 : 0.85);
      mats.festoonGlow.emissiveIntensity = baseFest * (0.95 + 0.07 * Math.sin(elapsed * 2.6 + 1.1));
    }
  };

  const dispose = () => {
    for (const geo of disposableGeos) geo.dispose();
    disposableGeos.clear();
    for (const mat of mats.allMats) mat.dispose();
    for (const tex of loadedTexs) tex.dispose();
    loadedTexs.length = 0;
    while (rootGroup.children.length > 0) {
      rootGroup.remove(rootGroup.children[0]);
    }
    records.length = 0;
  };

  return {
    group: rootGroup,
    getPlaceSearchEntries,
    update,
    dispose,
  };
}
