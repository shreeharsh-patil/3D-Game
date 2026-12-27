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

function makeAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181b20';
  ctx.fillRect(0, 0, 256, 512);
  // Subtle aggregate grain
  for (let i = 0; i < 4000; i++) {
    const v = 20 + Math.floor(Math.random() * 20);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 512, 2, 2);
  }
  // Crisp outer shoulder lines
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(10, 0, 5, 512);
  ctx.fillRect(241, 0, 5, 512);
  // Dashed lane divider
  ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
  for (let y = 0; y < 512; y += 64) {
    ctx.fillRect(125, y + 10, 6, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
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

function computeDeckHeight(
  style: BridgeSpanData['style'],
  pt: Vec2Point,
  totalDist: number,
  getElevationM?: (lat: number, lon: number) => number,
): number {
  const rampLen = Math.min(120, Math.max(25, totalDist * 0.28));
  const edgeT = Math.min(pt.dist / rampLen, (totalDist - pt.dist) / rampLen, 1);
  const ramp = 0.5 - 0.5 * Math.cos(Math.max(0, edgeT) * Math.PI);

  let baseY: number;
  if (style === 'atal_setu') {
    // High navigational clearance (25m) over Mandovi channel (15.4985..15.5055)
    const riverT = Math.max(0, Math.min(1, 1 - Math.abs(pt.lat - 15.5019) / 0.0055));
    const arch = riverT * riverT * (3 - 2 * riverT);
    baseY = 0.6 + ramp * 14.9 + arch * 12;
  } else if (style === 'new_zuari') {
    // High clearance (28m) over Zuari River shipping lane (15.4090..15.4170)
    const riverT = Math.max(0, Math.min(1, 1 - Math.abs(pt.lat - 15.4126) / 0.0062));
    const arch = riverT * riverT * (3 - 2 * riverT);
    baseY = 0.8 + ramp * 16.2 + arch * 13;
  } else if (style === 'concrete_viaduct') {
    const scale = Math.min(1, totalDist / 380);
    baseY = 0.8 + ramp * (4.2 + 8.0 * scale);
  } else {
    // Short creek bridges (e.g. Old Patto, Dom Joao de Castro) stay low & sleek; river bridges (Mandovi, Zuari, Siolim) arch higher
    const spanScale = Math.min(1, Math.max(0.2, totalDist / 540));
    baseY = 0.35 + ramp * (12.8 * spanScale);
  }

  if (getElevationM && (style === 'atal_setu' || style === 'new_zuari' || style === 'concrete_viaduct')) {
    const terr = Math.max(0, getElevationM(pt.lat, pt.lon));
    // Smoothly lift deck above coastal hills/embankments so terrain never slices through the roadway
    const blend = Math.max(0.2, ramp);
    return Math.max(baseY, terr + 1.6 * blend + 0.5);
  }
  return baseY;
}

function recordDeckSegments(
  out: BridgeDeckSeg[],
  pts: Vec2Point[],
  heights: number[],
  width: number,
): void {
  const halfW = width * 0.5 + 3.2; // generous snap margin near parapets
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
      // Orient tangent consistently northward (+Z in our local frame = North)
      const sign = dz >= 0 ? 1 : -1;
      return { pt, dir: new THREE.Vector3((dx / len) * sign, 0, (dz / len) * sign) };
    }
  }
  return null;
}

