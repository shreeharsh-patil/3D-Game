import * as THREE from 'three';
import { LITE, tileAt, tileOrigin, tileSize } from './geo';
import type { HeightField } from './heightField';
import type { Jobs } from './jobs';
import { SEA, terrainMaterial } from './materials';

const SEG = 32, MIN_Z = 8, MAX_Z = 17, TEX = 512;
/** The photo service switches to another, greener mosaic at imagery zoom 12 (quad 11). Goa always uses that one; beyond, the old one is toned to match. */
const KEEP = LITE ? 100 : 170;
const M = 70000, MOSAIC_Z = 11, OLD_TONE = new THREE.Color(1.12, 1.36, 1.6);
export interface WaterIndex { tiles: Record<string, 1 | 2>; overview: [number, number, number, number] }

interface Node {
  z: number; tx: number; ty: number; size: number; cx: number; cz: number; box: THREE.Box3;
  kids: Node[] | null; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> | null;
  busy: boolean; failed: number; used: number; exact: boolean; score: number;
}

/** Level-of-detail quadtree: aerial photo tiles draped over the terrain, about 1 photo pixel per screen pixel. */
export class Terrain {
  readonly group = new THREE.Group();
  detail = 1;
  loading = 0;
  drawn = 0;
  private roots: Node[] = [];
  private index: THREE.BufferAttribute;
  private uv: THREE.BufferAttribute;
  private frame = 0;
  private want: Node[] = [];
  private live = new Set<Node>();
  private inflight = 0;
  private hold = true; private missing = 0; private since = 0; private held = 20000;
  private uploads: Array<() => void> = [];
  private waterTex = new Map<string, THREE.Texture>();
  private overview: THREE.Texture;
  private white = flat(255);
  private black = flat(0);
  private frustum = new THREE.Frustum();
  private pm = new THREE.Matrix4();
  private loader = new THREE.TextureLoader();

  constructor(private hf: HeightField, private jobs: Jobs, private water: WaterIndex, private maxAniso: number) {
    const n = SEG + 1, idx: number[] = [], uv: number[] = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) uv.push(x / SEG, y / SEG);
    for (let y = 0; y < SEG; y++) for (let x = 0; x < SEG; x++) { const a = y * n + x; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
    // skirts hide the hairline gaps between neighbouring levels
    const ring: number[] = [];
    for (let x = 0; x < SEG; x++) ring.push(x);
    for (let y = 0; y < SEG; y++) ring.push(y * n + SEG);
    for (let x = SEG; x > 0; x--) ring.push(SEG * n + x);
    for (let y = SEG; y > 0; y--) ring.push(y * n);
    const b = n * n;
    ring.forEach((v, i) => { uv.push(uv[v * 2], uv[v * 2 + 1]); const j = (i + 1) % ring.length; idx.push(v, ring[j], b + i, ring[j], b + j, b + i); });
    this.ring = ring;
    this.index = new THREE.Uint16BufferAttribute(idx, 1);
    this.uv = new THREE.Float32BufferAttribute(uv, 2);
    this.overview = this.loader.load('/earth/water/overview.png'); dataTex(this.overview);
    const [wx, wz, ww, wh] = water.overview; SEA.tex.value = this.loader.load('/earth/water/sea.png'); dataTex(SEA.tex.value); SEA.tr.value.set(1 / ww, 1 / wh, -wx / ww, -wz / wh);
    const { idx: h } = hf, a = tileAt(h.x0, h.z0, MIN_Z), c = tileAt(h.x0 + h.w * h.cell, h.z0 + h.h * h.cell, MIN_Z);
    for (let ty = a.ty - 1; ty <= c.ty + 1; ty++) for (let tx = a.tx - 1; tx <= c.tx + 1; tx++) this.roots.push(this.node(MIN_Z, tx, ty));
  }
  private ring: number[];

  private node(z: number, tx: number, ty: number): Node {
    const o = tileOrigin(tx, ty, z), size = tileSize(z);
    const top = z < 12 ? 1050 : Math.max(this.hf.at(o.x + size / 2, o.z + size / 2) + 220, 40);
    return { z, tx, ty, size, cx: o.x + size / 2, cz: o.z + size / 2, box: new THREE.Box3(new THREE.Vector3(o.x, -20, o.z), new THREE.Vector3(o.x + size, top, o.z + size)), kids: null, mesh: null, busy: false, failed: 0, used: 0, exact: false, score: 0 };
  }

