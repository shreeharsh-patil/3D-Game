import earcut from 'earcut';
import { Mat, type MeshBuilder, type P3 } from './meshBuilder';

type P2 = [number, number];
export interface RoofLook { r: number; g: number; b: number; style: 'tile' | 'flat' | 'metal'; drape: number }

export const hash = (n: number): number => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

// Wall paints seen across Goa, as they look after a few monsoons: mostly limewash, cream and grey, then faded ochre, blue and green.
const PAINT: Array<[number, number, number, number]> = [
  [222, 218, 208, 26], [218, 208, 186, 18], [204, 198, 186, 12], [182, 178, 170, 6], [216, 194, 150, 10], [202, 162, 98, 6], [212, 178, 156, 7],
  [176, 116, 92, 3], [176, 194, 202, 7], [120, 146, 170, 3], [182, 198, 168, 6], [214, 200, 150, 8], [168, 158, 146, 5], [196, 154, 146, 3],
];
// Old houses near the coast wear stronger colours under white trim.
const OLD_PAINT: Array<[number, number, number]> = [[208, 200, 184], [190, 154, 100], [198, 174, 130], [122, 136, 154], [154, 104, 86], [156, 170, 152], [214, 208, 196], [178, 138, 122]];
const PAINT_SUM = PAINT.reduce((s, p) => s + p[3], 0);
function paint(h: number): [number, number, number] {
  let t = h * PAINT_SUM;
  for (const p of PAINT) { t -= p[3]; if (t <= 0) return [p[0], p[1], p[2]]; }
  return [208, 204, 194];
}

/** Read the roof from the aerial photo: mean colour inside the outline decides tile, slab or sheet. */
export function readRoof(px: (x: number, z: number) => [number, number, number], ring: P2[], cx: number, cz: number, seed: number, area: number, kind: number): RoofLook {
  let r = 0, g = 0, b = 0, n = 0;
  const add = (x: number, z: number) => { const c = px(x, z); r += c[0]; g += c[1]; b += c[2]; n++; };
  add(cx, cz); add(cx, cz);
  for (const p of ring) { add(cx + (p[0] - cx) * 0.45, cz + (p[1] - cz) * 0.45); add(cx + (p[0] - cx) * 0.75, cz + (p[1] - cz) * 0.75); }
  r /= n; g /= n; b /= n;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
  const h = hash(seed + 11);
  const green = g >= r * 0.99 && g >= b;                       // tree crown over the roof
  const red = r > g * 1.13 && r > b * 1.18 && sat > 0.15;      // Mangalore clay tile
  const blue = b > r * 1.1 && sat > 0.14 && mx > 85;           // painted sheet
  const small = area < 420 || kind === 1 || kind === 2, R = tone(r), G = tone(g), B = tone(b);
  if (kind === 5) return { r: R, g: G, b: B, style: 'metal', drape: 0.6 };
  // Clay tile: the photo's own brightness, its hue held between brown-red and the pink-grey of old weathered tile
  if (red && area < 3600) {
    const l = (R * 0.3 + G * 0.6 + B * 0.1) * (0.86 + h * 0.12), k = Math.min(1, Math.max(0, (R / Math.max(G, 1) - 1.13) / 0.5));
    return { r: Math.min(205, l * (1.17 + k * 0.17)), g: l * (0.95 - k * 0.05), b: l * (0.87 - k * 0.10), style: 'tile', drape: 0.45 };
  }
  if (blue) return { r: R, g: G, b: B, style: 'metal', drape: 0.55 };
  if (green && small) return h < 0.72
    ? { r: 112 + h * 34, g: 80 + h * 26, b: 66 + h * 22, style: 'tile', drape: 0 }
    : { r: 150, g: 147, b: 140, style: 'flat', drape: 0 };
  if (small && mx < 120 && h < 0.6) return { r: 102 + h * 40, g: 76 + h * 28, b: 64 + h * 24, style: 'tile', drape: 0.22 };
  // A big roof is not hidden by a tree unless the photo is really green there
  return g > r * 1.06 && g > b * 1.12 ? { r: 140, g: 137, b: 128, style: 'flat', drape: 0.25 } : { r: R, g: G, b: B, style: 'flat', drape: 0.85 };
}
/** The same grade the ground shader gives the photo, for 8-bit sRGB: pow(photo, .92) * 1.22. */
const TONE = Uint8Array.from({ length: 256 }, (_, v) => Math.min(235, 255 * Math.pow(Math.pow(Math.pow(v / 255, 2.2), 0.92) * 1.22, 1 / 2.2)));
const tone = (v: number) => TONE[Math.max(0, Math.min(255, Math.round(v)))];