function createCrossSectionGeometry(
  pts: Vec2Point[],
  heights: number[],
  width: number,
  girderDepth: number,
  parapetH: number,
): { deckGeo: THREE.BufferGeometry; concreteGeo: THREE.BufferGeometry; railGeo: THREE.BufferGeometry } {
  const halfW = width / 2;
  const soffitHalfW = width * 0.34;

  // Road deck top surface (asphalt UV-mapped along length)
  const dPos: number[] = [];
  const dNorm: number[] = [];
  const dUv: number[] = [];
  const dIdx: number[] = [];

  // Concrete soffit + outer parapets + side fascia
  const cPos: number[] = [];
  const cIdx: number[] = [];

  // Steel top railings (thin ribbon strips)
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
    // Right-hand perpendicular in (East, North)
    return { rx: tz, rz: -tx };
  };

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const y = heights[i];
    const { rx, rz } = getRight(i);
    const vUv = p.dist / 14;

    // Deck quad vertices: Left, Right
    dPos.push(p.x - rx * halfW, y + 0.05, p.z - rz * halfW);
    dPos.push(p.x + rx * halfW, y + 0.05, p.z + rz * halfW);
    dNorm.push(0, 1, 0, 0, 1, 0);
    dUv.push(0, vUv, 1, vUv);

    if (i < pts.length - 1) {
      const b = i * 2;
      dIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }

    // 10-point concrete profile loop:
    // 0: outer-L parapet top (-halfW-0.5, y+parapetH)
    // 1: inner-L parapet top (-halfW, y+parapetH)
    // 2: inner-L curb (-halfW, y)
    // 3: outer-L deck edge (-halfW-0.6, y)
    // 4: outer-L soffit (-soffitHalfW, y-girderDepth)
    // 5: outer-R soffit (+soffitHalfW, y-girderDepth)
    // 6: outer-R deck edge (+halfW+0.6, y)
    // 7: inner-R curb (+halfW, y)
    // 8: inner-R parapet top (+halfW, y+parapetH)
    // 9: outer-R parapet top (+halfW+0.5, y+parapetH)
    const ring: Array<[number, number]> = [
      [-halfW - 0.55, y + parapetH],
      [-halfW + 0.02, y + parapetH],
      [-halfW + 0.02, y],
      [-halfW - 0.65, y - 0.35],
      [-soffitHalfW, y - girderDepth],
      [soffitHalfW, y - girderDepth],
      [halfW + 0.65, y - 0.35],
      [halfW - 0.02, y],
      [halfW - 0.02, y + parapetH],
      [halfW + 0.55, y + parapetH],
    ];
    for (const [off, py] of ring) {
      cPos.push(p.x + rx * off, py, p.z + rz * off);
    }

    if (i < pts.length - 1) {
      const base = i * 10;
      const nxt = base + 10;
      // Left parapet outer/top/inner
      cIdx.push(base + 0, base + 3, nxt + 0, base + 3, nxt + 3, nxt + 0);
      cIdx.push(base + 1, base + 0, nxt + 1, base + 0, nxt + 0, nxt + 1);
      cIdx.push(base + 2, base + 1, nxt + 2, base + 1, nxt + 1, nxt + 2);
      // Underside box girder
      cIdx.push(base + 3, base + 4, nxt + 3, base + 4, nxt + 4, nxt + 3);
      cIdx.push(base + 4, base + 5, nxt + 4, base + 5, nxt + 5, nxt + 4);
      cIdx.push(base + 5, base + 6, nxt + 5, base + 6, nxt + 6, nxt + 5);
      // Right parapet outer/top/inner
      cIdx.push(base + 6, base + 9, nxt + 6, base + 9, nxt + 9, nxt + 6);
      cIdx.push(base + 9, base + 8, nxt + 9, base + 8, nxt + 8, nxt + 9);
      cIdx.push(base + 8, base + 7, nxt + 8, base + 7, nxt + 7, nxt + 8);
    }

    // Top metallic guardrails on both parapets
    const ry0 = y + parapetH + 0.45;
    const ry1 = y + parapetH + 0.62;
    for (const sideSign of [-1, 1]) {
      const ox = sideSign * (halfW + 0.28);
      rPos.push(p.x + rx * ox, ry0, p.z + rz * ox);
      rPos.push(p.x + rx * ox, ry1, p.z + rz * ox);
    }
    if (i < pts.length - 1) {
      const rb = i * 4;
      rIdx.push(rb, rb + 1, rb + 4, rb + 1, rb + 5, rb + 4);
      rIdx.push(rb + 2, rb + 3, rb + 6, rb + 3, rb + 7, rb + 6);
    }
  }

  // Close start and end concrete box-girder caps so abutments look solid
  if (pts.length >= 2) {
    const startBase = 0;
    const endBase = (pts.length - 1) * 10;
    for (const b of [startBase, endBase]) {
      cIdx.push(
        b + 2, b + 3, b + 6,
        b + 2, b + 6, b + 7,
        b + 3, b + 4, b + 5,
        b + 3, b + 5, b + 6,
      );
    }
  }

  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
  deckGeo.setAttribute('normal', new THREE.Float32BufferAttribute(dNorm, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dUv, 2));
  deckGeo.setIndex(dIdx);

  const concreteGeo = new THREE.BufferGeometry();
  concreteGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  concreteGeo.setIndex(cIdx);
  concreteGeo.computeVertexNormals();

  const railGeo = new THREE.BufferGeometry();
  railGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  railGeo.setIndex(rIdx);
  railGeo.computeVertexNormals();

  return { deckGeo, concreteGeo, railGeo };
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
  pylonAccentMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  observatoryGlassMat: THREE.MeshPhysicalMaterial;
  boatCabinMat: THREE.MeshStandardMaterial;
  waterfallTex: THREE.CanvasTexture;
  lighthouseBeams: THREE.Object3D[];
  cruisingBoats: CruisingBoat[];
  mooredBoats: Array<{ mesh: THREE.Group; phase: number }>;
}

function addBridgePiersAndLamps(
  group: THREE.Group,
  pts: Vec2Point[],
  heights: number[],
  deckWidth: number,
  spacingM: number,
  lampSpacingM: number,
  concreteDarkMat: THREE.Material,
  steelMat: THREE.Material,
  lampMat: THREE.Material,
  isWide: boolean,
): void {
  let nextPier = 45;
  let nextLamp = 30;
  const total = pts[pts.length - 1].dist;

  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const y = heights[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const yaw = Math.atan2(tx, tz);

    if (p.dist >= nextPier && total - p.dist > 35) {
      nextPier += spacingM;
      const baseDepth = -6;
      const colH = Math.max(4, y - 2.0 - baseDepth);
      const colGeo = new THREE.CylinderGeometry(isWide ? 1.55 : 1.15, isWide ? 2.1 : 1.55, colH, 12);
      const pier = new THREE.Mesh(colGeo, concreteDarkMat);
      pier.position.set(p.x, baseDepth + colH / 2, p.z);
      group.add(pier);

      // Hammerhead pier cap under soffit
      const cap = new THREE.Mesh(new THREE.BoxGeometry(deckWidth * 0.84, 1.8, 3.6), concreteDarkMat);
      cap.position.set(p.x, y - 2.4, p.z);
      cap.rotation.y = yaw;
      group.add(cap);

      // River cutwater pile cap
      const foot = new THREE.Mesh(new THREE.BoxGeometry(isWide ? 7.8 : 5.4, 2.2, isWide ? 10.5 : 7.6), concreteDarkMat);
      foot.position.set(p.x, 0.2, p.z);
      foot.rotation.y = yaw;
      group.add(foot);
    }

    if (p.dist >= nextLamp) {
      nextLamp += lampSpacingM;
      const tl = Math.max(1e-6, Math.hypot(tx, tz));
      const rx = tz / tl;
      const rz = -tx / tl;
      for (const s of [-1, 1]) {
        const lx = p.x + rx * s * (deckWidth / 2 + 0.35);
        const lz = p.z + rz * s * (deckWidth / 2 + 0.35);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 5.8, 6), steelMat);
        pole.position.set(lx, y + 3.2, lz);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), steelMat);
        arm.position.set(lx - rx * s * 0.65, y + 6.05, lz - rz * s * 0.65);
        arm.rotation.y = yaw;
        const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.32), lampMat);
        bulb.position.set(lx - rx * s * 1.25, y + 5.95, lz - rz * s * 1.25);
        bulb.rotation.y = yaw;
        group.add(pole, arm, bulb);
      }
    }
  }
}

