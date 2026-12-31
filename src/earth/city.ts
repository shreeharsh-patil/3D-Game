import * as THREE from 'three';
import { LITE, clamp, tileAt, tileOrigin, tileSize } from './geo';
import type { HeightField } from './heightField';
import type { Jobs } from './jobs';
import { Flora, NEAR_M, thinning } from './flora';
import { cityMaterial } from './cityMaterial';
import { roadMaterial } from './materials';
import { POS_UNIT, type PackedMesh } from './meshBuilder';
import type { CityResult, HeightPatch, RoadLines, TreeSet } from './protocol';

const Z = 15;
const S = tileSize(Z);
interface Grove { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; set: TreeSet; n: number; x: number; z: number; y: number; palm: boolean; c: Chunk }
export interface Chunk {
  key: string; tx: number; ty: number; cx: number; cz: number; y: number; busy: boolean; failed: number; ready: boolean; fine: boolean;
  group: THREE.Group | null; near: THREE.Mesh | null; far: THREE.Mesh | null; roads: THREE.Mesh | null; groves: Grove[]; mat: THREE.MeshLambertMaterial | null; photo: THREE.Texture | null;
  lines: RoadLines | null; buildings: number; dist: number;
}

function toGeometry(p: PackedMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), pos = new THREE.InterleavedBuffer(p.pos, 4), nor = new THREE.InterleavedBuffer(p.nor, 4);
  g.setAttribute('position', new THREE.InterleavedBufferAttribute(pos, 3, 0)); g.setAttribute('aSeed', new THREE.InterleavedBufferAttribute(pos, 1, 3));
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(nor, 3, 0, true)); g.setAttribute('aMat', new THREE.InterleavedBufferAttribute(nor, 1, 3, true));
  g.setAttribute('aCol', new THREE.BufferAttribute(p.col, 4, true)); g.setAttribute('aUv', new THREE.BufferAttribute(p.uv, 2));
  g.setIndex(new THREE.BufferAttribute(p.idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), (S * 0.85) / POS_UNIT);
  return g;
}

/** Streams buildings, trees and roads around the camera in 1.2 km chunks. */
export class City {
  readonly group = new THREE.Group();
  readonly chunks = new Map<string, Chunk>();
  detail = 1; showTrees = true; showBuildings = true; showRoads = true;
  loading = 0; version = 0;
  private inflight = 0;
  private done: Array<() => void> = [];
  private have: Set<string>;
  private roadMat = roadMaterial();
  readonly flora: Flora;
  private frustum = new THREE.Frustum();
  private pm = new THREE.Matrix4();
  private sphere = new THREE.Sphere();

  constructor(private hf: HeightField, private jobs: Jobs, tiles: string[], private keepOut: Array<[number, number, number]>, private maxAniso: number, renderer: THREE.WebGLRenderer) { this.have = new Set(tiles); this.flora = new Flora(renderer); this.group.add(this.flora.near); }

  private patch(x0: number, z0: number, x1: number, z1: number): HeightPatch {
    const { cell, x0: gx, z0: gz, w, h, scale } = this.hf.idx;
    const a = clamp(Math.floor((x0 - gx) / cell) - 3, 0, w - 8), b = clamp(Math.floor((z0 - gz) / cell) - 3, 0, h - 8);
    const c = clamp(Math.ceil((x1 - gx) / cell) + 4, a + 8, w), d = clamp(Math.ceil((z1 - gz) / cell) + 4, b + 8, h), grid = new Uint16Array((c - a) * (d - b));
    for (let y = b; y < d; y++) grid.set(this.hf.grid.subarray(y * w + a, y * w + c), (y - b) * (c - a));
    return { grid, w: c - a, h: d - b, x0: gx + a * cell, z0: gz + b * cell, cell, scale };
  }