const area2 = (p: P2[]) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a / 2; };

/** Offset a ring by d metres (positive grows it). Null when the shape would fold over itself. */
export function offsetRing(p: P2[], d: number): P2[] | null {
  const n = p.length, out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n];
    let ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
    const lu = Math.hypot(ux, uz) || 1, lv = Math.hypot(vx, vz) || 1;
    ux /= lu; uz /= lu; vx /= lv; vz /= lv;
    const n1x = uz, n1z = -ux, n2x = vz, n2z = -vx;
    const k = 1 + n1x * n2x + n1z * n2z;
    if (k < 0.18) return null;
    out.push([b[0] + ((n1x + n2x) / k) * d, b[1] + ((n1z + n2z) / k) * d]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if ((out[j][0] - out[i][0]) * (p[j][0] - p[i][0]) + (out[j][1] - out[i][1]) * (p[j][1] - p[i][1]) <= 0) return null;
  }
  return area2(out) > 0 ? out : null;
}

/** Best fitting rectangle over the outline's own edge directions. */
function bestRect(p: P2[]): { quad: P2[]; fill: number } {
  let best: P2[] = p, bestA = Infinity;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length], l = Math.hypot(q[0] - p[i][0], q[1] - p[i][1]);
    if (l < 1) continue;
    const ux = (q[0] - p[i][0]) / l, uz = (q[1] - p[i][1]) / l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of p) { const a = x * ux + z * uz, b = -x * uz + z * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const A = (a1 - a0) * (b1 - b0);
    if (A < bestA) { bestA = A; const f = (a: number, b: number): P2 => [a * ux - b * uz, a * uz + b * ux]; best = [f(a0, b0), f(a1, b0), f(a1, b1), f(a0, b1)]; }
  }
  return { quad: best, fill: area2(p) / bestA };
}

const inside = (p: P2[], x: number, z: number) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
};

/** Wall class and storeys travel to the shader in the vertex alpha. 0 house, 1 old painted house, 2 flats, 3 shops, 4 shed, 5 religious, 6 offices, 7 modern house. */
const wallCode = (cls: number, storeys: number) => cls * 32 + Math.max(1, Math.min(31, storeys));

function walls(m: MeshBuilder, p: P2[], y0: number, ground: number, y1: number, floorH: number, windows: boolean): void {
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    if (l < 0.05) continue;
    const nx = dz / l, nz = -dx / l, u = windows && l > 1.8 ? Math.max(1, Math.round(l / 2.9)) : 0;
    const v0 = (y0 - ground) / floorH, v1 = (y1 - ground) / floorH;
    const k = m.vert(a[0], y0, a[1], nx, 0, nz, 0, v0);
    m.vert(a[0], y1, a[1], nx, 0, nz, 0, v1); m.vert(b[0], y0, b[1], nx, 0, nz, u, v0); m.vert(b[0], y1, b[1], nx, 0, nz, u, v1);
    m.tri(k, k + 1, k + 2); m.tri(k + 2, k + 1, k + 3);
  }
}
function cap(m: MeshBuilder, p: P2[], y: number): void {
  const t = earcut(p.flat()), base = m.v;
  for (const q of p) m.vert(q[0], y, q[1], 0, 1, 0, q[0] % 100, q[1] % 100);
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [p[t[i]], p[t[i + 1]], p[t[i + 2]]];
    const s = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    s > 0 ? m.tri(base + t[i], base + t[i + 2], base + t[i + 1]) : m.tri(base + t[i], base + t[i + 1], base + t[i + 2]);
  }
}
/** Hip (inset > 0) or gable roof on a quad. Returns the ridge height. */
function ridgeRoof(m: MeshBuilder, q: P2[], y: number, slope: number, inset: number, wall: [number, number, number]): number {
  const len = (i: number) => Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]);
  const c = len(0) + len(2) >= len(1) + len(3) ? q : [q[1], q[2], q[3], q[0]];
  const w = (Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]) + Math.hypot(c[0][0] - c[3][0], c[0][1] - c[3][1])) / 2;
  const L = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
  const m0: P2 = [(c[0][0] + c[3][0]) / 2, (c[0][1] + c[3][1]) / 2], m1: P2 = [(c[1][0] + c[2][0]) / 2, (c[1][1] + c[2][1]) / 2];
  const k = Math.min(0.49, (inset * w) / 2 / Math.max(L, 0.1)), top = y + (w / 2) * slope;
  const r0: P3 = [m0[0] + (m1[0] - m0[0]) * k, top, m0[1] + (m1[1] - m0[1]) * k], r1: P3 = [m1[0] + (m0[0] - m1[0]) * k, top, m1[1] + (m0[1] - m1[1]) * k];
  const e = (p: P2): P3 => [p[0], y, p[1]], up: P3 = [0, 1, 0];
  m.face([e(c[0]), e(c[1]), r1, r0], up); m.face([e(c[2]), e(c[3]), r0, r1], up);
  if (k > 0.01) { m.face([e(c[1]), e(c[2]), r1], up); m.face([e(c[3]), e(c[0]), r0], up); }
  else {
    const mt = m.mat, keep = [m.r, m.g, m.b, m.a] as const;
    m.mat = Mat.Plain; m.color(...wall);
    m.face([e(c[1]), e(c[2]), r1], [m1[0] - m0[0], 0, m1[1] - m0[1]]); m.face([e(c[3]), e(c[0]), r0], [m0[0] - m1[0], 0, m0[1] - m1[1]]);
    m.mat = mt; m.color(...keep);
  }
  return top;
}

