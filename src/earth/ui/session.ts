import type { View } from '../controls';
import { Earth, type Layer } from '../engine';
import { clamp, toLocal, toLonLat } from '../geo';
import { Labels, type LabelItem } from '../labels';
import { KEEP_OUT, Landmarks } from '../landmarks';
import { Places, type Place } from '../places';
import { U } from '../sky';
import { Structures } from '../structures';
import { GROUPS, isTown, toLabel, viewDist } from './look';
import { guardLayer, guardVehicles } from './guard';
import { loadVehicles, type VehicleInfo, type VehicleLayer } from './vehicleApi';

export type Selection = { type: 'place'; place: Place } | { type: 'vehicle'; id: string } | null;
export interface LayerPrefs { trees: boolean; buildings: boolean; roads: boolean; labels: boolean; vehicles: boolean; traffic: boolean }
export const DEFAULT_LAYERS: LayerPrefs = { trees: true, buildings: true, roads: true, labels: true, vehicles: true, traffic: true };
export type FailKind = 'webgl' | 'data' | 'lost';
export interface Status { bearing: number; pitch: number; dark: boolean; busy: boolean; following: string | null }

const HOME = { lat: 15.4995, lon: 73.8318, dist: 1750, pitch: 66, bearing: 18 };
export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const small = (): boolean => innerWidth <= 720;
const VKIND: Record<VehicleInfo['kind'], [string, string]> = { plane: ['plane', '#1c4fa8'], train: ['train', '#7a4b12'], bus: ['bus', '#18794a'], ferry: ['ferry', '#0c7285'], ship: ['ship', '#4b5d78'] };
export const vehicleLook = (k: VehicleInfo['kind']): [string, string] => VKIND[k] ?? ['place', '#4b5d78'];

export function hasWebGL2(): boolean {
  try { const c = document.createElement('canvas'), g = c.getContext('webgl2'); g?.getExtension('WEBGL_lose_context')?.loseContext(); return !!g; } catch { return false; }
}

interface Hash { view: { lat: number; lon: number; dist: number; pitch: number; bearing: number } | null; place: string | null }
export function readHash(h = location.hash): Hash {
  const v = h.match(/@(-?[\d.]+),(-?[\d.]+),([\d.]+),([\d.]+),(-?[\d.]+)/), p = h.match(/place=([^&/]+)/);
  let place: string | null = null;
  try { place = p ? decodeURIComponent(p[1]) : null; } catch { /* malformed link: open the view only */ }
  const n = v ? v.slice(1).map(Number) : [];
  const ok = v && n.every(Number.isFinite) && n[0] > 14.6 && n[0] < 16.1 && n[1] > 73.4 && n[1] < 74.7;
  return { view: ok ? { lat: n[0], lon: n[1], dist: clamp(n[2], 45, 150000), pitch: clamp(n[3], 0, 88), bearing: n[4] % 360 } : null, place };
}

/** Everything that lives as long as the map does. React only listens. */
export class Session {
  earth: Earth; labels: Labels | null = null; places: Places | null = null; vehicles: VehicleLayer | null = null;
  selection: Selection = null; group: string | null = null;
  onSelect: (s: Selection) => void = () => {};
  onUser: () => void = () => {};
  onStatus: (s: Status) => void = () => {};
  onFail: (k: FailKind) => void = () => {};
  dead = false;
  private moversOn = true;
  private timer = 0; private lastHash = ''; private restHash = ''; private hoverAt = 0;
  private listen = new AbortController();

  constructor(private host: HTMLElement) { this.earth = new Earth(host); this.earth.onLost = () => { if (!this.dead) this.onFail('lost'); }; }