  /** Far chunks start with a photo of a quarter the size (4 requests, not 16) and sharpen on approach. */
  private wantsFine(c: Chunk): boolean { return !LITE && Math.hypot(c.dist, this.agl) < 1900 * clamp(this.detail, 0.6, 1.2); }
  private agl = 0;
  private async load(c: Chunk): Promise<void> {
    c.busy = true; this.inflight++;
    const x0 = c.cx - S / 2, z0 = c.cz - S / 2;
    try {
      const M = S * 0.75; // roads of the parent tile reach past the chunk
      await this.hf.ensure(x0 - M, z0 - M, x0 + S + M, z0 + S + M);
      const keep = this.keepOut.filter(([x, z, r]) => Math.abs(x - c.cx) < S + r && Math.abs(z - c.cz) < S + r).flat();
      const fine = this.wantsFine(c);
      const r = await this.jobs.run({ kind: 'city', fine, tx: c.tx, ty: c.ty, hasData: true, patch: this.patch(x0 - M, z0 - M, x0 + S + M, z0 + S + M), keepOut: new Float32Array(keep) });
      if (this.chunks.get(c.key) !== c) { r.image?.close(); return; }
      this.done.push(() => { c.fine = fine; this.build(c, r); });
    } catch (e) { c.failed = performance.now() + 6000; c.busy = false; console.warn('City chunk', c.key, e); } finally { this.inflight--; }
  }

  private build(c: Chunk, r: CityResult): void {
    if (this.chunks.get(c.key) !== c) { r.image?.close(); c.busy = false; return; }
    this.clear(c);
    c.busy = false; c.ready = true; c.y = r.y0; c.lines = r.lines; c.buildings = r.buildings;
    const g = (c.group = new THREE.Group()); g.position.set(c.cx, r.y0, c.cz);
    if (r.image) {
      const im = r.image, t = (c.photo = new THREE.Texture(im)); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = Math.min(4, this.maxAniso); t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
      t.onUpdate = () => { im.close(); t.onUpdate = null; };
    }
    c.mat = cityMaterial(c.photo, new THREE.Vector4(1 / S, 1 / S, -(c.cx - S / 2) / S, -(c.cz - S / 2) / S));
    const add = (p: PackedMesh | null, mat: THREE.Material, cast: boolean): THREE.Mesh | null => {
      if (!p) return null;
      const m = new THREE.Mesh(toGeometry(p), mat); m.scale.setScalar(POS_UNIT); m.castShadow = cast; m.receiveShadow = true; m.visible = false; g.add(m); return m;
    };
    c.near = add(r.near, c.mat, true); c.far = add(r.far, c.mat, true); c.roads = add(r.roads, this.roadMat, false);
    if (c.roads) c.roads.renderOrder = 1;
    r.trees.forEach((s, i) => { this.grove(c, s.leaf, i, false); this.grove(c, s.palm, i, true); });
    g.updateMatrixWorld(true); this.group.add(g); this.version++;
  }
  private grove(c: Chunk, s: TreeSet, i: number, palm: boolean): void {
    if (!s.n) return;
    this.flora.mark(s.pos, s.tint, s.n);
    const pos = new THREE.InstancedBufferAttribute(s.pos, 4), tint = new THREE.InstancedBufferAttribute(s.tint, 4, true);
    const lx = ((i & 1) - 0.5) * (S / 2), lz = ((i >> 1) - 0.5) * (S / 2); let lo = Infinity, hi = -Infinity;
    for (let k = 1; k < s.pos.length; k += 4) { const y = s.pos[k] * POS_UNIT; lo = Math.min(lo, y); hi = Math.max(hi, y); }
    const q = new THREE.InstancedBufferGeometry(), b = this.flora.quad, mt = this.flora.material(palm); q.index = b.index; q.setAttribute('position', b.attributes.position); q.setAttribute('uv', b.attributes.uv);
    q.setAttribute('aPos', pos); q.setAttribute('aTint', tint); q.instanceCount = s.n; q.boundingSphere = new THREE.Sphere(new THREE.Vector3(lx, (lo + hi) / 2, lz), S * 0.37 + (hi - lo) / 2 + 25);
    const m = new THREE.Mesh(q, mt.color); m.customDepthMaterial = mt.depth; this.flora.casts(m); m.receiveShadow = true; m.visible = false;
    c.group!.add(m); c.groves.push({ mesh: m, set: s, n: s.n, x: c.cx + lx, z: c.cz + lz, y: c.y + (lo + hi) / 2, palm, c });
  }

