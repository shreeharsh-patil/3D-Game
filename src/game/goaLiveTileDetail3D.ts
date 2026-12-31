import { MercatorCoordinate, type Map as MapLibreMap } from 'maplibre-gl';
import * as THREE from 'three';
import type { TimeOfDay } from '../types/goa';

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;

const MIN_DETAIL_ZOOM = 14.2;
const MAX_BUILDINGS = 340;
const MAX_TREES = 180;
const BUILDING_RADIUS_M = 720;
const TREE_RADIUS_M = 620;
const REBUILD_MOVE_M = 95;
const REBUILD_THROTTLE_MS = 320;

// Clear zones around bespoke hero buildings / Panaji core / airport terminals to prevent double roofs.
const CLEAR_BOX_PANAJI = { minLat: 15.4925, maxLat: 15.5030, minLon: 73.8220, maxLon: 73.8390 };
const CLEAR_POINTS: Array<[number, number, number]> = [
  [15.50945, 73.83735, 95],   // Goa Legislative Assembly
  [15.505623, 73.915207, 68], // St. Cajetan
  [15.505773, 73.91362, 32],  // Arch of Viceroys
  [15.501839, 73.907651, 56], // Santa Monica Convent
  [15.500697, 73.911308, 60], // Basilica of Bom Jesus
  [15.503761, 73.912195, 70], // Se Cathedral
  [15.498545, 73.829736, 45], // Immaculate Conception
  [15.492416, 73.773932, 95], // Fort Aguada
  [15.496485, 73.809125, 75], // Reis Magos Fort
  [15.28175, 73.95915, 70],   // Holy Spirit Church Margao
  [15.2737, 73.9579, 45],     // Margao Municipal Garden
  [15.44485, 73.96635, 58],   // Mangueshi Temple
  [15.39615, 73.98549, 55],   // Shanta Durga Temple
  [15.40645, 74.00005, 50],   // Safa Shahouri Mosque
  [15.58855, 73.8120, 58],    // Mapusa Market
  [15.38059, 73.83266, 220],  // Dabolim Airport
  [15.73672, 73.86249, 260],  // Mopa Airport
  [15.2683, 73.9562, 130],    // Madgaon Junction
  [15.3958, 73.8141, 100],    // Vasco da Gama station
  [15.4959, 73.8396, 65],     // Panaji KTC
];

const ROOF_PALETTE: Array<[number, number, number]> = [
  [0.64, 0.25, 0.16], // Classic Mangalore terracotta
  [0.57, 0.23, 0.15], // Deep weathered clay tile
  [0.70, 0.30, 0.19], // Warm sunlit tile
  [0.44, 0.26, 0.20], // Aged brown Goa tile
];

const FLAT_ROOF_PALETTE: Array<[number, number, number]> = [
  [0.73, 0.72, 0.69], // Coastal concrete
  [0.68, 0.66, 0.62], // Warm weathered terrace
  [0.62, 0.64, 0.66], // Cool grey slab
];

const PARAPET_COLOR: [number, number, number] = [0.80, 0.77, 0.72];
const SINTEX_COLOR: [number, number, number] = [0.11, 0.12, 0.14];
const BULKHEAD_COLOR: [number, number, number] = [0.76, 0.73, 0.67];
const CORNICE_COLOR: [number, number, number] = [0.22, 0.17, 0.14];

const TOD_ROOF_TINT: Record<TimeOfDay, [number, number, number]> = {
  noon: [1.0, 1.0, 1.0],
  dawn: [1.04, 0.90, 0.86],
  sunset: [1.08, 0.82, 0.66],
  night: [0.34, 0.38, 0.50],
};

function makeLocalizer() {
  const origin = MercatorCoordinate.fromLngLat([ANCHOR_LNG, ANCHOR_LAT], 0);
  const meterUnit = origin.meterInMercatorCoordinateUnits();
  return (lon: number, lat: number): { x: number; z: number } => {
    const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
    return {
      x: (m.x - origin.x) / meterUnit,
      z: -(m.y - origin.y) / meterUnit,
    };
  };
}

function approxDistM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dy = (lat2 - lat1) * 110650;
  const dx = (lon2 - lon1) * 107272;
  return Math.hypot(dx, dy);
}