  async start(at: View | null, progress: (p: number) => void): Promise<void> {
    const e = this.earth, hash = readHash(), v = hash.view ?? HOME, intro = !at && !hash.view && !hash.place && !calm();
    const target = at ?? e.viewAt(v.lon, v.lat, v.dist, v.pitch, v.bearing);
    await e.load(intro ? { ...target, dist: 9000, pitch: 42, bearing: target.bearing - 30 } : target, KEEP_OUT, (p) => progress(p * 0.75));
    if (this.dead) return;
    (window as unknown as { __earth: Earth }).__earth = e;
    const optional = <T extends Layer>(name: string, make: () => T): T | null => { try { const l = guardLayer(name, make()); e.layers.push(l); return l; } catch (err) { console.warn(`${name} is not available`, err); return null; } };
    const bridges = optional('Bridges', () => new Structures(e));
    const sights = optional('Landmarks', () => new Landmarks(e));
    const fleet = await loadVehicles(e, bridges, sights);
    if (this.dead) { fleet?.dispose(); return; }
    if (fleet) { guardVehicles(e, fleet, () => { this.vehicles = null; if (this.selection?.type === 'vehicle') this.select(null); this.followId = null; }); this.vehicles = fleet; e.layers.push(fleet); }
    this.labels = optional('Labels', () => new Labels(e, this.host));
    if (this.labels) this.labels.movers = () => this.moverLabels();
    e.controls.onClick = (x, y) => this.click(x, y);
    e.controls.onUser = () => this.onUser();
    e.renderer.domElement.tabIndex = 0;
    e.renderer.domElement.setAttribute('role', 'application'); e.renderer.domElement.setAttribute('aria-label', '3D map of Goa. Arrow keys move, Q and E turn, R and F tilt, plus and minus zoom.');
    e.renderer.domElement.addEventListener('pointermove', this.hover, { signal: this.listen.signal });
    window.addEventListener('hashchange', this.fromHash, { signal: this.listen.signal });
    this.timer = window.setInterval(this.beat, 250);
    try {
      const p = await Places.load(); if (this.dead) return;
      this.places = p; this.relabel();
      const hit = hash.place ? p.byKey(hash.place) : undefined;
      if (hit) this.select({ type: 'place', place: hit });
      if (hit && !hash.view) this.frame(hit, 0);
    } catch (err) { console.warn('Places are not available', err); }
    // Reveal once the ground in view is sharp enough; slow lines get the map after a few seconds anyway
    const t0 = performance.now(); let most = 1;
    await new Promise<void>((ok) => {
      const look = () => {
        const b = e.busy; most = Math.max(most, b); const t = performance.now() - t0;
        progress(0.75 + 0.25 * Math.max(1 - b / most, t / 9000));
        if (this.dead || (t > 900 && e.terrain.drawn > 0 && b < 5) || t > 9000) ok(); else window.setTimeout(look, 120);
      };
      look();
    });
    if (intro && !this.dead) e.controls.flyTo(target, 4.2);
  }

  dispose(): void {
    this.dead = true; window.clearInterval(this.timer); this.listen.abort(); this.earth.onLost = () => {}; this.earth.dispose();
    if ((window as unknown as { __earth?: Earth }).__earth === this.earth) delete (window as unknown as { __earth?: Earth }).__earth;
  }
  /** One honest line about the aircraft feed, or nothing when vehicles are not loaded. */
  get aircraftNote(): string {
    const s = this.vehicles?.status; if (!s) return '';
    if (!s.aircraftOk) return 'No live aircraft signal right now.';
    const h = this.earth.hf.idx, n = this.vehicles!.list().filter((v) => v.kind === 'plane' && v.x > h.x0 && v.x < h.x0 + h.w * h.cell && v.z > h.z0 && v.z < h.z0 + h.h * h.cell).length;
    return n ? `${n} live aircraft over Goa now.` : 'Aircraft are live, but none are over Goa right now.';
  }
  get view(): View | null { return this.earth.controls ? { ...this.earth.controls.goal } : null; }

  private beat = (): void => {
    if (document.hidden || this.dead) return;
    const c = this.earth.controls.cur;
    if (this.followId && !this.earth.follow) this.followId = null; // the vehicle left the map
    this.onStatus({ bearing: Math.round(c.bearing), pitch: Math.round(c.pitch), dark: U.uNight.value > 0.5, busy: this.earth.busy > 6, following: this.following });
    // Browsers limit how often the address may change, so wait until the view rests
    const h = this.viewHash, still = h === this.restHash; this.restHash = h;
    if (still && !this.earth.controls.flying && !this.following && !this.earth.controls.spin) this.writeHash(h);
    if (this.labels) { const o = this.host.getBoundingClientRect(); this.labels.avoid = [...(this.host.parentElement?.querySelectorAll('.ea-panel, .ea-chip, .ea-compass, .ea-attr') ?? [])].map((el) => { const r = el.getBoundingClientRect(); return [r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]; }); }
  };
  get viewHash(): string {
    const c = this.earth.controls.goal, l = toLonLat(c.x, c.z), p = this.selection?.type === 'place' ? `&place=${encodeURIComponent(this.selection.place.key)}` : '';
    return `#@${l.lat.toFixed(5)},${l.lon.toFixed(5)},${Math.round(c.dist)},${Math.round(c.pitch)},${Math.round(((c.bearing % 360) + 360) % 360)}${p}`;
  }
  private writeHash(h: string): void { if (h !== this.lastHash) { this.lastHash = h; try { history.replaceState(null, '', h); } catch { /* sandboxed frame */ } } }
  private fromHash = (): void => {
    if (location.hash === this.lastHash) return;
    const h = readHash(), p = h.place ? this.places?.byKey(h.place) : undefined;
    if (p) this.select({ type: 'place', place: p });
    if (h.view) this.fly(this.earth.viewAt(h.view.lon, h.view.lat, h.view.dist, h.view.pitch, h.view.bearing)); else if (p) this.frame(p);
  };