  private waterFor(n: Node): { tex: THREE.Texture; tr: THREE.Vector4; unit: number } {
    if (n.z >= 12) {
      const k = n.z - 12, wx = n.tx >> k, wy = n.ty >> k, key = `${wx}_${wy}`, o = tileOrigin(wx, wy, 12), s = tileSize(12);
      const tr = new THREE.Vector4(1 / s, 1 / s, -o.x / s, -o.z / s), st = this.water.tiles[key];
      if (st === 1) return { tex: this.white, tr, unit: 1 };
      if (st === 2) {
        let t = this.waterTex.get(key);
        if (!t) { t = this.loader.load(`/earth/water/${key}.png`); dataTex(t); this.waterTex.set(key, t); }
        return { tex: t, tr, unit: 1 };
      }
      const [x0, z0, w, h] = this.water.overview;
      if (n.cx > x0 && n.cx < x0 + w && n.cz > z0 && n.cz < z0 + h) return { tex: this.black, tr, unit: 1 };
    }
    const [x0, z0, w, h] = this.water.overview;
    return { tex: this.overview, tr: new THREE.Vector4(1 / w, 1 / h, -x0 / w, -z0 / h), unit: 8 };
  }

  private geometry(n: Node, reuse?: THREE.BufferGeometry): THREE.BufferGeometry {
    const c = SEG + 1, total = c * c + this.ring.length, pos = new Float32Array(total * 3), nor = new Int8Array(total * 4);
    const x0 = n.cx - n.size / 2, z0 = n.cz - n.size / 2, st = n.size / SEG, at = this.hf.at;
    const pad = c + 2, H = new Float32Array(pad * pad);
    let lo = Infinity, hi = -Infinity;
    for (let y = 0; y < pad; y++) for (let x = 0; x < pad; x++) { const h = at(x0 + (x - 1) * st, z0 + (y - 1) * st); H[y * pad + x] = h; lo = Math.min(lo, h); hi = Math.max(hi, h); }
    for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) {
      const i = y * c + x, p = (y + 1) * pad + x + 1;
      pos[i * 3] = x * st - n.size / 2; pos[i * 3 + 1] = H[p]; pos[i * 3 + 2] = y * st - n.size / 2;
      const gx = (H[p - 1] - H[p + 1]) / (2 * st), gz = (H[p - pad] - H[p + pad]) / (2 * st), l = 127 / Math.hypot(gx, 1, gz);
      nor[i * 4] = gx * l; nor[i * 4 + 1] = l; nor[i * 4 + 2] = gz * l;
    }
    const drop = Math.min(400, n.size * 0.03);
    this.ring.forEach((v, i) => { const k = c * c + i; pos[k * 3] = pos[v * 3]; pos[k * 3 + 1] = pos[v * 3 + 1] - drop; pos[k * 3 + 2] = pos[v * 3 + 2]; nor.copyWithin(k * 4, v * 4, v * 4 + 4); });
    n.box.min.y = lo - 1; n.box.max.y = hi + 1;
    const g = reuse ?? new THREE.BufferGeometry();
    g.setIndex(this.index); g.setAttribute('uv', this.uv);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (lo + hi) / 2, 0), n.size * 0.75 + (hi - lo));
    return g;
  }

  private async fetchNode(n: Node): Promise<void> {
    n.busy = true; this.inflight++;
    const x0 = n.cx - n.size / 2, z0 = n.cz - n.size / 2;
    try {
      const need = n.z >= 12 ? this.hf.ensure(x0, z0, x0 + n.size, z0 + n.size) : null;
      const [r] = await Promise.all([this.jobs.run({ kind: 'image', z: n.z, tx: n.tx, ty: n.ty }), need]);
      if (!r.image) throw new Error('no imagery');
      const image = r.image;
      this.uploads.push(() => {
        const t = new THREE.Texture(image); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = this.maxAniso; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
        t.onUpdate = () => { image.close(); t.onUpdate = null; };
        const w = this.waterFor(n), m = new THREE.Mesh(this.geometry(n), terrainMaterial(t, w.tex, w.tr, w.unit));
        if (n.z < MOSAIC_Z) m.material.color.copy(OLD_TONE);
        m.position.set(n.cx, 0, n.cz); m.matrixAutoUpdate = false; m.updateMatrix(); m.visible = false; m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = 3; // after trees and buildings: hidden ground costs nothing
        n.mesh = m; n.exact = n.z >= 12 || this.hf.ready(x0, z0, x0 + n.size, z0 + n.size); this.group.add(m); this.live.add(n); n.busy = false;
      });
    } catch { n.failed = performance.now() + 4000; n.busy = false; } finally { this.inflight--; }
  }

  private inGoa(n: Node): boolean {
    const h = this.hf.idx, r = n.size / 2;
    // well past the border, so that the change of mosaic is never in the picture
    return n.cx + r > h.x0 - M && n.cx - r < h.x0 + h.w * h.cell + M && n.cz + r > h.z0 - M && n.cz - r < h.z0 + h.h * h.cell + M;
  }
  private visit(n: Node, cam: THREE.Vector3, k: number, forced: boolean): boolean {
    n.used = this.frame;
    const seen = this.frustum.intersectsBox(n.box), d = Math.max(n.box.distanceToPoint(cam), 1);
    n.score = (n.size / TEX) * (k / d) * (seen ? 1 : 0.18) * (n.mesh ? 1 : 4);
    if (!n.mesh && !n.busy && performance.now() > n.failed) this.want.push(n);
    const sharp = (n.size / TEX) * (k / d) > 1.15 / this.detail, split = n.z < MAX_Z && seen && (sharp || (n.z < MOSAIC_Z && this.inGoa(n)));
    // from far out, change to the better mosaic in one go once all of it is here, not tile by tile
    if (split && !sharp && n.z === MOSAIC_Z - 1 && n.mesh && this.hold) {
      n.kids ??= [0, 1, 2, 3].map((i) => this.node(n.z + 1, n.tx * 2 + (i & 1), n.ty * 2 + (i >> 1)));
      for (const c of n.kids) { c.used = this.frame; if (!c.mesh && this.frustum.intersectsBox(c.box)) { this.missing++; if (!c.busy && performance.now() > c.failed) { c.score = n.score; this.want.push(c); } } }
      n.mesh.visible = true; this.drawn++; return true;
    }
    if (split) {
      n.kids ??= [0, 1, 2, 3].map((i) => this.node(n.z + 1, n.tx * 2 + (i & 1), n.ty * 2 + (i >> 1)));
      const ok = n.kids.every((c) => c.mesh || !this.frustum.intersectsBox(c.box));
      if (ok || !n.mesh) { let all = true; for (const c of n.kids) all = this.visit(c, cam, k, forced || ok) && all; if (all || ok) return true; }
      else for (const c of n.kids) { c.used = this.frame; if (!c.mesh && !c.busy && performance.now() > c.failed) { c.score = n.score * 1.5; this.want.push(c); } }
    }
    if (n.mesh) { if (seen) { n.mesh.visible = true; this.drawn++; } return true; }
    return !seen;
  }

  update(cam: THREE.PerspectiveCamera, heightPx: number): void {
    this.frame++; this.want.length = 0; this.drawn = 0;
    for (const n of this.live) if (n.mesh) n.mesh.visible = false;
    this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pm);
    const k = heightPx / (2 * Math.tan((cam.fov * Math.PI) / 360));
    if (cam.position.y < 20000 || cam.position.y > this.held * 1.15) { this.hold = true; this.since = 0; this.held = cam.position.y; } this.missing = 0;
    for (const r of this.roots) this.visit(r, cam.position, k, false);
    if (cam.position.y >= 20000 && this.hold) { this.since ||= performance.now(); if (!this.missing || performance.now() - this.since > 20000) this.hold = false; }
    this.want.sort((a, b) => b.score - a.score);
    for (const n of this.want) { if (this.inflight >= 14) break; void this.fetchNode(n); }
    for (let i = 0; i < 3 && this.uploads.length; i++) this.uploads.shift()!();
    this.loading = this.want.length + this.inflight + this.uploads.length;
    if (this.live.size > KEEP + 40 && this.frame % 20 === 0) this.evict();
  }
  private evict(): void {
    const old = [...this.live].filter((n) => n.used < this.frame - 60 && n.z > MIN_Z).sort((a, b) => a.used - b.used);
    for (const n of old.slice(0, this.live.size - KEEP)) this.drop(n);
    if (this.waterTex.size < 10) return;
    const used = new Set<THREE.Texture>(); for (const n of this.live) if (n.mesh) used.add((n.mesh.material.userData.own as { uWater: { value: THREE.Texture } }).uWater.value);
    for (const [k, t] of this.waterTex) if (!used.has(t)) { t.dispose(); this.waterTex.delete(k); }
  }
  private drop(n: Node): void {
    if (n.mesh) { this.group.remove(n.mesh); n.mesh.geometry.dispose(); n.mesh.material.map?.dispose(); n.mesh.material.dispose(); n.mesh = null; }
    this.live.delete(n);
  }
  dispose(): void { for (const n of [...this.live]) this.drop(n); for (const t of this.waterTex.values()) t.dispose(); this.overview.dispose(); }
}
/** One byte per pixel on the graphics card; the shaders only read red. */
function dataTex(t: THREE.Texture): void { t.format = THREE.RedFormat; t.flipY = false; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.colorSpace = THREE.NoColorSpace; }
function flat(v: number): THREE.Texture { const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1); t.needsUpdate = true; return t; }