const WHITE: [number, number, number] = [226, 223, 214];
function cross(m: MeshBuilder, x: number, y: number, z: number, h: number, ux: number, uz: number): void {
  m.mat = Mat.Plain; m.color(...WHITE);
  m.box(x, y, z, h * 0.14, h, h * 0.14, ux, uz); m.box(x, y + h * 0.58, z, h * 0.62, h * 0.14, h * 0.14, ux, uz);
}

/** Whitewashed facade with twin belfries on the entrance side, traditionally facing west. */
function churchFront(m: MeshBuilder, q: P2[], y0: number, H: number): void {
  let best = 0, score = -Infinity;
  const e = q.map((a, i) => { const b = q[(i + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return { a, b, l }; });
  const shortest = Math.min(e[0].l + e[2].l, e[1].l + e[3].l) / 2;
  e.forEach((s, i) => { if (s.l > shortest * 1.25) return; const west = -((s.b[1] - s.a[1]) / s.l); if (west > score) { score = west; best = i; } });
  const { a, b, l } = e[best], ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l, cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
  const w = Math.max(5, Math.min(l * 1.1, 26)), t = Math.min(3, w * 0.22), tw = w * 0.24;
  m.mat = Mat.Wall; m.color(...WHITE, wallCode(5, 3));
  const ring = (px: number, pz: number, ww: number, dd: number): P2[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, k]) => [px + (ux * s * ww - uz * k * dd) / 2, pz + (uz * s * ww + ux * k * dd) / 2]);
  walls(m, ring(cx, cz, w, t), y0 - 1, y0, y0 + H, H / 3, true);
  m.mat = Mat.Plain; cap(m, ring(cx, cz, w, t), y0 + H);
  // stepped gable and belfries
  m.box(cx, y0 + H, cz, w * 0.42, H * 0.2, t * 0.8, ux, uz, 0.72); m.box(cx, y0 + H * 1.2, cz, w * 0.2, H * 0.12, t * 0.7, ux, uz, 0.3);
  cross(m, cx, y0 + H * 1.3, cz, Math.max(1.2, H * 0.14), ux, uz);
  for (const s of [-1, 1]) {
    const px = cx + ux * s * (w / 2 - tw / 2), pz = cz + uz * s * (w / 2 - tw / 2);
    m.mat = Mat.Wall; m.color(...WHITE, wallCode(5, 1)); walls(m, ring(px, pz, tw, t * 1.12), y0 + H, y0 + H, y0 + H * 1.32, H * 0.32, true);
    m.mat = Mat.Plain; m.box(px, y0 + H * 1.32, pz, tw * 1.12, H * 0.04, t * 1.25, ux, uz);
    m.lathe(px, y0 + H * 1.36, pz, [[tw * 0.44, 0], [tw * 0.36, H * 0.07], [tw * 0.14, H * 0.13], [0.02, H * 0.2]], 8);
  }
}
/** Goan temple: octagonal drum, dome and gold kalash over the sanctum, with a deepstambha lamp tower. */
function templeTower(m: MeshBuilder, x: number, z: number, y: number, r: number, far: P2, ground: number, seed: number): void {
  const tint: [number, number, number] = hash(seed) < 0.5 ? [214, 202, 176] : [204, 168, 112];
  m.mat = Mat.Wall; m.color(...tint, wallCode(5, 1));
  m.lathe(x, y, z, [[r, 0], [r, r * 0.9]], 8);
  m.mat = Mat.Plain; m.color(146, 78, 56); m.lathe(x, y + r * 0.9, z, [[r * 1.16, 0], [r * 1.16, r * 0.1], [r * 0.95, r * 0.16]], 8);
  m.color(...tint); m.lathe(x, y + r * 1.06, z, [[r * 0.95, 0], [r * 0.98, r * 0.35], [r * 0.8, r * 0.75], [r * 0.45, r * 1.05], [r * 0.12, r * 1.2]], 10);
  m.color(196, 150, 62); m.lathe(x, y + r * 2.2, z, [[r * 0.2, 0], [r * 0.24, r * 0.15], [r * 0.08, r * 0.3], [0.02, r * 0.6]], 6);
  const h = Math.max(5, r * 2.6);
  m.color(222, 216, 202); m.lathe(far[0], ground - 0.5, far[1], [[1.5, 0], [1.5, 0.9], [1.1, 1], [1, h * 0.33], [1.2, h * 0.35], [0.85, h * 0.37], [0.75, h * 0.66], [0.95, h * 0.68], [0.6, h * 0.7], [0.5, h * 0.92], [0.02, h * 1.08]], 8);
}
function mosqueTop(m: MeshBuilder, x: number, z: number, y: number, r: number, corners: P2[], ground: number): void {
  m.mat = Mat.Plain; m.color(236, 240, 232);
  m.lathe(x, y, z, [[r, 0], [r * 1.06, r * 0.4], [r * 0.9, r * 0.85], [r * 0.5, r * 1.2], [0.02, r * 1.45]], 12);
  for (const c of corners.slice(0, 2)) {
    const h = y - ground + r * 2.2;
    m.color(236, 240, 232); m.lathe(c[0], ground, c[1], [[0.8, 0], [0.75, h * 0.8], [1.15, h * 0.81], [1.15, h * 0.84], [0.7, h * 0.85], [0.7, h * 0.93], [0.02, h]], 8);
  }
  m.color(60, 130, 84); m.lathe(x, y + r * 1.4, z, [[0.14, 0], [0.14, r * 0.3], [0.02, r * 0.4]], 5);
}