function buildAtalSetuBridge(
  spans: BridgeSpanData[],
  loc: ReturnType<typeof makeMercatorLocalizer>,
  deckSegs: BridgeDeckSeg[],
  materials: {
    asphaltMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteDarkMat: THREE.Material;
    pylonWhiteMat: THREE.Material;
    cableMat: THREE.Material;
    steelMat: THREE.Material;
    lampMat: THREE.Material;
    pylonAccentMat: THREE.Material;
    beaconMat: THREE.Material;
  },
  getElevationM?: (lat: number, lon: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'atal-setu-3d';

  const deckWidth = 10.6;
  const resampledPairs: Vec2Point[][] = [];

  for (const span of spans) {
    const raw = convertSpan(span.pts, loc);
    const pts = resamplePolyline(raw, 28);
    resampledPairs.push(pts);
    const total = pts[pts.length - 1].dist;
    const heights = pts.map((pt) => computeDeckHeight('atal_setu', pt, total, getElevationM));
    recordDeckSegments(deckSegs, pts, heights, deckWidth);
    const { deckGeo, concreteGeo, railGeo } = createCrossSectionGeometry(pts, heights, deckWidth, 2.4, 1.15);
    group.add(
      new THREE.Mesh(deckGeo, materials.asphaltMat),
      new THREE.Mesh(concreteGeo, materials.concreteMat),
      new THREE.Mesh(railGeo, materials.steelMat),
    );
    addBridgePiersAndLamps(group, pts, heights, deckWidth, 65, 58, materials.concreteDarkMat, materials.steelMat, materials.lampMat, true);
  }

  // Build Atal Setu's 4 iconic single-mast central cable-stayed pylons along the median!
  const towerLats = [15.4995, 15.50105, 15.5026, 15.50415];
  if (resampledPairs.length >= 2) {
    const [ptsA, ptsB] = resampledPairs;
    for (const tLat of towerLats) {
      const mA = findPointAtLat(ptsA, tLat);
      const mB = findPointAtLat(ptsB, tLat);
      if (!mA || !mB) continue;

      const midX = (mA.pt.x + mB.pt.x) * 0.5;
      const midZ = (mA.pt.z + mB.pt.z) * 0.5;
      const deckY = computeDeckHeight('atal_setu', mA.pt, ptsA[ptsA.length - 1].dist);
      const yaw = Math.atan2(mA.dir.x, mA.dir.z);
      const pylonTopY = 96;

      // Massive marine pile cap foundation spanning under both decks
      const pileCap = new THREE.Mesh(new THREE.BoxGeometry(22, 4.0, 15), materials.concreteDarkMat);
      pileCap.position.set(midX, 0.4, midZ);
      pileCap.rotation.y = yaw;
      group.add(pileCap);

      // Transverse cross-beam tying both box-girder carriageways together at the pylon
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(27, 3.6, 6.8), materials.pylonWhiteMat);
      crossBeam.position.set(midX, deckY - 1.6, midZ);
      crossBeam.rotation.y = yaw;
      group.add(crossBeam);

      // Tapered architectural white concrete pylon shaft
      const shaftLower = new THREE.Mesh(
        new THREE.BoxGeometry(4.4, deckY + 8, 5.8),
        materials.pylonWhiteMat,
      );
      shaftLower.position.set(midX, (deckY + 8) * 0.5 - 3, midZ);
      shaftLower.rotation.y = yaw;
      group.add(shaftLower);

      const upperH = pylonTopY - deckY;
      const shaftUpper = new THREE.Mesh(
        new THREE.CylinderGeometry(1.45, 2.55, upperH, 10),
        materials.pylonWhiteMat,
      );
      shaftUpper.scale.set(0.88, 1, 1.48);
      shaftUpper.position.set(midX, deckY + upperH * 0.5, midZ);
      shaftUpper.rotation.y = yaw;
      group.add(shaftUpper);

      // Sculpted architectural illuminated LED accent strips up the spine
      const accent = new THREE.Mesh(new THREE.BoxGeometry(0.68, upperH * 0.74, 4.8), materials.pylonAccentMat);
      accent.position.set(midX, deckY + upperH * 0.52, midZ);
      accent.rotation.y = yaw;
      group.add(accent);

      // Crown cap + red aviation obstruction beacon
      const crown = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 4.4), materials.steelMat);
      crown.position.set(midX, pylonTopY + 0.8, midZ);
      crown.rotation.y = yaw;
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 10), materials.beaconMat);
      beacon.position.set(midX, pylonTopY + 2.8, midZ);
      group.add(crown, beacon);

      // Fan arrays of crisp diagonal white/silver stay cables to BOTH directions along the median!
      const anchorCount = 10;
      for (const dirSign of [-1, 1]) {
        for (let k = 0; k < anchorCount; k++) {
          const frac = k / (anchorCount - 1);
          const targetDist = mA.pt.dist + dirSign * (18 + frac * 68);
          const clamped = Math.max(20, Math.min(ptsA[ptsA.length - 1].dist - 20, targetDist));
          // Sample median deck point linearly
          const aPt = findPointByDist(ptsA, clamped);
          const bPt = findPointByDist(ptsB, clamped);
          if (!aPt || !bPt) continue;

          const deckAnchorY = computeDeckHeight('atal_setu', aPt, ptsA[ptsA.length - 1].dist) + 0.5;
          const ax = (aPt.x + bPt.x) * 0.5;
          const az = (aPt.z + bPt.z) * 0.5;

          const pTop = new THREE.Vector3(midX, deckY + 26 + frac * (pylonTopY - deckY - 30), midZ);
          const pBot = new THREE.Vector3(ax, deckAnchorY, az);
          group.add(makeOrientedCylinder(pBot, pTop, 0.24, 0.24, 6, materials.cableMat));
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
  materials: {
    asphaltMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteDarkMat: THREE.Material;
    pylonWhiteMat: THREE.Material;
    cableMat: THREE.Material;
    steelMat: THREE.Material;
    lampMat: THREE.Material;
    pylonAccentMat: THREE.Material;
    beaconMat: THREE.Material;
    observatoryGlassMat: THREE.Material;
  },
  getElevationM?: (lat: number, lon: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'new-zuari-3d';

  const deckWidth = 12.2;
  const resampledPairs: Vec2Point[][] = [];

  for (const span of spans) {
    const raw = convertSpan(span.pts, loc);
    const pts = resamplePolyline(raw, 28);
    resampledPairs.push(pts);
    const total = pts[pts.length - 1].dist;
    const heights = pts.map((pt) => computeDeckHeight('new_zuari', pt, total, getElevationM));
    recordDeckSegments(deckSegs, pts, heights, deckWidth);
    const { deckGeo, concreteGeo, railGeo } = createCrossSectionGeometry(pts, heights, deckWidth, 2.8, 1.25);
    group.add(
      new THREE.Mesh(deckGeo, materials.asphaltMat),
      new THREE.Mesh(concreteGeo, materials.concreteMat),
      new THREE.Mesh(railGeo, materials.steelMat),
    );
    addBridgePiersAndLamps(group, pts, heights, deckWidth, 72, 62, materials.concreteDarkMat, materials.steelMat, materials.lampMat, true);
  }

  // Build Goa's signature twin 120m curved inverted-Y / A-frame Observatory Towers!
  const towerLats = [15.4106, 15.4140];
  if (resampledPairs.length >= 2) {
    const [ptsA, ptsB] = resampledPairs;
    for (const tLat of towerLats) {
      const mA = findPointAtLat(ptsA, tLat);
      const mB = findPointAtLat(ptsB, tLat);
      if (!mA || !mB) continue;

      const midX = (mA.pt.x + mB.pt.x) * 0.5;
      const midZ = (mA.pt.z + mB.pt.z) * 0.5;
      const deckY = computeDeckHeight('new_zuari', mA.pt, ptsA[ptsA.length - 1].dist);
      const yaw = Math.atan2(mA.dir.x, mA.dir.z);
      const towerRoot = new THREE.Group();
      towerRoot.position.set(midX, 0, midZ);
      towerRoot.rotation.y = yaw;
      group.add(towerRoot);

      // Massive twin river caissons + tie beam
      const capL = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 16), materials.concreteDarkMat);
      capL.position.set(-18.5, 0.5, 0);
      const capR = capL.clone();
      capR.position.x = 18.5;
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(42, 4.0, 7.2), materials.pylonWhiteMat);
      crossBeam.position.set(0, deckY - 1.8, 0);
      towerRoot.add(capL, capR, crossBeam);

      // Inclined twin A-frame legs curving inward to crown at 120m height!
      for (const s of [-1, 1]) {
        const lowerBot = new THREE.Vector3(s * 18.5, -5, 0);
        const lowerMid = new THREE.Vector3(s * 15.2, deckY + 2, 0);
        const upperTop = new THREE.Vector3(s * 4.8, 114, 0);
        towerRoot.add(
          makeOrientedCylinder(lowerBot, lowerMid, 2.8, 3.6, 8, materials.pylonWhiteMat),
          makeOrientedCylinder(lowerMid, upperTop, 1.85, 2.7, 8, materials.pylonWhiteMat),
        );
      }

      // Upper portal tie beam & signature elliptical GLASS OBSERVATORY VIEWING GALLERY (~98m)!
      const obsY = 98;
      const galleryFloor = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 11.2, 2.4, 24), materials.pylonWhiteMat);
      galleryFloor.scale.set(1.35, 1, 0.72);
      galleryFloor.position.set(0, obsY - 3.6, 0);
      const galleryGlass = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 12.2, 6.2, 24), materials.observatoryGlassMat);
      galleryGlass.scale.set(1.32, 1, 0.7);
      galleryGlass.position.set(0, obsY + 0.5, 0);
      const galleryRoof = new THREE.Mesh(new THREE.CylinderGeometry(13.2, 12.6, 2.0, 24), materials.steelMat);
      galleryRoof.scale.set(1.38, 1, 0.74);
      galleryRoof.position.set(0, obsY + 4.4, 0);
      const crownTie = new THREE.Mesh(new THREE.BoxGeometry(13, 3.4, 5.2), materials.pylonWhiteMat);
      crownTie.position.set(0, 114, 0);
      const lightRing = new THREE.Mesh(new THREE.TorusGeometry(10.8, 0.35, 8, 28), materials.pylonAccentMat);
      lightRing.rotation.x = Math.PI / 2;
      lightRing.scale.set(1.5, 0.78, 1);
      lightRing.position.set(0, obsY - 2.2, 0);
      towerRoot.add(galleryFloor, galleryGlass, galleryRoof, crownTie, lightRing);

      // Spire + aviation warning beacon
      for (const s of [-1, 1]) {
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.65, 12, 8), materials.steelMat);
        spire.position.set(s * 4.8, 121, 0);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 10), materials.beaconMat);
        beacon.position.set(s * 4.8, 127.5, 0);
        towerRoot.add(spire, beacon);
      }

      // Outer twin-plane fan stay cables anchoring BOTH carriageways along each leg!
      const anchorCount = 11;
      for (const sideIdx of [0, 1]) {
        const spanPts = resampledPairs[sideIdx];
        const spanTotal = spanPts[spanPts.length - 1].dist;
        const localMid = findPointAtLat(spanPts, tLat);
        if (!localMid) continue;
        const rightSign = sideIdx === 0 ? -1 : 1;

        for (const dirSign of [-1, 1]) {
          for (let k = 0; k < anchorCount; k++) {
            const frac = k / (anchorCount - 1);
            const targetDist = Math.max(25, Math.min(spanTotal - 25, localMid.pt.dist + dirSign * (24 + frac * 138)));
            const deckPt = findPointByDist(spanPts, targetDist);
            if (!deckPt) continue;
            const deckAnchorY = computeDeckHeight('new_zuari', deckPt, spanTotal) + 0.6;
            const legHeight = deckY + 26 + frac * (104 - deckY - 26);
            const legXLocal = rightSign * (15.2 - ((legHeight - (deckY + 2)) / (114 - (deckY + 2))) * (15.2 - 4.8));

            const topWorld = new THREE.Vector3(legXLocal, legHeight, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
            topWorld.x += midX;
            topWorld.z += midZ;

            const outerOffset = rightSign * (deckWidth * 0.52);
            const tx = mA.dir.x;
            const tz = mA.dir.z;
            const rx = tz;
            const rz = -tx;
            const botWorld = new THREE.Vector3(deckPt.x + rx * outerOffset, deckAnchorY, deckPt.z + rz * outerOffset);
            group.add(makeOrientedCylinder(botWorld, topWorld, 0.16, 0.16, 6, materials.cableMat));
          }
        }
      }
    }
  }

  return group;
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

