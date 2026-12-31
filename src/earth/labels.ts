import * as THREE from 'three';
import type { Earth, Frame, Layer } from './engine';
import { clamp } from './geo';
import { svgText } from './ui/icons';

/** Something that can carry a label. Moving things simply change x, y, z between frames. */
export interface LabelItem {
  key: string; text: string; x: number; z: number;
  /** Absolute height for things in the air; otherwise the label sits just above the ground. */
  y?: number;
  icon: string; color: string; style: 'town' | 'spot' | 'minor' | 'move';
  /** Farthest camera distance in metres at which the label is worth showing. */
  reach: number;
  /** Higher wins when labels overlap. */
  weight: number;
}
interface Slot { el: HTMLDivElement; ico: HTMLElement; txt: HTMLSpanElement; item: LabelItem | null; w: number; x: number; y: number; on: boolean }
const POOL = 48, GRID = 4000;

/** DOM labels over the canvas: picked a few times per second, moved every frame, never through React. */
export class Labels implements Layer {
  visible = true;
  max = 45;
  selected: LabelItem | null = null;
  /** Panels on top of the map, as left, top, right, bottom in canvas pixels. */
  avoid: number[][] = [];
  /** Vehicles and other movers, asked for at every selection pass. */
  movers: () => LabelItem[] = () => [];
  private grid = new Map<string, LabelItem[]>();
  private always: LabelItem[] = [];
  private root = document.createElement('div');
  private slots: Slot[] = [];
  private widths = new Map<string, number>();
  private ctx = document.createElement('canvas').getContext('2d')!;
  private next = 0;
  private m = new THREE.Matrix4();
  private v = new THREE.Vector4();

  constructor(private earth: Earth, host: HTMLElement) {
    this.root.className = 'ea-labels'; this.root.setAttribute('aria-hidden', 'true'); host.appendChild(this.root);
    for (let i = 0; i < POOL; i++) {
      const el = document.createElement('div'), ico = document.createElement('i'), txt = document.createElement('span');
      el.className = 'ea-label'; el.append(ico, txt); this.root.appendChild(el);
      this.slots.push({ el, ico, txt, item: null, w: 0, x: 0, y: 0, on: false });
    }
    document.fonts?.ready.then(() => this.widths.clear()).catch(() => {});
  }

  setItems(items: LabelItem[]): void {
    this.grid.clear(); this.always = [];
    for (const it of items) {
      if (it.reach > 30000) { this.always.push(it); continue; }
      const k = `${Math.floor(it.x / GRID)}_${Math.floor(it.z / GRID)}`, c = this.grid.get(k);
      if (c) c.push(it); else this.grid.set(k, [it]);
    }
    this.next = 0;
  }
  refresh(): void { this.next = 0; }

  private height(it: LabelItem, dist: number): number { return it.y ?? this.earth.hf.at(it.x, it.z) + (it.style === 'town' ? 30 : 16) + Math.min(60, dist * 0.004); }
  private project(it: LabelItem, f: Frame): { x: number; y: number; d: number } | null {
    const p = f.cam.position, d = Math.hypot(it.x - p.x, it.z - p.z, (it.y ?? 0) - p.y);
    this.v.set(it.x, this.height(it, d), it.z, 1).applyMatrix4(this.m);
    if (this.v.w <= 0) return null;
    return { x: (this.v.x / this.v.w * 0.5 + 0.5) * f.width, y: (0.5 - this.v.y / this.v.w * 0.5) * f.height, d };
  }
  private width(it: LabelItem): number {
    const k = it.style + it.text; let w = this.widths.get(k);
    if (w === undefined) {
      this.ctx.font = it.style === 'town' ? "400 17px 'Young Serif', Georgia, serif" : "600 13px Figtree, system-ui, sans-serif";
      w = this.ctx.measureText(it.text).width + (it.style === 'spot' || it.style === 'move' ? 27 : 2);
      if (this.widths.size > 6000) this.widths.clear();
      this.widths.set(k, w);
    }
    return w;
  }
  /** True when a hill stands between the camera and the label. */
  private hidden(it: LabelItem, f: Frame, d: number): boolean {
    const p = f.cam.position, y = this.height(it, d) + 6, n = Math.min(28, 8 + Math.floor(d / 700));
    for (let i = 1; i < n; i++) { const t = i / n; if (this.earth.hf.at(p.x + (it.x - p.x) * t, p.z + (it.z - p.z) * t) > p.y + (y - p.y) * t) return true; }
    return false;
  }

