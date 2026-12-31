import { decodeHeights, gunzip, sampleCubic, type HeightIndex } from './heightCodec';

/** CPU copy of Goa's terrain. Starts from a coarse grid, refines in 7.7 km blocks on demand. */
export class HeightField {
  readonly grid: Uint16Array;
  private pending = new Map<string, Promise<void>>();
  private done = new Set<string>();
  private have: Set<string>;

  private constructor(readonly idx: HeightIndex, base: Uint16Array) {
    const { w, h } = idx;
    this.have = new Set(idx.blocks);
    this.grid = new Uint16Array(w * h);
    const bw = w / 8, bh = h / 8;
    for (let y = 0; y < h; y++) {
      const fy = Math.min(bh - 1, y / 8), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(bw - 1, x / 8), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
        const a = base[y0 * bw + x0] * (1 - tx) + base[y0 * bw + x1] * tx;
        const b = base[y1 * bw + x0] * (1 - tx) + base[y1 * bw + x1] * tx;
        this.grid[y * w + x] = a * (1 - ty) + b * ty;
      }
    }
  }

  static async load(idx: HeightIndex): Promise<HeightField> {
    const res = await fetch('/earth/height/base.bin');
    if (!res.ok) throw new Error(`Terrain could not be loaded (${res.status})`);
    return new HeightField(idx, decodeHeights(await gunzip(res), idx.w / 8, idx.h / 8));
  }

  /** Terrain height in metres; 0 at sea. */
  at = (x: number, z: number): number => {
    const { cell, x0, z0, w, h, scale } = this.idx;
    return sampleCubic(this.grid, w, h, (x - x0) / cell, (z - z0) / cell) / scale;
  };

  private keys(x0: number, z0: number, x1: number, z1: number): string[] {
    const s = this.idx.cell * this.idx.block, m = this.idx.cell * 2, out: string[] = [];
    for (let by = Math.floor((z0 - m - this.idx.z0) / s); by <= Math.floor((z1 + m - this.idx.z0) / s); by++)
      for (let bx = Math.floor((x0 - m - this.idx.x0) / s); bx <= Math.floor((x1 + m - this.idx.x0) / s); bx++) {
        const k = `${bx}_${by}`;
        if (this.have.has(k)) out.push(k);
      }
    return out;
  }
  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    return this.keys(x0, z0, x1, z1).every((k) => this.done.has(k));
  }
  /** Load full resolution for an area. A failed block keeps the coarse terrain. */
  async ensure(x0: number, z0: number, x1: number, z1: number): Promise<void> {
    await Promise.all(this.keys(x0, z0, x1, z1).map((k) => {
      let p = this.pending.get(k);
      if (!p) {
        p = this.loadBlock(k).catch(() => { this.done.add(k); });
        this.pending.set(k, p);
      }
      return p;
    }));
  }
  private async loadBlock(k: string): Promise<void> {
    const res = await fetch(`/earth/height/${k}.bin`);
    if (!res.ok) throw new Error(String(res.status));
    const n = this.idx.block, d = decodeHeights(await gunzip(res), n, n);
    const [bx, by] = k.split('_').map(Number);
    for (let y = 0; y < n; y++) this.grid.set(d.subarray(y * n, y * n + n), (by * n + y) * this.idx.w + bx * n);
    this.done.add(k);
  }

  /** First hit of a ray with the terrain, or null when it leaves towards the sky. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist = 160000): { x: number; y: number; z: number; t: number } | null {
    let t = 0, prev = 0;
    for (let i = 0; i < 220 && t < maxDist; i++) {
      const gap = oy + dy * t - this.at(ox + dx * t, oz + dz * t);
      if (gap <= 0) {
        let a = prev, b = t;
        for (let j = 0; j < 14; j++) {
          const m = (a + b) / 2;
          if (oy + dy * m - this.at(ox + dx * m, oz + dz * m) <= 0) b = m; else a = m;
        }
        const x = ox + dx * b, z = oz + dz * b;
        return { x, y: this.at(x, z), z, t: b };
      }
      if (dy >= 0 && oy + dy * t > 1100) return null;
      prev = t;
      t += Math.max(1, gap * 0.55, t * 0.004);
    }
    return null;
  }
}