function buildConcreteBridgeGroup(
  span: BridgeSpanData,
  loc: ReturnType<typeof makeMercatorLocalizer>,
  deckSegs: BridgeDeckSeg[],
  materials: {
    asphaltMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteDarkMat: THREE.Material;
    steelMat: THREE.Material;
    lampMat: THREE.Material;
  },
  getElevationM?: (lat: number, lon: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `bridge-${span.id}`;

  const raw = convertSpan(span.pts, loc);
  const pts = resamplePolyline(raw, 28);
  const total = pts[pts.length - 1].dist;
  const width = span.style === 'concrete_viaduct' ? 11.2 : 8.6;
  const heights = pts.map((pt) => computeDeckHeight(span.style, pt, total, getElevationM));
  recordDeckSegments(deckSegs, pts, heights, width);

  const { deckGeo, concreteGeo, railGeo } = createCrossSectionGeometry(pts, heights, width, 1.9, 1.0);
  group.add(
    new THREE.Mesh(deckGeo, materials.asphaltMat),
    new THREE.Mesh(concreteGeo, materials.concreteMat),
    new THREE.Mesh(railGeo, materials.steelMat),
  );
  addBridgePiersAndLamps(group, pts, heights, width, 54, 65, materials.concreteDarkMat, materials.steelMat, materials.lampMat, span.style === 'concrete_viaduct');

  return group;
}

function buildMandoviRiverboat(
  whitewash: THREE.Material,
  stripeMat: THREE.Material,
  cabinGlowMat: THREE.Material,
  steelMat: THREE.Material,
  beaconMat: THREE.Material,
  scale = 1.0,
): THREE.Group {
  const g = new THREE.Group();
  // Sculpted river cruise hull profile (bow points +Z)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-7.5, -24);
  hullShape.lineTo(7.5, -24);
  hullShape.lineTo(8.2, 12);
  hullShape.quadraticCurveTo(6.2, 26, 0, 32);
  hullShape.quadraticCurveTo(-6.2, 26, -8.2, 12);
  hullShape.closePath();

  const lowerGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 3.4, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.3, bevelSegments: 2 });
  lowerGeo.rotateX(-Math.PI / 2);
  const lowerHull = new THREE.Mesh(lowerGeo, stripeMat);
  lowerHull.position.y = -0.6;
  g.add(lowerHull);

  const deck1Geo = new THREE.ExtrudeGeometry(hullShape, { depth: 2.8, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.2, bevelSegments: 2 });
  deck1Geo.rotateX(-Math.PI / 2);
  const deck1 = new THREE.Mesh(deck1Geo, whitewash);
  deck1.scale.set(0.98, 1, 0.96);
  deck1.position.y = 2.8;
  g.add(deck1);

  // Illuminated wrap-around passenger window bands on 3 stepped casino/cruise decks
  const win1 = new THREE.Mesh(new THREE.BoxGeometry(13.6, 2.2, 34), cabinGlowMat);
  win1.position.set(0, 6.6, -2);
  const deck2 = new THREE.Mesh(new THREE.BoxGeometry(14.4, 1.0, 38), whitewash);
  deck2.position.set(0, 8.2, -1);
  const win2 = new THREE.Mesh(new THREE.BoxGeometry(11.6, 2.0, 26), cabinGlowMat);
  win2.position.set(0, 9.7, -3);
  const deck3 = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.9, 30), whitewash);
  deck3.position.set(0, 11.1, -2);
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(8.8, 2.2, 9.5), whitewash);
  bridge.position.set(0, 12.6, 6.5);
  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(9.0, 1.0, 4.0), cabinGlowMat);
  bridgeGlass.position.set(0, 12.8, 9.4);

  // Upper sun-deck awning & radar mast + navigation beacon
  const awning = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.4, 16), stripeMat);
  awning.position.set(0, 13.8, -8);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 7.5, 8), steelMat);
  mast.position.set(0, 16.5, 5.5);
  const navTop = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), beaconMat);
  navTop.position.set(0, 20.5, 5.5);

  g.add(win1, deck2, win2, deck3, bridge, bridgeGlass, awning, mast, navTop);
  g.scale.setScalar(scale);
  return g;
}