  private select(f: Frame): void {
    const p = f.cam.position, c = this.earth.controls.cur, cand: Array<{ it: LabelItem; x: number; y: number; d: number; s: number }> = [];
    const shown = new Set(this.slots.filter((s) => s.on && s.item).map((s) => s.item!.key));
    const consider = (it: LabelItem) => {
      const dx = it.x - p.x, dz = it.z - p.z;
      if (it !== this.selected && dx * dx + dz * dz > it.reach * it.reach) return;
      const q = this.project(it, f);
      if (!q || (it !== this.selected && q.d > it.reach) || q.x < 8 || q.x > f.width - 8 || q.y < 20 || q.y > f.height - 20) return;
      cand.push({ it, ...q, s: it === this.selected ? 1e9 : it.weight + (1 - q.d / it.reach) * 2.2 + (shown.has(it.key) ? 0.5 : 0) });
    };
    for (const it of this.always) consider(it);
    for (const it of this.movers()) if (it.key !== this.selected?.key) consider(it);
    const R = Math.min(30000, f.agl * 5 + c.dist * 2 + 5000), n = Math.ceil(R / GRID), gx = Math.floor(p.x / GRID), gz = Math.floor(p.z / GRID);
    const b = (c.bearing * Math.PI) / 180, fx = Math.sin(b), fz = -Math.cos(b);
    for (let j = gz - n; j <= gz + n; j++) for (let i = gx - n; i <= gx + n; i++) {
      const cell = this.grid.get(`${i}_${j}`); if (!cell) continue;
      if (((i + 0.5) * GRID - p.x) * fx + ((j + 0.5) * GRID - p.z) * fz < -GRID && c.pitch > 25) continue;
      for (const it of cell) if (it.key !== this.selected?.key) consider(it);
    }
    if (this.selected) consider(this.selected);
    cand.sort((a, z) => z.s - a.s);
    const boxes: number[][] = this.avoid.slice(), pick: typeof cand = [], max = Math.min(POOL, f.width < 721 ? Math.round(this.max * 0.45) : this.max);
    let tests = 0;
    for (const q of cand) {
      if (pick.length >= max || tests > 220) break;
      const w = this.width(q.it), h = q.it.style === 'town' ? 22 : 20, pad = q.it.style === 'minor' ? 14 : 7;
      const x0 = q.x - w / 2 - pad, x1 = q.x + w / 2 + pad, y0 = q.y - h - pad, y1 = q.y + pad;
      if (q.it !== this.selected && (x0 < 0 || x1 > f.width)) continue;
      if (q.it !== this.selected && boxes.some((r) => x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1])) continue;
      if (q.it !== this.selected && q.it.y === undefined) { tests++; if (this.hidden(q.it, f, q.d)) continue; }
      boxes.push([x0, y0, x1, y1]); pick.push(q);
    }
    const keep = new Map(pick.map((q) => [q.it.key, q.it]));
    for (const s of this.slots) {
      const it = s.item && keep.get(s.item.key);
      if (it) { if (it !== s.item || s.el.classList.contains('sel') !== (it === this.selected)) this.fill(s, it); keep.delete(it.key); if (!s.on) { s.on = true; s.el.classList.add('on'); } }
      else if (s.on) { s.on = false; s.el.classList.remove('on'); }
    }
    const free = this.slots.filter((s) => !s.on);
    for (const it of keep.values()) { const s = free.shift(); if (!s) break; this.fill(s, it); s.on = true; s.el.classList.add('on'); }
  }
  private fill(s: Slot, it: LabelItem): void {
    if (s.item?.icon !== it.icon || !s.ico.firstChild) s.ico.innerHTML = svgText(it.icon);
    s.item = it; s.txt.textContent = it.text; s.ico.style.background = it.color; s.w = this.width(it);
    s.el.className = `ea-label ${it.style}${it === this.selected ? ' sel' : ''}${s.on ? ' on' : ''}`;
  }

  update(f: Frame): void {
    this.root.style.visibility = this.visible ? '' : 'hidden';
    if (!this.visible) return;
    this.m.multiplyMatrices(f.cam.projectionMatrix, f.cam.matrixWorldInverse);
    const now = performance.now();
    if (now > this.next) { this.next = now + 170; this.select(f); }
    for (const s of this.slots) {
      if (!s.on || !s.item) continue;
      const q = this.project(s.item, f);
      if (!q) { s.el.style.transform = 'translate(-999px,-999px)'; continue; }
      s.x = q.x; s.y = q.y;
      const w = s.w + (s.item === this.selected ? 13 : 0), h = s.item.style === 'town' ? 22 : s.item === this.selected ? 28 : 20;
      s.el.style.transform = `translate(${(q.x - w / 2).toFixed(1)}px,${(q.y - h).toFixed(1)}px)`;
    }
  }
  /** Label under a point in canvas pixels. */
  hit(x: number, y: number, slack = 4): LabelItem | null {
    if (!this.visible) return null;
    let best: LabelItem | null = null, bd = Infinity;
    for (const s of this.slots) {
      if (!s.on || !s.item) continue;
      const w = s.w / 2 + slack, dx = Math.abs(x - s.x), dy = y - s.y;
      if (dx <= w && dy <= slack && dy >= -24 - slack) { const d = dx + Math.abs(dy + 10); if (d < bd) { bd = d; best = s.item; } }
    }
    return best;
  }
  count(): number { return this.slots.reduce((n, s) => n + (s.on ? 1 : 0), 0); }
  dispose(): void { this.root.remove(); this.grid.clear(); }
}
/** Rank 0..1 (1 = most important) to how far away a place stays labelled. */
export const reachFor = (importance: number, town: boolean): number => (town ? 9000 + clamp(importance, 0, 1) ** 1.6 * 120000 : 900 + clamp(importance, 0, 1) ** 2.2 * 24000);