export interface BuildingInput { ring: P2[]; height: number; kind: number; seed: number; cx: number; cz: number; ground: number; low: number; look: RoofLook }

/** Quad from four corners given in order, with a known normal: the fast path for the many small boxes. */
function quad4(m: MeshBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, w: number, h: number): void {
  const k = m.vert(ax, ay, az, nx, ny, nz, 0, 0); m.vert(bx, by, bz, nx, ny, nz, w, 0); m.vert(cx, cy, cz, nx, ny, nz, w, h); m.vert(dx, dy, dz, nx, ny, nz, 0, h);
  // wind it to face the normal
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  if ((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz > 0) { m.tri(k, k + 1, k + 2); m.tri(k, k + 2, k + 3); } else { m.tri(k, k + 2, k + 1); m.tri(k, k + 3, k + 2); }
}
/** Board along the eaves and the soffit behind it, one shared strip, so roofs have thickness and a dark line underneath. */
function eaves(m: MeshBuilder, outer: P2[], wall: P2[], y: number): void {
  const n = outer.length, k = m.v, soffit = wall.length === n;
  for (let i = 0; i < n; i++) {
    const a = outer[i], p = outer[(i + n - 1) % n], q = outer[(i + 1) % n];
    let nx = q[1] - p[1], nz = p[0] - q[0]; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    m.vert(a[0], y, a[1], nx, 0, nz); m.vert(a[0], y - 0.16, a[1], nx * 0.8, -0.6, nz * 0.8);
    if (soffit) m.vert(wall[i][0], y - 0.05, wall[i][1], 0, -1, 0);
  }
  const w = soffit ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const a = k + i * w, b = k + ((i + 1) % n) * w;
    m.tri(a, b, a + 1); m.tri(a + 1, b, b + 1);
    if (soffit) { m.tri(a + 1, b + 1, a + 2); m.tri(a + 2, b + 1, b + 2); }
  }
}
/** Projecting balcony: slab, solid or low parapet on three sides. */
function balcony(m: MeshBuilder, x: number, y: number, z: number, ux: number, uz: number, nx: number, nz: number, w: number, d: number, h: number): void {
  const ax = x - ux * w / 2, az = z - uz * w / 2, bx = x + ux * w / 2, bz = z + uz * w / 2, cx = bx + nx * d, cz = bz + nz * d, ex = ax + nx * d, ez = az + nz * d, y0 = y - 0.14, y1 = y + h;
  quad4(m, ex, y0, ez, cx, y0, cz, cx, y1, cz, ex, y1, ez, nx, 0, nz, w, h);
  quad4(m, ax, y0, az, ex, y0, ez, ex, y1, ez, ax, y1, az, -ux, 0, -uz, d, h);
  quad4(m, bx, y0, bz, cx, y0, cz, cx, y1, cz, bx, y1, bz, ux, 0, uz, d, h);
  quad4(m, ax, y0, az, bx, y0, bz, cx, y0, cz, ex, y0, ez, 0, -1, 0, w, d);
  quad4(m, ax, y, az, bx, y, bz, cx, y, cz, ex, y, ez, 0, 1, 0, w, d);
}