function buildFortAguada(laterite: THREE.Material, whitewash: THREE.Material, terracotta: THREE.Material, iron: THREE.Material, lampMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  // Polygonal seawall bastion ramparts
  const wallGeo = new THREE.BoxGeometry(58, 7.5, 4.5);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const w = new THREE.Mesh(wallGeo, laterite);
    w.position.set(Math.cos(a) * 34, 3.75, Math.sin(a) * 34);
    w.rotation.y = -a + Math.PI / 2;
    g.add(w);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.8, 9.2, 12), laterite);
    turret.position.set(Math.cos(a + 0.52) * 36, 4.6, Math.sin(a + 0.52) * 36);
    g.add(turret);
  }
  const innerYard = new THREE.Mesh(new THREE.CylinderGeometry(33, 35, 2.2, 6), laterite);
  innerYard.position.y = 1.1;
  g.add(innerYard);

  // Iconic cylindrical white Portuguese lighthouse tower (22m)
  const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.8, 4.2, 16), whitewash);
  basePlinth.position.y = 4.2;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.1, 18.5, 24), whitewash);
  shaft.position.y = 14.5;
  const redBand = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.35, 2.2, 24), terracotta);
  redBand.position.y = 18.5;
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(4.1, 3.3, 1.3, 24), whitewash);
  gallery.position.y = 24.1;
  const rail = new THREE.Mesh(new THREE.TorusGeometry(3.95, 0.14, 8, 24), iron);
  rail.rotation.x = Math.PI / 2;
  rail.position.y = 25.4;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.15, 3.4, 16), lampMat);
  lantern.position.y = 26.6;
  const cupola = new THREE.Mesh(new THREE.SphereGeometry(2.25, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), iron);
  cupola.position.y = 28.2;
  g.add(basePlinth, shaft, redBand, gallery, rail, lantern, cupola);

  // Rotating volumetric warm lighthouse beam
  const beamGroup = new THREE.Group();
  beamGroup.position.y = 26.6;
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe9a3,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  for (const s of [-1, 1]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(8.5, 95, 16, 1, true), beamMat);
    cone.rotation.z = s * (Math.PI / 2);
    cone.position.x = -s * 49;
    beamGroup.add(cone);
  }
  beamGroup.name = 'lighthouse-beam';
  g.add(beamGroup);
  return g;
}

