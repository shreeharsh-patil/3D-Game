/**
 * Local metric frame shared by the baked tiles (scripts/earth/common.py) and the older
 * landmark modules: metres around the anchor, +X east, +Y up, +Z south.
 */
export const LON0 = 73.83645;
export const LAT0 = 15.502;
const RAD = Math.PI / 180;
export const K = 6371008.8 * Math.cos(LAT0 * RAD);
const merc = (lat: number) => Math.asinh(Math.tan(lat * RAD));
const M0 = merc(LAT0);

export interface XZ { x: number; z: number }
export const toLocal = (lon: number, lat: number): XZ => ({ x: (lon - LON0) * RAD * K, z: -(merc(lat) - M0) * K });
export const toLonLat = (x: number, z: number) => ({ lon: LON0 + x / K / RAD, lat: Math.atan(Math.sinh(M0 - z / K)) / RAD });
export const tileSize = (z: number) => (2 * Math.PI * K) / 2 ** z;
export const tileOrigin = (tx: number, ty: number, z: number): XZ => {
  const n = 2 ** z;
  return {
    x: ((tx / n) * 2 * Math.PI - Math.PI - LON0 * RAD) * K,
    z: (M0 - (Math.PI - (ty / n) * 2 * Math.PI)) * K,
  };
};
export const tileAt = (x: number, zz: number, z: number) => {
  const o = tileOrigin(0, 0, z);
  const s = tileSize(z);
  return { tx: Math.floor((x - o.x) / s), ty: Math.floor((zz - o.z) / s) };
};
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Phones, tablets and small machines get smaller caches: running out of graphics memory kills the page. */
export const LITE = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4);