  update(cam: THREE.PerspectiveCamera, ground: number): void {
    const p = cam.position, agl = (this.agl = Math.max(0, p.y - ground)), D = this.detail;
    const reach = agl > 9000 ? 0 : clamp(3200 + agl * 1.5, 0, 7600) * clamp(D, 0.55, 1.2) * (LITE ? 0.7 : 1);
    const t = tileAt(p.x, p.z, Z), R = Math.ceil(reach / S);
    this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pm);
    const want: Array<{ c: Chunk; s: number }> = [];
    const distTo = (cx: number, cz: number) => Math.hypot(Math.max(0, Math.abs(p.x - cx) - S / 2), Math.max(0, Math.abs(p.z - cz) - S / 2));
    if (reach) for (let ty = t.ty - R; ty <= t.ty + R; ty++) for (let tx = t.tx - R; tx <= t.tx + R; tx++) {
      if (!this.have.has(`${tx >> 1}_${ty >> 1}`)) continue;
      const key = `${tx}_${ty}`, o = tileOrigin(tx, ty, Z), cx = o.x + S / 2, cz = o.z + S / 2, d = distTo(cx, cz);
      if (d > reach) continue;
      let c = this.chunks.get(key);
      const seen = this.frustum.intersectsSphere(this.sphere.set(new THREE.Vector3(cx, this.hf.at(cx, cz), cz), S * 0.75));
      if (!c) { if (!seen && d > 900) continue; c = { key, tx, ty, cx, cz, y: 0, busy: false, failed: 0, ready: false, fine: false, group: null, near: null, far: null, roads: null, groves: [], mat: null, photo: null, lines: null, buildings: 0, dist: d }; this.chunks.set(key, c); }
      c.dist = d;
      if (!c.busy && performance.now() > c.failed) {
        if (!c.ready) want.push({ c, s: d * (seen ? 1 : 3) }); else if (!c.fine && seen && this.wantsFine(c)) want.push({ c, s: d + 4000 });
      }
    }
    want.sort((a, b) => a.s - b.s);
    for (const { c } of want) { if (this.inflight >= 6) break; void this.load(c); }
    if (this.done.length) this.done.shift()!();
    this.loading = want.length + this.inflight + this.done.length;

    const slant = (d: number) => Math.hypot(d, agl);
    for (const c of this.chunks.values()) {
      c.dist = distTo(c.cx, c.cz);
      if (c.dist > Math.max(reach, 1500) * 1.35 + 1200) { this.drop(c); continue; }
      if (!c.ready) continue;
      const d = slant(c.dist), close = d < 600 * D;
      const vis = c.dist <= reach * 1.1;
      if (c.near) c.near.visible = this.showBuildings && close;
      if (c.far) c.far.visible = this.showBuildings && !close && vis;
      if (c.roads) c.roads.visible = this.showRoads && d < 2600;
      for (const g of c.groves) {
        const gd = slant(Math.max(0, Math.hypot(p.x - g.x, p.z - g.z) - S * 0.36)), max = 6800 * D;
        g.mesh.visible = this.showTrees && gd < max;
        // Sets are shuffled, so a shorter draw thins the wood evenly in the distance
        if (g.mesh.visible) g.mesh.geometry.instanceCount = Math.ceil(g.n * thinning(gd / max) * clamp(D * 1.2, 0.5, 1));
      }
    }
    this.flora.farR.value = 6800 * D;
    this.flora.update(p, this.version, this.showTrees && agl < NEAR_M, () => this.closeGroves(p));
  }
  private *closeGroves(p: THREE.Vector3) {
    for (const c of this.chunks.values()) if (c.ready && c.dist < NEAR_M) for (const g of c.groves)
      if (Math.abs(p.x - g.x) < S / 4 + NEAR_M && Math.abs(p.z - g.z) < S / 4 + NEAR_M) yield { pos: g.set.pos, tint: g.set.tint, n: g.mesh.geometry.instanceCount, ox: c.cx, oy: c.y, oz: c.cz, palm: g.palm };
  }
  private drop(c: Chunk): void {
    this.chunks.delete(c.key); this.clear(c);
  }
  private clear(c: Chunk): void {
    if (!c.group) return;
    this.group.remove(c.group);
    for (const m of [c.near, c.far, c.roads]) m?.geometry.dispose();
    for (const { mesh: { geometry: q } } of c.groves) { q.index = null; q.deleteAttribute('position'); q.deleteAttribute('uv'); q.dispose(); }
    c.photo?.dispose(); c.mat?.dispose(); c.group = c.near = c.far = c.roads = c.photo = c.mat = null; c.groves = []; this.version++;
  }
  dispose(): void { for (const c of [...this.chunks.values()]) this.drop(c); this.roadMat.dispose(); this.flora.dispose(); }
}
