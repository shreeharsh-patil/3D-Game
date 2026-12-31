/** Growable packed mesh. 20 bytes per vertex: position 2 cm int16, normal, colour, uv 1/256. */
export const POS_UNIT = 0.02;
export const enum Mat { Wall = 0, Tile = 1, Flat = 2, Plain = 3, Metal = 4, Glow = 5 }

export interface PackedMesh { pos: Int16Array; nor: Int8Array; col: Uint8Array; uv: Int16Array; idx: Uint32Array }

const grow = <T extends Int16Array | Int8Array | Uint8Array | Uint32Array>(a: T, need: number): T => {
  if (need <= a.length) return a;
  const n = new (a.constructor as new (l: number) => T)(Math.max(need, a.length * 2));
  n.set(a as never);
  return n;
};

export type P3 = [number, number, number];

export class MeshBuilder {
  private pos = new Int16Array(4 * 4096);
  private nor = new Int8Array(4 * 4096);
  private col = new Uint8Array(4 * 4096);
  private uvs = new Int16Array(2 * 4096);
  private idx = new Uint32Array(3 * 4096);
  v = 0;
  private t = 0;
  r = 255; g = 255; b = 255; a = 255; mat: Mat = Mat.Wall; seed = 0;

  color(r: number, g: number, b: number, a = 255): this { this.r = r; this.g = g; this.b = b; this.a = a; return this; }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, w = 0): number {
    const i = this.v++;
    if (i * 4 + 4 > this.pos.length) {
      this.pos = grow(this.pos, i * 4 + 4); this.nor = grow(this.nor, i * 4 + 4); this.col = grow(this.col, i * 4 + 4); this.uvs = grow(this.uvs, i * 2 + 2);
    }
    const j = i * 4;
    this.pos[j] = Math.round(x / POS_UNIT); this.pos[j + 1] = Math.round(y / POS_UNIT); this.pos[j + 2] = Math.round(z / POS_UNIT); this.pos[j + 3] = this.seed;
    this.nor[j] = nx * 127; this.nor[j + 1] = ny * 127; this.nor[j + 2] = nz * 127; this.nor[j + 3] = this.mat;
    this.col[j] = this.r; this.col[j + 1] = this.g; this.col[j + 2] = this.b; this.col[j + 3] = this.a;
    this.uvs[i * 2] = Math.max(-32768, Math.min(32767, Math.round(u * 256))); this.uvs[i * 2 + 1] = Math.max(-32768, Math.min(32767, Math.round(w * 256)));
    return i;
  }
  tri(a: number, b: number, c: number): void {
    if (this.t + 3 > this.idx.length) this.idx = grow(this.idx, this.t + 3);
    this.idx[this.t++] = a; this.idx[this.t++] = b; this.idx[this.t++] = c;
  }

  /** Planar polygon (3 or 4 points). Oriented so its normal points along `out`. uv in metres. */
  face(p: P3[], out: P3, uAxis?: [number, number]): void {
    const [a, b, c] = p;
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) return;
    nx /= l; ny /= l; nz /= l;
    const flip = nx * out[0] + ny * out[1] + nz * out[2] < 0;
    if (flip) { nx = -nx; ny = -ny; nz = -nz; }
    let ux: number, uz: number;
    if (uAxis) [ux, uz] = uAxis;
    else { const h = Math.hypot(nx, nz); if (h > 0.05) { ux = -nz / h; uz = nx / h; } else { ux = 1; uz = 0; } }
    const base = this.v, ax = a[0], ay = a[1], az = a[2];
    const vx = ny * -uz, vy = nx * uz - nz * ux, vz = ny * ux;
    for (const q of p) {
      const dx = q[0] - ax, dy = q[1] - ay, dz = q[2] - az;
      this.vert(q[0], q[1], q[2], nx, ny, nz, dx * ux + dz * uz, dx * vx + dy * vy + dz * vz);
    }
    for (let i = 1; i < p.length - 1; i++) flip ? this.tri(base, base + i + 1, base + i) : this.tri(base, base + i, base + i + 1);
  }

  /** Axis aligned (after rotation) box without a bottom. */
  box(cx: number, y0: number, cz: number, w: number, h: number, d: number, ux: number, uz: number, topScale = 1): void {
    const c = (sx: number, sz: number, k: number): [number, number] => [cx + (ux * sx * w * k - uz * sz * d * k) / 2, cz + (uz * sx * w * k + ux * sz * d * k) / 2];
    const lo = [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)], hi = [c(-1, -1, topScale), c(1, -1, topScale), c(1, 1, topScale), c(-1, 1, topScale)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, mx = (lo[i][0] + lo[j][0]) / 2 - cx, mz = (lo[i][1] + lo[j][1]) / 2 - cz;
      this.face([[lo[i][0], y0, lo[i][1]], [lo[j][0], y0, lo[j][1]], [hi[j][0], y0 + h, hi[j][1]], [hi[i][0], y0 + h, hi[i][1]]], [mx, 0.01, mz]);
    }
    if (topScale > 0.02) this.face(hi.map((q) => [q[0], y0 + h, q[1]] as P3), [0, 1, 0]);
  }

  /** Surface of revolution with smooth normals: profile of [radius, height]. */
  lathe(cx: number, y0: number, cz: number, prof: Array<[number, number]>, seg = 8): void {
    const base = this.v;
    for (let i = 0; i < prof.length; i++) {
      const a = prof[Math.max(0, i - 1)], b = prof[Math.min(prof.length - 1, i + 1)];
      const l = Math.hypot(b[1] - a[1], a[0] - b[0]) || 1, nr = (b[1] - a[1]) / l, ny = (a[0] - b[0]) / l;
      for (let s = 0; s <= seg; s++) {
        const t = (s / seg) * Math.PI * 2, c = Math.cos(t), n = Math.sin(t);
        this.vert(cx + c * prof[i][0], y0 + prof[i][1], cz + n * prof[i][0], c * nr, ny, n * nr, s, prof[i][1]);
      }
    }
    for (let i = 0; i < prof.length - 1; i++) for (let s = 0; s < seg; s++) {
      const p = base + i * (seg + 1) + s, q = p + seg + 1;
      this.tri(p, q, p + 1); this.tri(p + 1, q, q + 1);
    }
  }

  finish(): PackedMesh | null {
    if (!this.t) return null;
    return { pos: this.pos.slice(0, this.v * 4), nor: this.nor.slice(0, this.v * 4), col: this.col.slice(0, this.v * 4), uv: this.uvs.slice(0, this.v * 2), idx: this.idx.slice(0, this.t) };
  }
}
