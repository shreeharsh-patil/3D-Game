/** Terrain blocks: zig-zag delta coded uint16 split in low/high byte planes, gzipped. */
export async function gunzip(res: Response): Promise<ArrayBuffer> {
  const buf = await res.arrayBuffer();
  const u = new Uint8Array(buf, 0, 2);
  // Some hosts already unpack .bin files that carry a gzip header
  if (u[0] !== 0x1f || u[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export function decodeHeights(buf: ArrayBuffer, w: number, h: number): Uint16Array {
  const b = new Uint8Array(buf);
  const n = w * h;
  const out = new Uint16Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const z = b[i] | (b[i + n] << 8);
      const d = (z >>> 1) ^ -(z & 1);
      out[i] = (x ? out[i - 1] : y ? out[i - w] : 0) + d;
    }
  }
  return out;
}

export interface HeightIndex { cell: number; block: number; w: number; h: number; x0: number; z0: number; scale: number; blocks: string[] }

/** Bilinear/bicubic sampling over a height grid in 1/scale metres. */
export function sampleCubic(g: Uint16Array, w: number, h: number, fx: number, fz: number): number {
  const X = Math.max(1, Math.min(w - 3, Math.floor(fx)));
  const Z = Math.max(1, Math.min(h - 3, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - X));
  const tz = Math.max(0, Math.min(1, fz - Z));
  // Uniform cubic B-spline: C2 smooth, so no grid creases show up in the relief
  const ax = 1 - tx, az = 1 - tz;
  const wx0 = (ax * ax * ax) / 6, wx1 = (3 * tx * tx * tx - 6 * tx * tx + 4) / 6, wx3 = (tx * tx * tx) / 6, wx2 = 1 - wx0 - wx1 - wx3;
  const wz0 = (az * az * az) / 6, wz1 = (3 * tz * tz * tz - 6 * tz * tz + 4) / 6, wz3 = (tz * tz * tz) / 6, wz2 = 1 - wz0 - wz1 - wz3;
  let i = (Z - 1) * w + X - 1;
  const r0 = g[i] * wx0 + g[i + 1] * wx1 + g[i + 2] * wx2 + g[i + 3] * wx3; i += w;
  const r1 = g[i] * wx0 + g[i + 1] * wx1 + g[i + 2] * wx2 + g[i + 3] * wx3; i += w;
  const r2 = g[i] * wx0 + g[i + 1] * wx1 + g[i + 2] * wx2 + g[i + 3] * wx3; i += w;
  const r3 = g[i] * wx0 + g[i + 1] * wx1 + g[i + 2] * wx2 + g[i + 3] * wx3;
  return r0 * wz0 + r1 * wz1 + r2 * wz2 + r3 * wz3;
}
