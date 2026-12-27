import type {
  ActiveRouteInfo,
  GoaMeta,
  GoaPlace,
  MajorRoad,
  MinorRoad,
  RiverPath,
} from '../types/goa';

export const VERTICAL_EXAGGERATION = 1.45;
export const WATER_LEVEL = 0.0;

export interface GoaWorldData {
  meta: GoaMeta;
  dem: Int16Array;
  majorRoads: MajorRoad[];
  minorRoads: MinorRoad[];
  rivers: RiverPath[];
  places: GoaPlace[];
  graph: RoadGraph;
  sampleHeight: (x: number, z: number) => number;
  sampleRawElev: (x: number, z: number) => number;
  sampleNormal: (x: number, z: number, out?: [number, number, number]) => [number, number, number];
  worldToLatLon: (x: number, z: number) => { lat: number; lon: number };
  latLonToWorld: (lat: number, lon: number) => { x: number; z: number };
  sampleBridgeHeight: (x: number, z: number) => number | null;
}

interface GraphEdge {
  to: number;
  dist: number;
  name: string;
}

export interface RoadGraph {
  nodesX: Float32Array;
  nodesZ: Float32Array;
  adj: GraphEdge[][];
  cellSize: number;
  grid: Map<number, number[]>;
}

interface BridgeSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y: number;
  halfW: number;
}

function hashCell(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

function decodeMinorRoadsBinary(buffer: ArrayBuffer): MinorRoad[] {
  const view = new DataView(buffer);
  let offset = 0;
  const count = view.getUint32(offset, true);
  offset += 4;
  const roads: MinorRoad[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const c = view.getUint8(offset);
    const b = view.getUint8(offset + 1);
    const nPts = view.getUint16(offset + 2, true);
    offset += 4;
    const coords = new Float32Array(nPts * 2);
    for (let j = 0; j < nPts * 2; j++) {
      coords[j] = view.getInt16(offset, true) * 2.0;
      offset += 2;
    }
    roads[i] = { c, b, p: coords };
  }
  return roads;
}

function buildRoadGraph(majorRoads: MajorRoad[]): RoadGraph {
  const cellSize = 36;
  const grid = new Map<number, number[]>();
  const nxArr: number[] = [];
  const nzArr: number[] = [];
  const adj: GraphEdge[][] = [];

  const getOrCreateNode = (x: number, z: number): number => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    let bestId = -1;
    let bestD2 = 34 * 34;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get(hashCell(cx + dx, cz + dz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const id = list[k];
          const ddx = nxArr[id] - x;
          const ddz = nzArr[id] - z;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestId = id;
          }
        }
      }
    }
    if (bestId !== -1) return bestId;
    const id = nxArr.length;
    nxArr.push(x);
    nzArr.push(z);
    adj.push([]);
    const key = hashCell(cx, cz);
    const bucket = grid.get(key);
    if (bucket) bucket.push(id);
    else grid.set(key, [id]);
    return id;
  };

  for (let i = 0; i < majorRoads.length; i++) {
    const rd = majorRoads[i];
    const pts = rd.p;
    let prev = -1;
    for (let j = 0; j < pts.length; j += 2) {
      const id = getOrCreateNode(pts[j], pts[j + 1]);
      if (prev !== -1 && prev !== id) {
        const dx = nxArr[id] - nxArr[prev];
        const dz = nzArr[id] - nzArr[prev];
        const dist = Math.hypot(dx, dz);
        const weightFactor = rd.c === 0 ? 0.85 : rd.c === 1 ? 0.92 : rd.c === 2 ? 1.0 : rd.c === 3 ? 1.15 : 1.3;
        const w = Math.max(dist * weightFactor, 1);
        const name = rd.n || rd.r || '';
        adj[prev].push({ to: id, dist: w, name });
        adj[id].push({ to: prev, dist: w, name });
      }
      prev = id;
    }
  }

  return {
    nodesX: Float32Array.from(nxArr),
    nodesZ: Float32Array.from(nzArr),
    adj,
    cellSize,
    grid,
  };
}

