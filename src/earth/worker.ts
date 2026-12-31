/// <reference lib="webworker" />
import { addBuilding, hash, readRoof } from './buildings';
import { tileOrigin, tileSize } from './geo';
import { gunzip, sampleCubic } from './heightCodec';
import { Mat, MeshBuilder, POS_UNIT } from './meshBuilder';
import type { CityJob, CityResult, HeightPatch, Job, Result, TreeSet } from './protocol';

const HOSTS = ['https://server.arcgisonline.com', 'https://services.arcgisonline.com'];
export const IMAGERY_MAX_Z = 18;
const imageUrl = (z: number, x: number, y: number) => `${HOSTS[(x + y) & 1]}/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

async function fetchTile(z: number, x: number, y: number): Promise<ImageBitmap | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(imageUrl(z, x, y));
      if (r.ok) return await createImageBitmap(await r.blob());
      if (r.status === 404) return null;
    } catch { /* network hiccup: retry below */ }
    await new Promise((f) => setTimeout(f, 300 * (i + 1) ** 2));
  }
  return null;
}
/** Stitch the imagery `up` levels deeper than tile z/tx/ty into one bitmap. */
async function mosaic(z: number, tx: number, ty: number, up: number, read = false): Promise<OffscreenCanvasRenderingContext2D | null> {
  const n = 1 << up;
  const tiles = await Promise.all(Array.from({ length: n * n }, (_, i) => fetchTile(z + up, tx * n + (i % n), ty * n + Math.floor(i / n))));
  if (!tiles.some(Boolean)) return null;
  const ctx = new OffscreenCanvas(n * 256, n * 256).getContext('2d', { willReadFrequently: read })!;
  ctx.fillStyle = '#3d4a38'; ctx.fillRect(0, 0, n * 256, n * 256);
  tiles.forEach((t, i) => { if (t) { ctx.drawImage(t, (i % n) * 256, Math.floor(i / n) * 256); t.close(); } });
  return ctx;
}

interface Tile {
  bx: Int16Array; bz: Int16Array; dx: Int16Array; dz: Int16Array; cnt: Uint8Array; h: Uint8Array; kind: Uint8Array; quad: number[];
  rx: Int16Array; rz: Int16Array; rn: Uint16Array; rw: Uint16Array; rname: Uint16Array; rf: Uint8Array; treeH: Uint8Array | null; treeP: Uint8Array | null; names: string[];
}
const cache = new Map<string, Promise<Tile | null>>();
async function loadTile(tx: number, ty: number): Promise<Tile | null> {
  const r = await fetch(`/earth/tiles/${tx}_${ty}.bin`);
  if (!r.ok) throw new Error(`tile ${tx}_${ty}: ${r.status}`);
  const buf = await gunzip(r), H = new Uint32Array(buf, 0, 11);
  if (H[0] !== 0x474f4131) throw new Error(`tile ${tx}_${ty}: bad data`);
  let o = 44;
  const i16 = (n: number) => { const a = new Int16Array(buf, o, n); o += n * 2; return a; };
  const u16 = (n: number) => { const a = new Uint16Array(buf, o, n); o += n * 2; return a; };
  const u8 = (n: number) => { const a = new Uint8Array(buf, o, n); o += n; return a; };
  const [, nb, nd, q0, q1, q2, q3, nt, nr, np, nj] = H;
  const bx = i16(nb), bz = i16(nb), dx = i16(nd), dz = i16(nd), rx = i16(np), rz = i16(np), rn = u16(nr), rw = u16(nr), rname = u16(nr);
  const rf = u8(nr), cnt = u8(nb), h = u8(nb), kind = u8(nb);
  const treeH = nt ? u8(65536) : null, treeP = nt ? u8(65536) : null;
  return { bx, bz, dx, dz, rx, rz, rn, rw, rname, rf, cnt, h, kind, quad: [q0, q1, q2, q3], treeH, treeP, names: JSON.parse(new TextDecoder().decode(u8(nj))) };
}
function tile(tx: number, ty: number): Promise<Tile | null> {
  const k = `${tx}_${ty}`;
  let p = cache.get(k);
  if (!p) {
    p = loadTile(tx, ty); p.catch(() => cache.delete(k)); cache.set(k, p);
    if (cache.size > 10) cache.delete(cache.keys().next().value!);
  }
  return p;
}

const ROAD_RGB: Array<[number, number, number]> = [[74, 76, 80], [78, 80, 83], [84, 85, 87], [92, 92, 92], [104, 102, 98], [132, 124, 112]];

async function city(job: CityJob): Promise<CityResult> {
  const S = tileSize(15), org = tileOrigin(job.tx, job.ty, 15), ox = org.x + S / 2, oz = org.z + S / 2;
  const p: HeightPatch = job.patch;
  const at = (x: number, z: number) => sampleCubic(p.grid, p.w, p.h, (x - p.x0) / p.cell, (z - p.z0) / p.cell) / p.scale;
  const y0 = Math.round(at(ox, oz));
  const [t, ctx] = await Promise.all([job.hasData ? tile(job.tx >> 1, job.ty >> 1) : null, mosaic(15, job.tx, job.ty, job.fine ? 2 : 1, true)]);
  const N = job.fine ? 1024 : 512, img = ctx?.getImageData(0, 0, N, N).data;
  const px = (x: number, z: number): [number, number, number] => {
    if (!img) return [120, 112, 100];
    const i = (Math.max(0, Math.min(N - 1, ((z + S / 2) / S) * N | 0)) * N + Math.max(0, Math.min(N - 1, ((x + S / 2) / S) * N | 0))) * 4;
    return [img[i], img[i + 1], img[i + 2]];
  };
  const near = new MeshBuilder(), far = new MeshBuilder(), road = new MeshBuilder();
  const trees: CityResult['trees'] = [];
  const lp: number[] = [], ls: number[] = [0], lm: number[] = [], lw: number[] = [], ln: number[] = [];
  const blocked = (x: number, z: number, pad: number) => {
    const k = job.keepOut;
    for (let i = 0; i < k.length; i += 3) if (Math.hypot(k[i] - x, k[i + 1] - z) < k[i + 2] + pad) return true;
    return false;
  };
  let count = 0;
  const qi = (job.tx & 1) + 2 * (job.ty & 1);
  if (t) {
    const T = tileOrigin(job.tx >> 1, job.ty >> 1, 14);
    // ---- buildings
    let first = 0; for (let i = 0; i < qi; i++) first += t.quad[i];
    let d = 0; for (let i = 0; i < first; i++) d += t.cnt[i] - 1;
    for (let i = first; i < first + t.quad[qi]; i++) {
      const n = t.cnt[i]; let x = t.bx[i], z = t.bz[i]; const ring: Array<[number, number]> = [[x / 10 + T.x - ox, z / 10 + T.z - oz]];
      for (let k = 1; k < n; k++, d++) { x += t.dx[d]; z += t.dz[d]; ring.push([x / 10 + T.x - ox, z / 10 + T.z - oz]); }
      let cx = 0, cz = 0, a = 0;
      for (let k = 0, j = n - 1; k < n; j = k++) { const c = ring[j][0] * ring[k][1] - ring[k][0] * ring[j][1]; a += c; cx += (ring[j][0] + ring[k][0]) * c; cz += (ring[j][1] + ring[k][1]) * c; }
      if (a < 1) continue;
      cx /= 3 * a; cz /= 3 * a;
      if (blocked(cx + ox, cz + oz, 0)) continue;
      const seed = (job.tx * 7919 + job.ty * 104729 + i * 31) | 0;
      let low = Infinity, sum = 0;
      for (const q of ring) { const g = at(q[0] + ox, q[1] + oz); low = Math.min(low, g); sum += g; }
      const ground = (sum / n + low) / 2;
      addBuilding(near, far, { ring, height: t.h[i] / 2.5, kind: t.kind[i], seed, cx, cz, ground: ground - y0, low: low - y0, look: readRoof(px, ring, cx, cz, seed, a / 2, t.kind[i]) });
      count++;
    }
    // ---- trees, four z16 cells
    const cell = tileSize(14) / 256;
    for (let s = 0; s < 4 && t.treeH; s++) {
      const lists = [[], []] as Array<Array<[number, number, number, number, number, number, number]>>;
      const c0 = (job.tx & 1) * 128 + (s & 1) * 64, r0 = (job.ty & 1) * 128 + (s >> 1) * 64;
      for (let r = r0; r < r0 + 64; r++) for (let c = c0; c < c0 + 64; c++) {
        const i = r * 256 + c, hgt = t.treeH[i];
        if (!hgt) continue;
        const sub = t.treeP![i], wx = T.x + (c + ((sub & 3) + 0.5) / 4) * cell, wz = T.z + (r + ((sub >> 2) + 0.5) / 4) * cell;
        if (blocked(wx, wz, 2)) continue;
        const g = at(wx, wz), x = wx - ox, z = wz - oz, h0 = hash(i * 7 + job.tx * 131 + job.ty * 977), col = px(x, z);
        const crowd = (c > 0 && t.treeH[i - 1] ? 1 : 0) + (c < 255 && t.treeH[i + 1] ? 1 : 0) + (r > 0 && t.treeH[i - 256] ? 1 : 0) + (r < 255 && t.treeH[i + 256] ? 1 : 0);
        // Species is not in any dataset: coconut palms are assumed on the coastal lowland, away from closed forest
        const palm = hgt >= 6 && hgt <= 24 && h0 < (g < 9 ? 0.62 : g < 25 ? 0.36 : g < 60 ? 0.1 : 0.01) * (crowd === 4 ? 0.55 : 1);
        lists[palm ? 1 : 0].push([x, g - y0, z, hgt * (0.92 + hash(i) * 0.16), col[0], col[1], col[2]]);
      }
      const pack = (l: (typeof lists)[0]): TreeSet => {
        // Shuffle so that drawing only the first part thins the wood evenly
        for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(hash(i * 17 + s) * (i + 1)); const q = l[i]; l[i] = l[j]; l[j] = q; }
        const pos = new Int16Array(l.length * 4), tint = new Uint8Array(l.length * 4);
        l.forEach((e, i) => {
          pos[i * 4] = e[0] / POS_UNIT; pos[i * 4 + 1] = e[1] / POS_UNIT; pos[i * 4 + 2] = e[2] / POS_UNIT; pos[i * 4 + 3] = e[3] * 100;
          tint[i * 4] = e[4]; tint[i * 4 + 1] = e[5]; tint[i * 4 + 2] = e[6]; tint[i * 4 + 3] = hash(i * 3 + s + 5) * 255;
        });
        return { pos, tint, n: l.length };
      };
      trees.push({ leaf: pack(lists[0]), palm: pack(lists[1]) });
    }
    // ---- roads: ribbons that follow the ground, split over the z15 quadrants
    // big roads first: the stencil lets only the first ribbon paint a pixel, so junctions do not double up
    const at0: number[] = [], order: number[] = []; let o = 0;
    for (let i = 0; i < t.rn.length; i++) { at0.push(o); order.push(i); o += t.rn[i]; }
    order.sort((a, b) => (t.rf[a] & 7) - (t.rf[b] & 7));
    for (const i of order) {
      const n = t.rn[i], f = t.rf[i], cls = f & 7, w = t.rw[i] / 10, start = at0[i];
      if (f & 16) continue;
      const pts: Array<[number, number]> = [];
      for (let k = 0; k < n; k++) {
        const x = t.rx[start + k] / 10 + T.x - ox, z = t.rz[start + k] / 10 + T.z - oz;
        if (k) { const q = pts[pts.length - 1], L = Math.hypot(x - q[0], z - q[1]), m = Math.ceil(L / 14); const [qx, qz] = q; for (let j = 1; j < m; j++) pts.push([qx + ((x - qx) * j) / m, qz + ((z - qz) * j) / m]); }
        pts.push([x, z]);
      }
      const half = S / 2, isIn = (k: number) => { const x = (pts[k][0] + pts[k + 1][0]) / 2, z = (pts[k][1] + pts[k + 1][1]) / 2; return x >= -half && x < half && z >= -half && z < half; };
      let run = -1, prev = -1, along = 0;
      road.mat = Mat.Plain; road.seed = cls; const c = ROAD_RGB[cls]; road.color(c[0], c[1], c[2], f & 32 ? 128 : 255);
      for (let k = 0; k < pts.length; k++) {
        const segIn = k < pts.length - 1 && isIn(k);
        if (run < 0 && segIn) { run = k; prev = -1; }
        if (run >= 0) {
          const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L, q = pts[k];
          if (k > run) along += Math.hypot(q[0] - pts[k - 1][0], q[1] - pts[k - 1][1]);
          const y = at(q[0] + ox, q[1] + oz) - y0;
          if (!(f & 8)) {
            const e = w / 2 + 0.5, yl = Math.max(y, at(q[0] - nx * e + ox, q[1] - nz * e + oz) - y0) + 0.14, yr = Math.max(y, at(q[0] + nx * e + ox, q[1] + nz * e + oz) - y0) + 0.14;
            const v = road.vert(q[0] - nx * e, yl, q[1] - nz * e, -1, 0, 0, -e, along % 120); road.vert(q[0] + nx * e, yr, q[1] + nz * e, 1, 0, 0, e, along % 120);
            if (prev >= 0) { road.tri(prev, prev + 1, v); road.tri(v, prev + 1, v + 1); }
            prev = v;
            if (along > 104 && k < pts.length - 1) { along = 0; prev = road.vert(q[0] - nx * e, yl, q[1] - nz * e, -1, 0, 0, -e, 0); road.vert(q[0] + nx * e, yr, q[1] + nz * e, 1, 0, 0, e, 0); }
          }
          lp.push(q[0] + ox, y + y0, q[1] + oz);
          if (!segIn) { run = -1; ls.push(lp.length / 3); lm.push(f); lw.push(w); ln.push(t.rname[i] === 65535 ? -1 : t.rname[i]); }
        }
      }
    }
  }
  return {
    kind: 'city', id: job.id, y0, near: near.finish(), far: far.finish(), roads: road.finish(), trees, buildings: count,
    lines: { pts: new Float32Array(lp), start: new Uint32Array(ls), meta: new Uint8Array(lm), width: new Float32Array(lw), name: new Int32Array(ln), names: t?.names ?? [] },
    image: ctx ? ctx.canvas.transferToImageBitmap() : null,
  };
}

const post = (r: Result, tr: Transferable[]) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(r, tr);
self.onmessage = async (e: MessageEvent<Job>) => {
  const j = e.data;
  try {
    if (j.kind === 'image') {
      const up = j.z < IMAGERY_MAX_Z ? 1 : 0, ctx = await mosaic(j.z, j.tx, j.ty, up);
      const image = ctx ? ctx.canvas.transferToImageBitmap() : null;
      post({ kind: 'image', id: j.id, image }, image ? [image] : []);
    } else {
      const r = await city(j), tr: Transferable[] = [r.lines.pts.buffer, r.lines.start.buffer];
      for (const m of [r.near, r.far, r.roads]) if (m) tr.push(m.pos.buffer, m.nor.buffer, m.col.buffer, m.uv.buffer, m.idx.buffer);
      for (const s of r.trees) tr.push(s.leaf.pos.buffer, s.leaf.tint.buffer, s.palm.pos.buffer, s.palm.tint.buffer);
      if (r.image) tr.push(r.image);
      post(r, tr);
    }
  } catch (err) { post({ kind: 'fail', id: j.id, message: err instanceof Error ? err.message : String(err) }, []); }
};