function hashSeed(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

class GeomBuilder {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];

  pushTri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    r: number, g: number, b: number,
  ): void {
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    this.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.colors.push(r, g, b, r, g, b, r, g, b);
  }

  pushQuad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    r: number, g: number, b: number,
  ): void {
    this.pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b);
    this.pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b);
  }

  pushOrientedBox(
    cx: number, baseY: number, cz: number,
    w: number, h: number, d: number,
    cosA: number, sinA: number,
    r: number, g: number, b: number,
  ): void {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * cosA - lz * sinA,
      baseY + ly,
      cz + lx * sinA + lz * cosA,
    ];
    const p0 = pt(-hw, 0, -hd);
    const p1 = pt(hw, 0, -hd);
    const p2 = pt(hw, 0, hd);
    const p3 = pt(-hw, 0, hd);
    const q0 = pt(-hw, h, -hd);
    const q1 = pt(hw, h, -hd);
    const q2 = pt(hw, h, hd);
    const q3 = pt(-hw, h, hd);
    // Top + 4 sides
    this.pushQuad(q0[0], q0[1], q0[2], q3[0], q3[1], q3[2], q2[0], q2[1], q2[2], q1[0], q1[1], q1[2], r * 1.06, g * 1.06, b * 1.06);
    this.pushQuad(p0[0], p0[1], p0[2], q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], p1[0], p1[1], p1[2], r * 0.9, g * 0.9, b * 0.9);
    this.pushQuad(p1[0], p1[1], p1[2], q1[0], q1[1], q1[2], q2[0], q2[1], q2[2], p2[0], p2[1], p2[2], r * 0.96, g * 0.96, b * 0.96);
    this.pushQuad(p2[0], p2[1], p2[2], q2[0], q2[1], q2[2], q3[0], q3[1], q3[2], p3[0], p3[1], p3[2], r * 0.86, g * 0.86, b * 0.86);
    this.pushQuad(p3[0], p3[1], p3[2], q3[0], q3[1], q3[2], q0[0], q0[1], q0[2], p0[0], p0[1], p0[2], r * 0.82, g * 0.82, b * 0.82);
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

export interface GoaLiveTileDetailController {
  group: THREE.Group;
  update: (
    map: MapLibreMap,
    tod: TimeOfDay,
    camLat: number,
    camLon: number,
    camZoom: number,
    isRealistic: boolean,
    showTrees: boolean,
    forceRebuild?: boolean,
  ) => void;
  dispose: () => void;
}

function isInHeroClearZone(lat: number, lon: number): boolean {
  if (
    lat >= CLEAR_BOX_PANAJI.minLat &&
    lat <= CLEAR_BOX_PANAJI.maxLat &&
    lon >= CLEAR_BOX_PANAJI.minLon &&
    lon <= CLEAR_BOX_PANAJI.maxLon
  ) {
    return true;
  }
  for (let i = 0; i < CLEAR_POINTS.length; i++) {
    const [plat, plon, radiusM] = CLEAR_POINTS[i];
    if (approxDistM(lat, lon, plat, plon) <= radiusM) return true;
  }
  return false;
}