export function findNearestGraphNode(graph: RoadGraph, x: number, z: number): number {
  const cx = Math.floor(x / graph.cellSize);
  const cz = Math.floor(z / graph.cellSize);
  let best = -1;
  let bestD2 = Infinity;
  for (let radius = 0; radius <= 150; radius++) {
    if (best !== -1 && radius * graph.cellSize > Math.sqrt(bestD2) + graph.cellSize) break;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (radius > 0 && Math.abs(dx) !== radius && Math.abs(dz) !== radius) continue;
        const bucket = graph.grid.get(hashCell(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const id = bucket[k];
          if (graph.adj[id].length === 0) continue;
          const ddx = graph.nodesX[id] - x;
          const ddz = graph.nodesZ[id] - z;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = id;
          }
        }
      }
    }
  }
  return best;
}

export function findNearestRoadSnap(
  world: GoaWorldData,
  x: number,
  z: number,
): { x: number; z: number; yaw: number; name: string } {
  const id = findNearestGraphNode(world.graph, x, z);
  if (id === -1) return { x, z, yaw: 0, name: 'Coastal Road' };
  const nx = world.graph.nodesX[id];
  const nz = world.graph.nodesZ[id];
  const edges = world.graph.adj[id];
  let yaw = 0;
  let name = 'Goa Route';
  if (edges.length > 0) {
    const e = edges[0];
    yaw = Math.atan2(world.graph.nodesX[e.to] - nx, world.graph.nodesZ[e.to] - nz);
    name = e.name || 'Goa Highway';
  }
  return { x: nx, z: nz, yaw, name };
}

class MinHeap {
  private ids: number[] = [];
  private scores: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, score: number): void {
    this.ids.push(id);
    this.scores.push(score);
    let i = this.ids.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.scores[p] <= this.scores[i]) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): number {
    const top = this.ids[0];
    const lastId = this.ids.pop()!;
    const lastScore = this.scores.pop()!;
    if (this.ids.length > 0) {
      this.ids[0] = lastId;
      this.scores[0] = lastScore;
      let i = 0;
      const n = this.ids.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < n && this.scores[l] < this.scores[m]) m = l;
        if (r < n && this.scores[r] < this.scores[m]) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    const ti = this.ids[a];
    this.ids[a] = this.ids[b];
    this.ids[b] = ti;
    const ts = this.scores[a];
    this.scores[a] = this.scores[b];
    this.scores[b] = ts;
  }
}