export function addBuilding(near: MeshBuilder, far: MeshBuilder, b: BuildingInput): void {
  const { ring, kind, seed, cx, cz, look } = b;
  const A = area2(ring), h1 = hash(seed), h2 = hash(seed + 1), h3 = hash(seed + 2), h4 = hash(seed + 3);
  let H = b.height;
  if (kind === 2) H = Math.max(H, 6.5);
  const religious = kind >= 2 && kind <= 4;
  const rect = bestRect(ring);
  const quad = ring.length === 4 || rect.fill > 0.84 ? (ring.length === 4 && rect.fill > 0.72 ? ring : rect.quad) : null;
  const side = quad ? Math.min(Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]), Math.hypot(quad[2][0] - quad[1][0], quad[2][1] - quad[1][1])) : 6;
  // Goa's building rules ask for sloping tiled roofs, so tile stays pitched on flats too
  const pitched = (look.style === 'tile' && H < 34 && A < 2600 && side < 30) || (look.style === 'metal' && A > 60 && !!quad) || kind === 2;
  const slope = look.style === 'metal' ? 0.2 : 0.42 + h3 * 0.12;
  // Measured heights are roof tops: give pitched roofs their share so ridges end up at the measured value
  const rise = pitched ? Math.min((side / 2) * slope * 0.55, H * 0.35) : 0;
  const floors = Math.max(1, Math.round((H - rise) / (religious ? 5.6 : 3.1))), eave = b.ground + Math.max(2.5, H - rise), floorH = (eave - b.ground) / floors;
  const base = b.low - 0.6;
  const parapet = !pitched && A > 45 && kind !== 9 && H > 3.2 ? 0.55 + h3 * 0.5 : 0;
  const old = pitched && look.style === 'tile' && floors < 3 && A > 70 && kind < 2 && h4 < 0.42;
  const cls = religious ? 5 : kind === 5 ? 4 : kind === 7 ? 3 : kind === 8 ? 6 : kind === 6 ? 2 : old ? 1 : floors > 2 ? (h4 < 0.22 ? 3 : 2) : A > 700 ? (h4 < 0.5 ? 3 : 6) : pitched ? 0 : 7;
  const coat = kind === 2 ? WHITE : kind === 3 ? [212, 198, 168] : kind === 4 ? [206, 212, 202] : kind === 5 ? [164, 168, 168] : old ? OLD_PAINT[Math.floor(h1 * OLD_PAINT.length)] : paint(h1);
  const fade = kind === 2 ? 1 : 0.9 + h2 * 0.14;                    // no two walls were painted in the same year
  // Strong colours belong to small houses; big blocks are painted pale
  const l = coat[0] * 0.3 + coat[1] * 0.6 + coat[2] * 0.1, calm = religious || old ? 0 : floors > 3 || A > 600 ? 0.5 : floors > 2 || A > 300 ? 0.25 : 0.1, lift = l < 170 ? calm * 40 : 0;
  const wall: [number, number, number] = [(coat[0] + (l + 5 - coat[0]) * calm + lift) * fade, (coat[1] + (l - coat[1]) * calm + lift) * fade, (coat[2] + (l - 11 - coat[2]) * calm + lift) * fade];
  for (const m of [near, far]) {
    const full = m === near;
    m.seed = Math.floor(hash(seed + 5) * 32000);
    m.mat = kind === 9 ? Mat.Plain : Mat.Wall;
    m.color(wall[0], wall[1], wall[2], wallCode(cls, floors));
    if (kind === 9) { // open shelter: just posts of wall colour and a roof
      if (full) for (const p of ring.slice(0, 4)) m.box(cx + (p[0] - cx) * 0.92, base, cz + (p[1] - cz) * 0.92, 0.3, eave - base, 0.3, 1, 0);
    } else walls(m, ring, base, b.ground, eave + (full ? parapet : 0), floorH, kind !== 5);

    const roofMat = look.style === 'metal' ? Mat.Metal : look.style === 'tile' && pitched ? Mat.Tile : Mat.Flat;
    m.mat = roofMat;
    m.color(look.r, look.g, look.b, Math.round(look.drape * 255));
    let top = eave;
    if (pitched && quad) {
      const grown = full ? offsetRing(quad, look.style === 'tile' ? 0.6 : 0.25) : null, q = grown || quad, ye = eave - (grown && look.style === 'tile' ? 0.2 : 0);
      top = ridgeRoof(m, q, ye, slope, h2 < 0.74 && look.style === 'tile' ? 0.95 : 0, wall);
      if (grown) { m.mat = Mat.Plain; m.color(look.r * 0.42, look.g * 0.42, look.b * 0.42); eaves(m, grown, quad, ye); }
      // Lean-to verandah on wooden or masonry posts along the longer side of small houses
      if (full && look.style === 'tile' && floors < 3 && A > 55 && A < 420 && kind < 2 && h3 < 0.45) {
        let e = 0, best = 0;
        for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, l = Math.hypot(quad[j][0] - quad[i][0], quad[j][1] - quad[i][1]) * (i & 1 ? 1 : 0.98 + h1 * 0.04); if (l > best) { best = l; e = i; } }
        const p = quad[e], q2 = quad[(e + 1) % 4], l = Math.hypot(q2[0] - p[0], q2[1] - p[1]), ux = (q2[0] - p[0]) / l, uz = (q2[1] - p[1]) / l, nx = uz, nz = -ux;
        const w = l * (0.55 + h1 * 0.4), s0 = (l - w) * h4, d = 2.3, yt = b.ground + Math.min(3.1, eave - b.ground - 0.25), yb = yt - 0.75, sl = Math.hypot(d, 0.75);
        const ax = p[0] + ux * s0, az = p[1] + uz * s0, bx = ax + ux * w, bz = az + uz * w;
        m.mat = Mat.Tile; m.color(look.r, look.g, look.b, 0);
        quad4(m, ax + nx * d, yb, az + nz * d, bx + nx * d, yb, bz + nz * d, bx, yt, bz, ax, yt, az, (nx * 0.75) / sl, d / sl, (nz * 0.75) / sl, w, sl);
        m.mat = Mat.Plain; m.color(look.r * 0.4, look.g * 0.4, look.b * 0.4);
        quad4(m, ax + nx * d, yb - 0.14, az + nz * d, bx + nx * d, yb - 0.14, bz + nz * d, bx + nx * d, yb, bz + nz * d, ax + nx * d, yb, az + nz * d, nx, 0, nz, w, 0.14);
        m.color(wall[0], wall[1], wall[2]);
        const posts = Math.max(2, Math.min(5, Math.round(w / 2.8) + 1));
        for (let k = 0; k < posts; k++) {
          const t = 0.15 + ((w - 0.3) * k) / (posts - 1), x = ax + ux * t + nx * (d - 0.25), z = az + uz * t + nz * (d - 0.25), r = 0.13;
          quad4(m, x - ux * r + nx * r, base, z - uz * r + nz * r, x + ux * r + nx * r, base, z + uz * r + nz * r, x + ux * r + nx * r, yb, z + uz * r + nz * r, x - ux * r + nx * r, yb, z - uz * r + nz * r, nx, 0, nz, 0.26, 2.4);
          quad4(m, x + ux * r + nx * r, base, z + uz * r + nz * r, x + ux * r - nx * r, base, z + uz * r - nz * r, x + ux * r - nx * r, yb, z + uz * r - nz * r, x + ux * r + nx * r, yb, z + uz * r + nz * r, ux, 0, uz, 0.26, 2.4);
          quad4(m, x - ux * r + nx * r, base, z - uz * r + nz * r, x - ux * r - nx * r, base, z - uz * r - nz * r, x - ux * r - nx * r, yb, z - uz * r - nz * r, x - ux * r + nx * r, yb, z - uz * r + nz * r, -ux, 0, -uz, 0.26, 2.4);
        }
      }
    } else if (pitched) {
      const P = ring.reduce((s, p, i) => s + Math.hypot(ring[(i + 1) % ring.length][0] - p[0], ring[(i + 1) % ring.length][1] - p[1]), 0);
      const grown = full ? offsetRing(ring, 0.5) : null, out = grown || ring;
      let d = Math.min(4.5, ((2 * A) / P) * 0.95), inner: P2[] | null = null;
      for (let k = 0; k < 4 && !inner; k++, d *= 0.65) inner = offsetRing(ring, -d);
      if (inner) {
        top = eave + d * 1.5 * slope;
        for (let i = 0; i < ring.length; i++) { const j = (i + 1) % ring.length; m.face([[out[i][0], eave, out[i][1]], [out[j][0], eave, out[j][1]], [inner[j][0], top, inner[j][1]], [inner[i][0], top, inner[i][1]]], [0, 1, 0]); }
        cap(m, inner, top);
        if (grown) { m.mat = Mat.Plain; m.color(look.r * 0.42, look.g * 0.42, look.b * 0.42); eaves(m, grown, ring, eave); }
      } else cap(m, ring, eave);
    } else {
      cap(m, ring, eave);
      if (full && parapet) roofTop(m, b, ring, A, H, eave, parapet, wall, religious, h1, h2, h3, h4);
    }
    // Balconies stand out from the wall on flats; the shader paints the door and window behind them
    if (full && (cls === 2 || (cls === 3 && h1 < 0.3)) && floors > 1 && A < 1600) {
      const depth = 1.0 + h3 * 0.35, high = 0.95;
      if (h2 < 0.5) m.color(wall[0], wall[1], wall[2]); else m.color(wall[0] * 0.82 + 30, wall[1] * 0.82 + 28, wall[2] * 0.82 + 24);
      m.mat = Mat.Plain; let left = 16;
      for (let i = 0; i < ring.length && left > 0; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < 7) continue;
        const ux = (c[0] - a[0]) / l, uz = (c[1] - a[1]) / l, bays = Math.max(1, Math.round(l / 2.9)), step = l / bays;
        for (let k = 0; k < bays && left > 0; k++) {
          if (hash(seed + i * 37 + k * 11) > 0.30) continue;
          const wide = Math.min(k + 2 <= bays && h1 > 0.5 ? 2 : 1, 2), t = (k + wide / 2) * step;
          for (let f = 1; f < floors && left > 0; f++, left--) balcony(m, a[0] + ux * t, b.ground + f * floorH + 0.05, a[1] + uz * t, ux, uz, uz, -ux, step * wide * 0.94, depth, high);
          k += wide - 1;
        }
      }
    }
    if (religious) {
      const q = rect.quad, r = Math.min(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]));
      if (kind === 2) churchFront(m, q, b.ground, Math.max(eave - b.ground + rise, 6) * 1.12);
      else if (kind === 3) templeTower(m, cx, cz, top - (pitched ? r * 0.12 : 0), Math.min(4.2, r * 0.26), [q[0][0] + (q[0][0] - cx) * 0.25, q[0][1] + (q[0][1] - cz) * 0.25], b.ground, seed);
      else mosqueTop(m, cx, cz, top, Math.min(5, r * 0.26), [q[0], q[1]], b.ground);
    }
  }
}