function buildBasilicaBomJesus(laterite: THREE.Material, terracotta: THREE.Material, gold: THREE.Material, darkWood: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  // Long cruciform red laterite nave + pitched terracotta roof
  const nave = new THREE.Mesh(new THREE.BoxGeometry(24, 18, 56), laterite);
  nave.position.set(0, 9, -2);
  g.add(nave);

  // Pitched Mangalore tile roof
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-13.2, 0);
  roofShape.lineTo(0, 7.6);
  roofShape.lineTo(13.2, 0);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 58, bevelEnabled: false });
  roofGeo.translate(0, 17.8, -31);
  g.add(new THREE.Mesh(roofGeo, terracotta));

  // Ornate 3-tier Baroque south facade
  const fz = 26.2;
  const facadeBase = new THREE.Mesh(new THREE.BoxGeometry(25.2, 23, 2.2), laterite);
  facadeBase.position.set(0, 11.5, fz);
  g.add(facadeBase);

  // Pilasters & horizontal entablatures
  for (const ey of [7.5, 15.2, 22.8]) {
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(26.4, 1.0, 2.8), laterite);
    cornice.position.set(0, ey, fz + 0.3);
    g.add(cornice);
  }
  for (const px of [-10.5, -4.2, 4.2, 10.5]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(1.4, 22, 1.2), laterite);
    pil.position.set(px, 11, fz + 1.0);
    g.add(pil);
  }

  // Arched portal doors
  for (const dx of [-7.3, 0, 7.3]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(dx === 0 ? 4.4 : 2.8, dx === 0 ? 6.2 : 4.6, 0.8), darkWood);
    door.position.set(dx, dx === 0 ? 3.1 : 2.3, fz + 1.05);
    g.add(door);
  }

  // Curved triangular Baroque pediment + gilded cross
  const pedShape = new THREE.Shape();
  pedShape.moveTo(-11, 0);
  pedShape.quadraticCurveTo(-5.5, 3.8, -3.5, 8.2);
  pedShape.lineTo(3.5, 8.2);
  pedShape.quadraticCurveTo(5.5, 3.8, 11, 0);
  pedShape.closePath();
  const pedGeo = new THREE.ExtrudeGeometry(pedShape, { depth: 2.0, bevelEnabled: false });
  pedGeo.translate(0, 23, fz - 1.0);
  g.add(new THREE.Mesh(pedGeo, laterite));

  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.8, 0.45), gold);
  crossV.position.set(0, 32.8, fz);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.42, 0.45), gold);
  crossH.position.set(0, 33.4, fz);
  g.add(crossV, crossH);

  // Side buttresses
  for (const sx of [-13.4, 13.4]) {
    for (let bz = -22; bz <= 18; bz += 10) {
      const butt = new THREE.Mesh(new THREE.BoxGeometry(2.8, 14, 1.8), laterite);
      butt.position.set(sx, 7, bz);
      g.add(butt);
    }
  }
  return g;
}

function buildSeCathedral(whitewash: THREE.Material, basalt: THREE.Material, terracotta: THREE.Material, gold: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const nave = new THREE.Mesh(new THREE.BoxGeometry(34, 19, 68), whitewash);
  nave.position.set(0, 9.5, -4);
  g.add(nave);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-18, 0);
  roofShape.lineTo(0, 8.2);
  roofShape.lineTo(18, 0);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 70, bevelEnabled: false });
  roofGeo.translate(0, 18.8, -39);
  g.add(new THREE.Mesh(roofGeo, terracotta));

  // Grand Tuscan limewashed facade + surviving tall south bell tower (famous Goa Golden Bell!)
  const facade = new THREE.Mesh(new THREE.BoxGeometry(35.5, 24.5, 2.5), whitewash);
  facade.position.set(0, 12.25, 30.2);
  g.add(facade);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(9.6, 36, 9.6), whitewash);
  tower.position.set(-14.5, 18, 28);
  const belfryCap = new THREE.Mesh(new THREE.ConeGeometry(7.2, 5.2, 4), terracotta);
  belfryCap.rotation.y = Math.PI / 4;
  belfryCap.position.set(-14.5, 38.6, 28);
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.8, 2.2, 16), gold);
  bell.position.set(-14.5, 31.5, 28);
  g.add(tower, belfryCap, bell);

  // Dark basalt corner trims & triple portals
  for (const bx of [-17.6, -5.8, 5.8, 17.6]) {
    const quoin = new THREE.Mesh(new THREE.BoxGeometry(1.3, 24, 1.1), basalt);
    quoin.position.set(bx, 12, 31.2);
    g.add(quoin);
  }
  for (const dx of [-10.5, 0, 10.5]) {
    const port = new THREE.Mesh(new THREE.BoxGeometry(dx === 0 ? 5.2 : 3.4, dx === 0 ? 7.6 : 5.4, 0.8), basalt);
    port.position.set(dx, dx === 0 ? 3.8 : 2.7, 31.3);
    g.add(port);
  }
  return g;
}

function buildGoanFort(laterite: THREE.Material, whitewash: THREE.Material, terracotta: THREE.Material, scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  const rampartGeo = new THREE.BoxGeometry(38, 7.2, 3.8);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const w = new THREE.Mesh(rampartGeo, laterite);
    w.position.set(Math.cos(a) * 19, 3.6, Math.sin(a) * 19);
    w.rotation.y = -a + Math.PI / 2;
    g.add(w);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.9, 9.2, 12), laterite);
    turret.position.set(Math.cos(a + Math.PI / 4) * 26.5, 4.6, Math.sin(a + Math.PI / 4) * 26.5);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.8, 2.8, 12), terracotta);
    cap.position.set(turret.position.x, 10.6, turret.position.z);
    g.add(turret, cap);
  }
  // Whitewashed inner Portuguese chapel
  const chapel = new THREE.Mesh(new THREE.BoxGeometry(10, 7.5, 16), whitewash);
  chapel.position.set(0, 3.75, 0);
  const cRoof = new THREE.Mesh(new THREE.ConeGeometry(8.5, 4.0, 4), terracotta);
  cRoof.rotation.y = Math.PI / 4;
  cRoof.scale.set(0.9, 1, 1.45);
  cRoof.position.set(0, 9.5, 0);
  g.add(chapel, cRoof);
  g.scale.setScalar(scale);
  return g;
}