export function createGoaLiveTileDetail3D(
  elevFn: (lat: number, lon: number) => number,
): GoaLiveTileDetailController {
  const group = new THREE.Group();
  group.name = 'goa-live-tile-detail-3d';
  const toLocal = makeLocalizer();

  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const propMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });

  const roofMesh = new THREE.Mesh(new THREE.BufferGeometry(), roofMat);
  roofMesh.frustumCulled = false;
  roofMesh.visible = false;

  const propMesh = new THREE.Mesh(new THREE.BufferGeometry(), propMat);
  propMesh.frustumCulled = false;
  propMesh.visible = false;

  // Instanced roadside & neighbourhood trees (just 2 draw calls for 180 trees!)
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.30, 4.4, 5);
  trunkGeo.translate(0, 2.2, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4632,
    roughness: 0.92,
    metalness: 0.0,
  });
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_TREES);
  trunkInst.count = 0;
  trunkInst.frustumCulled = false;
  trunkInst.name = 'live-tile-tree-trunks';

  const crownGeo = new THREE.DodecahedronGeometry(2.6, 0);
  crownGeo.scale(1.18, 0.74, 1.18);
  crownGeo.translate(0, 5.2, 0);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
  });
  const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, MAX_TREES);
  crownInst.count = 0;
  crownInst.frustumCulled = false;
  crownInst.name = 'live-tile-tree-crowns';

  group.add(roofMesh, propMesh, trunkInst, crownInst);

  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpColor = new THREE.Color();

  let lastRebuildLat = 0;
  let lastRebuildLon = 0;
  let lastRebuildMs = 0;
  let lastZoomBucket = -1;
  let hasBuilt = false;
  let lastTod: TimeOfDay = 'noon';

  const applyTodTint = (tod: TimeOfDay) => {
    const [tr, tg, tb] = TOD_ROOF_TINT[tod];
    roofMat.color.setRGB(tr, tg, tb);
    propMat.color.setRGB(tr, tg, tb);
    trunkMat.color.setRGB(0.36 * tr, 0.27 * tg, 0.20 * tb);
  };
  applyTodTint(lastTod);

  const rebuildFromLiveTiles = (
    map: MapLibreMap,
    camLat: number,
    camLon: number,
    tod: TimeOfDay,
  ) => {
    let rawBuildings: ReturnType<MapLibreMap['querySourceFeatures']> = [];
    let rawRoads: ReturnType<MapLibreMap['querySourceFeatures']> = [];
    try {
      rawBuildings = map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' });
      rawRoads = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' });
    } catch {
      return false;
    }
    if (rawBuildings.length === 0 && rawRoads.length === 0) {
      return false;
    }

    const seen = new Set<string>();
    const candidates: Array<{
      lat: number;
      lon: number;
      distM: number;
      height: number;
      ring: Array<[number, number]>;
    }> = [];

    for (let i = 0; i < rawBuildings.length; i++) {
      const f = rawBuildings[i];
      const props = (f.properties ?? {}) as Record<string, unknown>;
      if (props.hide_3d !== undefined && props.hide_3d !== null) continue;
      const geom = f.geometry;
      if (!geom) continue;
      const ring =
        geom.type === 'Polygon'
          ? (geom.coordinates[0] as Array<[number, number]> | undefined)
          : geom.type === 'MultiPolygon'
            ? (geom.coordinates[0]?.[0] as Array<[number, number]> | undefined)
            : undefined;
      if (!ring || ring.length < 4) continue;

      let sLat = 0;
      let sLon = 0;
      const n = ring.length - 1;
      for (let j = 0; j < n; j++) {
        sLon += ring[j][0];
        sLat += ring[j][1];
      }
      const cLon = sLon / n;
      const cLat = sLat / n;
      const distM = approxDistM(camLat, camLon, cLat, cLon);
      if (distM > BUILDING_RADIUS_M) continue;
      if (isInHeroClearZone(cLat, cLon)) continue;

      const dedupeKey = `${Math.round(cLat * 45000)}:${Math.round(cLon * 45000)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const hRaw = Number(props.render_height ?? props.height ?? 6.5);
      const height = Number.isFinite(hRaw) ? Math.max(3.2, Math.min(85, hRaw)) : 6.5;
      candidates.push({ lat: cLat, lon: cLon, distM, height, ring });
    }

    candidates.sort((a, b) => a.distM - b.distM);
    const chosen = candidates.slice(0, MAX_BUILDINGS);

    const roofBuilder = new GeomBuilder();
    const propBuilder = new GeomBuilder();

    for (let i = 0; i < chosen.length; i++) {
      const b = chosen[i];
      const baseY = Math.max(0, elevFn(b.lat, b.lon));
      const topY = baseY + b.height;
      const center = toLocal(b.lon, b.lat);

      // Convert ring to local XZ and determine dominant orientation from longest edge
      const n = b.ring.length - 1;
      let bestLen = 0;
      let axisX = 1;
      let axisZ = 0;
      const pts: Array<[number, number]> = new Array(n);
      for (let j = 0; j < n; j++) {
        const p = toLocal(b.ring[j][0], b.ring[j][1]);
        pts[j] = [p.x - center.x, p.z - center.z];
      }
      for (let j = 0; j < n; j++) {
        const a = pts[j];
        const c = pts[(j + 1) % n];
        const dx = c[0] - a[0];
        const dz = c[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len > bestLen) {
          bestLen = len;
          axisX = dx / len;
          axisZ = dz / len;
        }
      }
      const perpX = -axisZ;
      const perpZ = axisX;

      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (let j = 0; j < n; j++) {
        const u = pts[j][0] * axisX + pts[j][1] * axisZ;
        const v = pts[j][0] * perpX + pts[j][1] * perpZ;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }

      const lenU = maxU - minU;
      const lenV = maxV - minV;
      if (lenU < 3.0 || lenV < 3.0 || lenU > 120 || lenV > 120) continue;

      const uMid = (minU + maxU) * 0.5;
      const vMid = (minV + maxV) * 0.5;
      const rcx = center.x + uMid * axisX + vMid * perpX;
      const rcz = center.z + uMid * axisZ + vMid * perpZ;
      const cosA = axisX;
      const sinA = axisZ;
      const seed = hashSeed(Math.round(b.lat * 10000), Math.round(b.lon * 10000));

      const toWorld = (u: number, v: number, y: number): [number, number, number] => [
        rcx + u * cosA - v * sinA,
        y,
        rcz + u * sinA + v * cosA,
      ];

      if (b.height < 11.8 && Math.min(lenU, lenV) <= 20 && Math.max(lenU, lenV) <= 34 && b.ring.length <= 7) {
        // Real overhanging pitched Mangalore terracotta hip roof!
        const [rr, rg, rb] = ROOF_PALETTE[Math.floor(seed * ROOF_PALETTE.length) % ROOF_PALETTE.length];
        const over = 0.58;
        const hw = Math.max(lenU, lenV) * 0.5 + over;
        const hd = Math.min(lenU, lenV) * 0.5 + over;
        const swap = lenV > lenU;
        const rx = swap ? sinA : cosA;
        const rz = swap ? -cosA : sinA;
        const rw = (u: number, v: number, y: number): [number, number, number] => [
          rcx + u * rx - v * rz,
          y,
          rcz + u * rz + v * rx,
        ];

        const eaveY = topY - 0.15;
        const ridgeH = Math.max(1.15, Math.min(2.85, hd * 0.34));
        const ridgeHalf = Math.max(0.4, hw - hd * 0.72);

        // Dark eaves soffit/cornice skirt dropping 0.9m into wall top so roofs never float on slopes
        propBuilder.pushOrientedBox(
          rcx, eaveY - 0.9, rcz,
          hw * 2 - 0.12, 0.95, hd * 2 - 0.12,
          rx, rz,
          CORNICE_COLOR[0], CORNICE_COLOR[1], CORNICE_COLOR[2],
        );

        const c0 = rw(-hw, -hd, eaveY);
        const c1 = rw(hw, -hd, eaveY);
        const c2 = rw(hw, hd, eaveY);
        const c3 = rw(-hw, hd, eaveY);
        const r0 = rw(-ridgeHalf, 0, eaveY + ridgeH);
        const r1 = rw(ridgeHalf, 0, eaveY + ridgeH);

        // 2 main hip slopes + 2 gable/hip triangles with directional sun shading bias
        roofBuilder.pushQuad(c0[0], c0[1], c0[2], r0[0], r0[1], r0[2], r1[0], r1[1], r1[2], c1[0], c1[1], c1[2], rr * 1.06, rg * 1.06, rb * 1.06);
        roofBuilder.pushQuad(c2[0], c2[1], c2[2], r1[0], r1[1], r1[2], r0[0], r0[1], r0[2], c3[0], c3[1], c3[2], rr * 0.86, rg * 0.86, rb * 0.86);
        roofBuilder.pushTri(c1[0], c1[1], c1[2], r1[0], r1[1], r1[2], c2[0], c2[1], c2[2], rr * 0.95, rg * 0.95, rb * 0.95);
        roofBuilder.pushTri(c3[0], c3[1], c3[2], r0[0], r0[1], r0[2], c0[0], c0[1], c0[2], rr * 0.78, rg * 0.78, rb * 0.78);
      } else {
        // Apartment / commercial flat terrace slab + parapet + Sintex water tank + stair bulkhead
        const [fr, fg, fb] = FLAT_ROOF_PALETTE[Math.floor(seed * FLAT_ROOF_PALETTE.length) % FLAT_ROOF_PALETTE.length];
        const hw = lenU * 0.5;
        const hd = lenV * 0.5;
        const pH = 0.85;
        const t = 0.35;
        const deckY = topY + 0.08;

        // Raised terrace cap
        propBuilder.pushOrientedBox(rcx, topY - 0.55, rcz, lenU + 0.25, 0.65, lenV + 0.25, cosA, sinA, fr, fg, fb);

        // Perimeter parapet rim
        propBuilder.pushOrientedBox(
          ...(() => {
            const p = toWorld(0, -hd + t * 0.5, deckY);
            return [p[0], p[1], p[2]] as [number, number, number];
          })(),
          lenU + 0.2, pH, t, cosA, sinA, PARAPET_COLOR[0], PARAPET_COLOR[1], PARAPET_COLOR[2],
        );
        propBuilder.pushOrientedBox(
          ...(() => {
            const p = toWorld(0, hd - t * 0.5, deckY);
            return [p[0], p[1], p[2]] as [number, number, number];
          })(),
          lenU + 0.2, pH, t, cosA, sinA, PARAPET_COLOR[0], PARAPET_COLOR[1], PARAPET_COLOR[2],
        );
        propBuilder.pushOrientedBox(
          ...(() => {
            const p = toWorld(-hw + t * 0.5, 0, deckY);
            return [p[0], p[1], p[2]] as [number, number, number];
          })(),
          t, pH, lenV, cosA, sinA, PARAPET_COLOR[0], PARAPET_COLOR[1], PARAPET_COLOR[2],
        );
        propBuilder.pushOrientedBox(
          ...(() => {
            const p = toWorld(hw - t * 0.5, 0, deckY);
            return [p[0], p[1], p[2]] as [number, number, number];
          })(),
          t, pH, lenV, cosA, sinA, PARAPET_COLOR[0], PARAPET_COLOR[1], PARAPET_COLOR[2],
        );

        // Stair bulkhead + black Sintex water tank on coastal apartment blocks
        if (seed > 0.42 && lenU > 7 && lenV > 6) {
          const bp = toWorld((seed - 0.5) * hw * 0.45, (hashSeed(i, 7) - 0.5) * hd * 0.4, deckY);
          propBuilder.pushOrientedBox(bp[0], bp[1], bp[2], 3.2, 2.3, 2.8, cosA, sinA, BULKHEAD_COLOR[0], BULKHEAD_COLOR[1], BULKHEAD_COLOR[2]);
        }
        if (seed > 0.35 && lenU > 5 && lenV > 5) {
          const tp = toWorld(-hw * 0.25, hd * 0.2, deckY);
          propBuilder.pushOrientedBox(tp[0], tp[1], tp[2], 1.35, 1.5, 1.35, cosA, sinA, SINTEX_COLOR[0], SINTEX_COLOR[1], SINTEX_COLOR[2]);
        }
      }
    }

    const newRoofGeo = roofBuilder.toGeometry();
    const newPropGeo = propBuilder.toGeometry();
    roofMesh.geometry.dispose();
    propMesh.geometry.dispose();
    if (newRoofGeo) {
      roofMesh.geometry = newRoofGeo;
      roofMesh.visible = true;
    } else {
      roofMesh.geometry = new THREE.BufferGeometry();
      roofMesh.visible = false;
    }
    if (newPropGeo) {
      propMesh.geometry = newPropGeo;
      propMesh.visible = true;
    } else {
      propMesh.geometry = new THREE.BufferGeometry();
      propMesh.visible = false;
    }

    // Scatter crisp 3D roadside tropical rain trees & avenue canopies along live OSM roads!
    let treeCount = 0;
    const seenTrees = new Set<string>();
    const [tr, tg, tb] = TOD_ROOF_TINT[tod];

    for (let i = 0; i < rawRoads.length && treeCount < MAX_TREES; i++) {
      const f = rawRoads[i];
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const cls = String(props.class ?? '');
      if (cls !== 'primary' && cls !== 'secondary' && cls !== 'tertiary' && cls !== 'minor') continue;
      if (props.brunnel === 'bridge' || props.brunnel === 'tunnel') continue;
      const geom = f.geometry;
      if (!geom || geom.type !== 'LineString') continue;
      const coords = geom.coordinates as Array<[number, number]>;
      if (coords.length < 2) continue;

      const offsetM = cls === 'primary' ? 8.5 : cls === 'secondary' ? 7.2 : 5.6;

      for (let j = 0; j < coords.length - 1 && treeCount < MAX_TREES; j++) {
        const a = coords[j];
        const b = coords[j + 1];
        const midLat = (a[1] + b[1]) * 0.5;
        const midLon = (a[0] + b[0]) * 0.5;
        if (approxDistM(camLat, camLon, midLat, midLon) > TREE_RADIUS_M) continue;
        if (isInHeroClearZone(midLat, midLon)) continue;

        const pa = toLocal(a[0], a[1]);
        const pb = toLocal(b[0], b[1]);
        const dx = pb.x - pa.x;
        const dz = pb.z - pa.z;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 18) continue;

        const nx = -dz / segLen;
        const nz = dx / segLen;
        const side = ((i + j) % 2 === 0 ? 1 : -1) * offsetM;
        const tx = (pa.x + pb.x) * 0.5 + nx * side;
        const tz = (pa.z + pb.z) * 0.5 + nz * side;
        const treeKey = `${Math.round(tx / 22)}:${Math.round(tz / 22)}`;
        if (seenTrees.has(treeKey)) continue;
        seenTrees.add(treeKey);

        const tLat = midLat + (nz * side) / 110650;
        const tLon = midLon + (nx * side) / 107272;
        const ty = Math.max(0, elevFn(tLat, tLon));
        if (ty < 0.8) continue; // avoid placing trees inside rivers/sea

        const seed = hashSeed(Math.round(tx), Math.round(tz));
        const sc = 0.78 + seed * 0.58;
        tmpPos.set(tx, ty - 0.15, tz);
        tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), seed * Math.PI * 2);
        tmpScale.set(sc, sc * (0.9 + seed * 0.3), sc);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        trunkInst.setMatrixAt(treeCount, tmpMat);
        crownInst.setMatrixAt(treeCount, tmpMat);

        const gVar = 0.32 + seed * 0.18;
        tmpColor.setRGB(0.16 * tr, gVar * tg, 0.14 * tb);
        crownInst.setColorAt(treeCount, tmpColor);
        treeCount++;
      }
    }

    trunkInst.count = treeCount;
    crownInst.count = treeCount;
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    return true;
  };

  return {
    group,
    update(map, tod, camLat, camLon, camZoom, isRealistic, showTrees, forceRebuild = false) {
      if (tod !== lastTod) {
        lastTod = tod;
        applyTodTint(tod);
      }

      if (!isRealistic || camZoom < MIN_DETAIL_ZOOM) {
        group.visible = false;
        return;
      }

      group.visible = true;
      trunkInst.visible = showTrees;
      crownInst.visible = showTrees;

      const now = performance.now();
      const movedM = hasBuilt ? approxDistM(lastRebuildLat, lastRebuildLon, camLat, camLon) : Infinity;
      const zoomBucket = Math.floor(camZoom * 2);
      const needsBuild =
        forceRebuild ||
        !hasBuilt ||
        movedM >= REBUILD_MOVE_M ||
        Math.abs(zoomBucket - lastZoomBucket) >= 2;

      if (needsBuild && now - lastRebuildMs >= REBUILD_THROTTLE_MS) {
        lastRebuildMs = now;
        const ok = rebuildFromLiveTiles(map, camLat, camLon, tod);
        if (ok) {
          lastRebuildLat = camLat;
          lastRebuildLon = camLon;
          lastZoomBucket = zoomBucket;
          hasBuilt = true;
        }
      }
    },
    dispose() {
      roofMesh.geometry.dispose();
      propMesh.geometry.dispose();
      roofMat.dispose();
      propMat.dispose();
      trunkGeo.dispose();
      trunkMat.dispose();
      crownGeo.dispose();
      crownMat.dispose();
    },
  };
}