/** Life on a slab roof: parapet, stair head with its own slab, a cluster of water tanks, sometimes solar panels. */
function roofTop(m: MeshBuilder, b: BuildingInput, ring: P2[], A: number, H: number, eave: number, ph: number, wall: [number, number, number], religious: boolean, h1: number, h2: number, h3: number, h4: number): void {
  const { cx, cz, seed } = b, inner = offsetRing(ring, -0.24);
  if (inner) { // the outer face is the wall itself, carried up
    const y1 = eave + ph;
    m.mat = Mat.Plain; m.color(wall[0], wall[1], wall[2]);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length, a = ring[i], c = ring[j], d = inner[j], e = inner[i], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, nx = (c[1] - a[1]) / l, nz = -(c[0] - a[0]) / l;
      quad4(m, a[0], y1, a[1], c[0], y1, c[1], d[0], y1, d[1], e[0], y1, e[1], 0, 1, 0, l, 0.24);
      quad4(m, e[0], eave, e[1], d[0], eave, d[1], d[0], y1, d[1], e[0], y1, e[1], -nx, 0, -nz, l, ph);
    }
  }
  if (religious) return;
  let e = 0, best = 0;
  for (let i = 0; i < ring.length; i++) { const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - ring[i][0], q[1] - ring[i][1]); if (l > best) { best = l; e = i; } }
  const e1 = ring[(e + 1) % ring.length], ux = (e1[0] - ring[e][0]) / best, uz = (e1[1] - ring[e][1]) / best, vx = -uz, vz = ux;   // v points into the building
  const c0 = ring[Math.floor(h4 * ring.length)];
  let tx = cx + (c0[0] - cx) * 0.62, tz = cz + (c0[1] - cz) * 0.62, ty = eave;
  if (H > 6.5 && A > 90) {
    const w = 2.8 + h1 * 1.4, d = 2.5 + h2 * 1.6, sx = cx + (c0[0] - cx) * 0.45, sz = cz + (c0[1] - cz) * 0.45;
    if (inside(ring, sx, sz)) {
      m.mat = Mat.Plain; m.color(wall[0] * 0.95, wall[1] * 0.95, wall[2] * 0.95); m.box(sx, eave, sz, w, 2.3, d, ux, uz);
      m.color(150, 147, 138); m.box(sx, eave + 2.3, sz, w + 0.6, 0.14, d + 0.6, ux, uz);
      if (h3 < 0.55) { tx = sx; tz = sz; ty = eave + 2.44; } else { tx = sx + ux * (w / 2 + 1.1); tz = sz + uz * (w / 2 + 1.1); }
    }
  }
  const tanks = A < 70 ? (h2 < 0.6 ? 1 : 0) : Math.min(4, 1 + Math.floor(A / 200 + h3)), kindT = hash(seed + 9);
  if (kindT < 0.16 && tanks && ty === eave) { if (inside(ring, tx, tz)) { m.mat = Mat.Plain; m.color(148, 145, 136); m.box(tx, ty, tz, 2.2, 1.5, 1.7, ux, uz); } }   // masonry tank
  else for (let k = 0; k < tanks; k++) {
    const x = tx + ux * ((k & 1) - 0.5) * 1.35 + vx * ((k >> 1) - 0.4) * 1.35, z = tz + uz * ((k & 1) - 0.5) * 1.35 + vz * ((k >> 1) - 0.4) * 1.35;
    if (!inside(ring, x, z)) continue;
    m.mat = Mat.Plain;
    if (kindT < 0.66) m.color(46, 47, 49); else if (kindT < 0.9) m.color(196, 196, 190); else m.color(70, 98, 128);
    m.lathe(x, ty, z, [[0.54, 0], [0.55, 0.98], [0.04, 1.2]], 6);
  }
  if (A > 130 && hash(seed + 13) < 0.10) { // solar: tilted rows facing south
    m.mat = Mat.Glow; m.color(255, 255, 255);
    const rows = Math.min(4, Math.floor(Math.sqrt(A) / 4.2)), w = Math.min(8, Math.sqrt(A) * 0.42);
    for (let k = 0; k < rows; k++) {
      const z = cz + (k - (rows - 1) / 2) * 2.5, x = cx;
      if (!inside(ring, x - w / 2 - 0.5, z - 1) || !inside(ring, x + w / 2 + 0.5, z + 1)) continue;
      quad4(m, x - w / 2, eave + 0.35, z + 0.78, x + w / 2, eave + 0.35, z + 0.78, x + w / 2, eave + 0.85, z - 0.78, x - w / 2, eave + 0.85, z - 0.78, 0, 0.952, 0.305, w, 1.64);
    }
  }
}