function buildDudhsagarFalls(basalt: THREE.Material, waterfallTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  // Stepped dark Western Ghats basalt cliff shelves (facing westward)
  const shelf1 = new THREE.Mesh(new THREE.BoxGeometry(95, 78, 38), basalt);
  shelf1.position.set(0, 39, -30);
  const shelf2 = new THREE.Mesh(new THREE.BoxGeometry(105, 95, 42), basalt);
  shelf2.position.set(0, 120, -56);
  const shelf3 = new THREE.Mesh(new THREE.BoxGeometry(118, 92, 46), basalt);
  shelf3.position.set(0, 204, -84);
  g.add(shelf1, shelf2, shelf3);

  // Iconic arched stone railway viaduct cutting across mid-tier!
  const deck = new THREE.Mesh(new THREE.BoxGeometry(116, 3.4, 9.0), basalt);
  deck.position.set(0, 118, -14);
  g.add(deck);
  for (let px = -46; px <= 46; px += 23) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(4.2, 65, 8.2), basalt);
    pier.position.set(px, 85, -14);
    g.add(pier);
  }

  // Animated multi-tier foaming white water curtains!
  const waterMat = new THREE.MeshBasicMaterial({
    map: waterfallTex,
    color: 0xf0f9ff,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  for (const [wx, wy, wz, w, h, rotX] of [
    [-10, 204, -58, 36, 98, 0.14],
    [14, 198, -56, 26, 98, 0.16],
    [-8, 120, -31, 42, 102, 0.12],
    [16, 114, -29, 28, 98, 0.15],
    [0, 42, -7, 56, 92, 0.18],
  ]) {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w, h), waterMat);
    sheet.position.set(wx, wy, wz);
    sheet.rotation.x = rotX;
    g.add(sheet);
  }

  // Plunge pool mist halo
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0xe6f6ff,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(22 + i * 3, 12, 10), mistMat);
    m.scale.set(1.6, 0.55, 1.1);
    m.position.set((i - 2.5) * 14, 10 + (i % 2) * 8, 6);
    g.add(m);
  }
  return g;
}