  // ---- labels
  setGroup(id: string | null): void { this.group = id; this.relabel(); }
  private relabel(): void {
    if (!this.places || !this.labels) return;
    const g = GROUPS.find((q) => q.id === this.group);
    this.labels.setItems(this.places.all.filter((p) => !g || g.cats.includes(p.cat) || p.cat === 'city' || p.cat === 'town').map((p) => toLabel(p, !!g && g.cats.includes(p.cat))));
  }
  private moverLabels(): LabelItem[] {
    if (!this.vehicles || this.group || !this.moversOn) return [];
    return this.vehicles.list().map((v) => { const [icon, color] = vehicleLook(v.kind); return { key: `v:${v.id}`, text: v.code || v.title, x: v.x, z: v.z, y: v.y + (v.kind === 'plane' ? 18 : 12), icon, color, style: 'move' as const, reach: v.kind === 'plane' ? 60000 : v.kind === 'train' ? 16000 : 5500, weight: v.kind === 'plane' ? 6.5 : v.kind === 'train' ? 5.6 : 3.2 }; });
  }
  private hover = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || e.buttons || performance.now() - this.hoverAt < 60) return;
    this.hoverAt = performance.now(); const r = this.host.getBoundingClientRect();
    this.earth.renderer.domElement.dataset.hit = this.labels?.hit(e.clientX - r.left, e.clientY - r.top) ? '1' : '0';
  };
  private click(px: number, py: number): void {
    const r = this.host.getBoundingClientRect(), hit = this.labels?.hit(px - r.left, py - r.top, small() ? 9 : 4);
    if (hit) {
      if (hit.key.startsWith('v:')) { this.select({ type: 'vehicle', id: hit.key.slice(2) }); return; }
      const p = this.places?.byKey(hit.key); if (p) { this.select({ type: 'place', place: p }); return; }
    }
    const v = this.vehicles?.pick(px, py); if (v) { this.select({ type: 'vehicle', id: typeof v === 'string' ? v : (v as VehicleInfo).id }); return; }
    const g = this.earth.controls.cur.dist < 2500 ? this.earth.controls.pick(px, py) : null, p = g && this.places?.nearest(g.x, g.z, clamp(this.earth.controls.cur.dist * 0.03, 14, 45));
    this.select(p && !isTown(p.cat) ? { type: 'place', place: p } : null);
  }

  // ---- selection and camera
  select(s: Selection): void {
    if (this.following && !(s?.type === 'vehicle' && s.id === this.following)) this.ride(null);
    this.selection = s; if (this.labels) { this.labels.selected = s?.type === 'place' ? toLabel(s.place, true) : null; this.labels.refresh(); }
    this.onSelect(s);
  }
  /** On phones the card covers the lower part of the map, so aim a little nearer to the viewer. */
  fly(v: View, dur?: number, done?: () => void, sheet = false): void {
    const c = this.earth.controls, t = { ...v };
    if (sheet && small()) { const b = (t.bearing * Math.PI) / 180, k = t.dist * 0.17 / Math.max(0.4, Math.cos((t.pitch * Math.PI) / 180) + 0.25); t.x -= Math.sin(b) * k; t.z += Math.cos(b) * k; }
    if (this.following) this.ride(null);
    if (calm() || dur === 0) { c.jump(t); done?.(); } else c.flyTo(t, dur, done);
  }
  frame(p: Place, dur?: number, dist = 0): void {
    const c = this.earth.controls; this.fly({ x: p.x, z: p.z, dist: dist || (small() ? 1.25 : 1) * viewDist(p), pitch: 60, bearing: c.cur.bearing }, dur, undefined, true);
  }
  spin(on: boolean): void { this.earth.controls.spin = on && !calm() ? 7 : 0; }
  get following(): string | null { return this.followId; }
  private followId: string | null = null;
  ride(id: string | null): void { this.followId = id; this.vehicles?.follow(id); }
  inside(lat: number, lon: number): boolean { const p = toLocal(lon, lat), h = this.earth.hf.idx; return p.x > h.x0 && p.x < h.x0 + h.w * h.cell && p.z > h.z0 && p.z < h.z0 + h.h * h.cell; }

  setLayers(l: LayerPrefs): void {
    const c = this.earth.city; if (!c) return;
    c.showTrees = l.trees; c.showBuildings = l.buildings; c.showRoads = l.roads; if (this.labels) this.labels.visible = l.labels;
    this.moversOn = l.vehicles;
    if (this.vehicles) { const v = this.vehicles; try { if (typeof v.show === 'function') v.show(l.vehicles); else v.show = l.vehicles; if (typeof v.traffic === 'function') v.traffic(l.traffic); else v.traffic = l.traffic; } catch (e) { console.warn('Vehicle layers could not be switched', e); } }
  }
}