export function computeGoaRoute(
  world: GoaWorldData,
  fromName: string,
  fromX: number,
  fromZ: number,
  toName: string,
  toX: number,
  toZ: number,
): ActiveRouteInfo {
  const { graph } = world;
  const start = findNearestGraphNode(graph, fromX, fromZ);
  const goal = findNearestGraphNode(graph, toX, toZ);
  if (start === -1 || goal === -1 || start === goal) {
    return {
      fromName,
      toName,
      fromX,
      fromZ,
      toX,
      toZ,
      points: [
        [fromX, fromZ],
        [toX, toZ],
      ],
      distanceKm: Math.hypot(toX - fromX, toZ - fromZ) / 1000,
      roadSummary: 'Direct Coastal Line',
    };
  }

  const n = graph.nodesX.length;
  const gScore = new Float32Array(n);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(n);
  cameFrom.fill(-1);
  const cameRoad: string[] = new Array(n);
  const closed = new Uint8Array(n);

  const gx = graph.nodesX[goal];
  const gz = graph.nodesZ[goal];
  const heap = new MinHeap();
  gScore[start] = 0;
  heap.push(start, Math.hypot(gx - graph.nodesX[start], gz - graph.nodesZ[start]) * 0.85);

  let found = false;
  let visited = 0;
  while (heap.size > 0 && visited < 40000) {
    const cur = heap.pop();
    if (cur === goal) {
      found = true;
      break;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;
    visited++;

    const edges = graph.adj[cur];
    const baseG = gScore[cur];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (closed[e.to]) continue;
      const tentative = baseG + e.dist;
      if (tentative < gScore[e.to]) {
        gScore[e.to] = tentative;
        cameFrom[e.to] = cur;
        cameRoad[e.to] = e.name;
        const h = Math.hypot(gx - graph.nodesX[e.to], gz - graph.nodesZ[e.to]) * 0.85;
        heap.push(e.to, tentative + h);
      }
    }
  }

  if (!found) {
    return {
      fromName,
      toName,
      fromX,
      fromZ,
      toX,
      toZ,
      points: [
        [fromX, fromZ],
        [toX, toZ],
      ],
      distanceKm: Math.hypot(toX - fromX, toZ - fromZ) / 1000,
      roadSummary: 'Scenic Direct Path',
    };
  }

  const points: Array<[number, number]> = [];
  const roadNames = new Set<string>();
  let totalDist = 0;
  let cur = goal;
  let prevX = graph.nodesX[cur];
  let prevZ = graph.nodesZ[cur];
  points.push([prevX, prevZ]);
  while (cameFrom[cur] !== -1) {
    const rName = cameRoad[cur];
    if (rName && roadNames.size < 3) roadNames.add(rName);
    cur = cameFrom[cur];
    const cx = graph.nodesX[cur];
    const cz = graph.nodesZ[cur];
    totalDist += Math.hypot(prevX - cx, prevZ - cz);
    points.push([cx, cz]);
    prevX = cx;
    prevZ = cz;
  }
  points.reverse();

  return {
    fromName,
    toName,
    fromX: points[0][0],
    fromZ: points[0][1],
    toX: points[points.length - 1][0],
    toZ: points[points.length - 1][1],
    points,
    distanceKm: totalDist / 1000,
    roadSummary: roadNames.size > 0 ? Array.from(roadNames).join(' · ') : 'Goa Highway Network',
  };
}