export async function loadGoaLandmarks3D(
  places: GoaPlace[],
  getElevationM?: (lat: number, lon: number) => number,
): Promise<GoaLandmarksController> {
  // Single shared Mercator anchor right at Atal Setu / Mandovi River (1 draw pass across Goa!)
  const anchorLng = 73.83645;
  const anchorLat = 15.5020;
  const loc = makeMercatorLocalizer(anchorLng, anchorLat);
  const scene = new THREE.Scene();
  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const asphaltTex = makeAsphaltTexture();
  const waterfallTex = makeWaterfallTexture();

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.92,
    metalness: 0.04,
    envMapIntensity: 0.22,
    side: THREE.DoubleSide,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xc8ced6,
    roughness: 0.8,
    metalness: 0.05,
    envMapIntensity: 0.35,
    side: THREE.DoubleSide,
  });
  const concreteDarkMat = new THREE.MeshStandardMaterial({
    color: 0x9aa2ab,
    roughness: 0.82,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const pylonWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f9,
    roughness: 0.45,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.3,
    metalness: 0.4,
    side: THREE.DoubleSide,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.38,
    metalness: 0.78,
    side: THREE.DoubleSide,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffd27d,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const pylonAccentMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.2,
    roughness: 0.25,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2211,
    emissiveIntensity: 2.5,
    roughness: 0.2,
  });
  const observatoryGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.55,
    metalness: 0.65,
    roughness: 0.08,
    transparent: true,
    opacity: 0.84,
    clearcoat: 1.0,
    side: THREE.DoubleSide,
  });

  const boatCabinMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: 0xffc966,
    emissiveIntensity: 1.65,
    metalness: 0.4,
    roughness: 0.16,
  });
  const navyHullMat = new THREE.MeshStandardMaterial({ color: 0x162d4c, roughness: 0.55, metalness: 0.18 });
  const crimsonHullMat = new THREE.MeshStandardMaterial({ color: 0x8f1d2c, roughness: 0.52, metalness: 0.18 });

  // Goan architectural materials
  const laterite = new THREE.MeshStandardMaterial({ color: 0x945036, roughness: 0.9, metalness: 0.04, side: THREE.DoubleSide });
  const whitewash = new THREE.MeshStandardMaterial({ color: 0xf5f0e6, roughness: 0.7, metalness: 0.02, side: THREE.DoubleSide });
  const terracotta = new THREE.MeshStandardMaterial({ color: 0xc25634, roughness: 0.8, metalness: 0.04, side: THREE.DoubleSide });
  const basalt = new THREE.MeshStandardMaterial({ color: 0x4b5159, roughness: 0.9, metalness: 0.08, side: THREE.DoubleSide });
  const gold = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.92, roughness: 0.22 });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x3a2417, roughness: 0.86 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x262d36, metalness: 0.82, roughness: 0.32, side: THREE.DoubleSide });

  const refs: LightingRefs = {
    lampMat,
    pylonAccentMat,
    beaconMat,
    observatoryGlassMat,
    boatCabinMat,
    waterfallTex,
    lighthouseBeams: [],
    cruisingBoats: [],
    mooredBoats: [],
  };

  const deckSegs: BridgeDeckSeg[] = [];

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
            {
              asphaltMat,
              concreteMat,
              concreteDarkMat,
              pylonWhiteMat,
              cableMat,
              steelMat,
              lampMat,
              pylonAccentMat,
              beaconMat,
            },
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
            {
              asphaltMat,
              concreteMat,
              concreteDarkMat,
              pylonWhiteMat,
              cableMat,
              steelMat,
              lampMat,
              pylonAccentMat,
              beaconMat,
              observatoryGlassMat,
            },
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
            {
              asphaltMat,
              concreteMat,
              concreteDarkMat,
              steelMat,
              lampMat,
            },
            getElevationM,
          ),
        );
      }
    }
  } catch (err) {
    console.warn('Could not load /data/goa-bridges.json:', err);
  }

  // Exact carriageway spawn points for iconic bridges (so Teleport puts the car dead-center on the asphalt deck!)
  const bridgeSpawns: Array<{ match: string; lat: number; lon: number; yaw: number; style: BridgeSpanData['style'] }> = [
    { match: 'atal setu', lat: 15.5020, lon: 73.83689, yaw: -0.1, style: 'atal_setu' },
    { match: 'new zuari', lat: 15.4123, lon: 73.90588, yaw: -0.05, style: 'new_zuari' },
  ];

  // 2. Mount iconic architectural 3D Goa monuments at exact OSM GPS coordinates!
  const findPlace = (q: string) => places.find((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  const addMonument = (id: string, place: GoaPlace | undefined, fallbackAltM: number, build: () => THREE.Group) => {
    if (!place) return;
    const p = loc.toLocal(place.lon, place.lat);
    const groundY = getElevationM ? Math.max(0, getElevationM(place.lat, place.lon) - 1.5) : fallbackAltM;
    const group = build();
    group.name = id;
    group.position.set(p.x, groundY, p.z);
    rootGroup.add(group);
    const beam = group.getObjectByName('lighthouse-beam');
    if (beam) refs.lighthouseBeams.push(beam);
  };

  addMonument('fort-aguada', findPlace('Fort Aguada'), 40, () => buildFortAguada(laterite, whitewash, terracotta, iron, lampMat));
  addMonument('bom-jesus', findPlace('Basilica of Bom Jesus'), 18, () => buildBasilicaBomJesus(laterite, terracotta, gold, darkWood));
  addMonument('se-cathedral', findPlace('Se Cathedral'), 18, () => buildSeCathedral(whitewash, basalt, terracotta, gold));
  addMonument('reis-magos', findPlace('Reis Magos Fort'), 8, () => buildGoanFort(laterite, whitewash, terracotta, 1.05));
  addMonument('cabo-de-rama', findPlace('Cabo de Rama Fort'), 32, () => buildGoanFort(laterite, whitewash, terracotta, 1.25));
  addMonument('terekhol-fort', findPlace('Terekhol Fort'), 24, () => buildGoanFort(laterite, whitewash, terracotta, 0.9));
  addMonument('dudhsagar-falls', findPlace('Dudhsagar Falls'), 190, () => buildDudhsagarFalls(basalt, waterfallTex));

  // 3. Iconic Mandovi River casino ships & sunset cruise vessels (Panaji waterfront!)
  const mooredSpecs: Array<{ lat: number; lon: number; rotY: number; scale: number; stripe: THREE.Material; phase: number }> = [
    { lat: 15.5017, lon: 73.8318, rotY: 1.42, scale: 1.15, stripe: navyHullMat, phase: 0.4 },
    { lat: 15.5025, lon: 73.8342, rotY: 1.5, scale: 1.0, stripe: crimsonHullMat, phase: 1.9 },
  ];
  for (const spec of mooredSpecs) {
    const p = loc.toLocal(spec.lon, spec.lat);
    const boat = buildMandoviRiverboat(whitewash, spec.stripe, boatCabinMat, steelMat, beaconMat, spec.scale);
    boat.position.set(p.x, 0.25, p.z);
    boat.rotation.y = spec.rotY;
    rootGroup.add(boat);
    refs.mooredBoats.push({ mesh: boat, phase: spec.phase });
  }

  const cruiseSpecs: Array<{ lat0: number; lon0: number; lat1: number; lon1: number; scale: number; stripe: THREE.Material; speed: number; phase: number }> = [
    { lat0: 15.5032, lon0: 73.8285, lat1: 15.5014, lon1: 73.8405, scale: 0.72, stripe: navyHullMat, speed: 0.014, phase: 0.1 },
    { lat0: 15.5048, lon0: 73.8392, lat1: 15.5042, lon1: 73.8220, scale: 0.62, stripe: crimsonHullMat, speed: 0.018, phase: 0.55 },
  ];
  for (const spec of cruiseSpecs) {
    const p0 = loc.toLocal(spec.lon0, spec.lat0);
    const p1 = loc.toLocal(spec.lon1, spec.lat1);
    const boat = buildMandoviRiverboat(whitewash, spec.stripe, boatCabinMat, steelMat, beaconMat, spec.scale);
    boat.position.set(p0.x, 0.25, p0.z);
    rootGroup.add(boat);
    refs.cruisingBoats.push({ mesh: boat, x0: p0.x, z0: p0.z, x1: p1.x, z1: p1.z, speed: spec.speed, phase: spec.phase });
  }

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
    const deckY = sampleBridgeDeckHeight(spec.lat, spec.lon) ?? (spec.style === 'new_zuari' ? 29.5 : 27.5);
    return { lat: spec.lat, lon: spec.lon, yaw: spec.yaw, altM: deckY + 0.08 };
  };

  // Single bright dual-sided coastal lighting rig for the entire Goa landmarks scene
  const hemi = new THREE.HemisphereLight(0xffe1ba, 0x3b483a, 1.35);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.5);
  sun.position.set(-200, 320, 140);
  const fill = new THREE.DirectionalLight(0xcbe4ff, 1.0);
  fill.position.set(180, 160, -140);
  scene.add(hemi, sun, fill);

  const applyLightingToScenes = (tod: TimeOfDay) => {
    const isDark = tod === 'night' || tod === 'sunset';
    refs.lampMat.emissiveIntensity = tod === 'night' ? 3.2 : tod === 'sunset' ? 2.2 : 0.45;
    refs.pylonAccentMat.emissiveIntensity = tod === 'night' ? 2.6 : tod === 'sunset' ? 1.5 : 0.25;
    refs.observatoryGlassMat.emissiveIntensity = isDark ? 1.15 : 0.35;
    refs.boatCabinMat.emissiveIntensity = tod === 'night' ? 2.8 : tod === 'sunset' ? 1.9 : 0.35;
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
    const pulse = 1.4 + Math.max(0, Math.sin(elapsed * 3.8)) * 2.4;
    refs.beaconMat.emissiveIntensity = pulse;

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
    asphaltTex.dispose();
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