export async function loadGoaWorld(
  onProgress?: (label: string, pct: number) => void,
): Promise<GoaWorldData> {
  onProgress?.('Loading Goa terrain metadata...', 10);
  const meta: GoaMeta = await fetch('/data/goa-meta.json').then((r) => {
    if (!r.ok) throw new Error('Failed to load Goa metadata');
    return r.json();
  });

  onProgress?.('Streaming real elevation terrain & all 25,000+ Goa routes...', 35);
  const [demBuf, majorRoads, minorBuf, rivers, places] = await Promise.all([
    fetch(meta.dem.file).then((r) => r.arrayBuffer()),
    fetch('/data/goa-roads-major.json').then((r) => r.json() as Promise<MajorRoad[]>),
    fetch('/data/goa-roads-minor.bin').then((r) => r.arrayBuffer()),
    fetch('/data/goa-rivers.json').then((r) => r.json() as Promise<RiverPath[]>),
    fetch('/data/goa-places.json').then((r) => r.json() as Promise<GoaPlace[]>),
  ]);

  onProgress?.('Decoding Goa street network & building GPS graph...', 70);
  const dem = new Int16Array(demBuf);
  const minorRoads = decodeMinorRoadsBinary(minorBuf);

  const { width: dw, height: dh, scale } = meta.dem;
  const { xMin, xMax, zMin, zMax } = meta.world;
  const invW = (dw - 1) / (xMax - xMin);
  const invD = (dh - 1) / (zMax - zMin);

  const sampleRawElev = (x: number, z: number): number => {
    const fx = Math.max(0, Math.min(dw - 1.001, (x - xMin) * invW));
    const fz = Math.max(0, Math.min(dh - 1.001, (z - zMin) * invD));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const row0 = iz * dw;
    const row1 = row0 + dw;
    const h00 = dem[row0 + ix];
    const h10 = dem[row0 + ix + 1];
    const h01 = dem[row1 + ix];
    const h11 = dem[row1 + ix + 1];
    const top = h00 + (h10 - h00) * tx;
    const bot = h01 + (h11 - h01) * tx;
    return (top + (bot - top) * tz) * scale;
  };

  const sampleHeight = (x: number, z: number): number => {
    const raw = sampleRawElev(x, z);
    if (raw <= 0.2) return WATER_LEVEL;
    return raw * VERTICAL_EXAGGERATION;
  };

  // Spatial index of bridges over water so cars smoothly drive across Mandovi/Zuari bridges!
  const bridgeGrid = new Map<number, BridgeSeg[]>();
  const bCell = 200;
  for (let i = 0; i < majorRoads.length; i++) {
    const rd = majorRoads[i];
    if (rd.b !== 1) continue;
    const pts = rd.p;
    const deckY = rd.c <= 1 ? 15.0 : 10.5;
    const halfW = rd.c <= 1 ? 12.0 : 8.5;
    for (let j = 0; j < pts.length - 2; j += 2) {
      const ax = pts[j];
      const az = pts[j + 1];
      const bx = pts[j + 2];
      const bz = pts[j + 3];
      const hA = sampleHeight(ax, az);
      const hB = sampleHeight(bx, bz);
      const y = Math.max(hA, hB, deckY);
      const minCX = Math.floor((Math.min(ax, bx) - halfW) / bCell);
      const maxCX = Math.floor((Math.max(ax, bx) + halfW) / bCell);
      const minCZ = Math.floor((Math.min(az, bz) - halfW) / bCell);
      const maxCZ = Math.floor((Math.max(az, bz) + halfW) / bCell);
      const seg: BridgeSeg = { ax, az, bx, bz, y, halfW };
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = hashCell(cx, cz);
          const list = bridgeGrid.get(key);
          if (list) list.push(seg);
          else bridgeGrid.set(key, [seg]);
        }
      }
    }
  }

  const sampleBridgeHeight = (x: number, z: number): number | null => {
    const list = bridgeGrid.get(hashCell(Math.floor(x / bCell), Math.floor(z / bCell)));
    if (!list) return null;
    let bestY: number | null = null;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const l2 = dx * dx + dz * dz;
      const t = l2 < 1e-4 ? 0 : Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
      const px = s.ax + t * dx;
      const pz = s.az + t * dz;
      const d2 = (x - px) ** 2 + (z - pz) ** 2;
      if (d2 <= s.halfW * s.halfW) {
        if (bestY === null || s.y > bestY) bestY = s.y;
      }
    }
    return bestY;
  };

  const sampleNormal = (
    x: number,
    z: number,
    out: [number, number, number] = [0, 1, 0],
  ): [number, number, number] => {
    const step = 18;
    const hL = sampleHeight(x - step, z);
    const hR = sampleHeight(x + step, z);
    const hD = sampleHeight(x, z - step);
    const hU = sampleHeight(x, z + step);
    const nx = hL - hR;
    const ny = 2 * step;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    out[0] = nx / len;
    out[1] = ny / len;
    out[2] = nz / len;
    return out;
  };

  const worldToLatLon = (x: number, z: number) => ({
    lat: meta.origin.lat - z / meta.origin.mPerDegLat,
    lon: meta.origin.lon + x / meta.origin.mPerDegLon,
  });

  const latLonToWorld = (lat: number, lon: number) => ({
    x: (lon - meta.origin.lon) * meta.origin.mPerDegLon,
    z: (meta.origin.lat - lat) * meta.origin.mPerDegLat,
  });

  const graph = buildRoadGraph(majorRoads);

  return {
    meta,
    dem,
    majorRoads,
    minorRoads,
    rivers,
    places,
    graph,
    sampleHeight,
    sampleRawElev,
    sampleNormal,
    worldToLatLon,
    latLonToWorld,
    sampleBridgeHeight,
  };
}
