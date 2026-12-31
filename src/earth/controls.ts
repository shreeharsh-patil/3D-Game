import * as THREE from 'three';
import { clamp, lerp, smooth } from './geo';
import type { HeightField } from './heightField';

export interface View { x: number; z: number; dist: number; pitch: number; bearing: number }
const D2R = Math.PI / 180;
const angle = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
const MIN = 45, MAX = 150000;
/** Steepest tilt that still shows the map from this high up. */
const tiltCap = (d: number) => lerp(89, 0, smooth(30000, 130000, d));

/**
 * Google Earth style navigation: grab the ground to move it, scroll towards the pointer,
 * right-drag (or two fingers) to turn and tilt. pitch 0 looks straight down.
 */
export class Controls {
  goal: View; cur: View;
  y = 0;
  turnMode = false; enabled = true; spin = 0;
  onUser: () => void = () => {};
  onClick: (x: number, y: number) => void = () => {};
  /** While following, panning is ignored and the vehicle sets the target. */
  locked = false;
  private ptr = new Map<number, { x: number; y: number }>();
  private mode: 'none' | 'pan' | 'turn' | 'pinch' = 'none';
  private grab = new THREE.Vector3();
  private grabbed = false;
  private moved = 0; private downAt = 0;
  private tilt: number | null = null;
  private vel = new THREE.Vector2(); private lastMove = 0;
  private keys = new Set<string>();
  private fly: { a: View; b: View; t: number; dur: number; lift: number; done?: () => void } | null = null;
  private ray = new THREE.Raycaster(); private nd = new THREE.Vector2();
  private pinch = { d: 0, a: 0, x: 0, y: 0 };
  private off: Array<() => void> = [];

  constructor(private el: HTMLElement, private cam: THREE.PerspectiveCamera, private hf: HeightField, start: View) {
    this.goal = { ...start }; this.cur = { ...start }; this.y = hf.at(start.x, start.z);
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, k: K | string, f: (e: never) => void, o?: AddEventListenerOptions) => { t.addEventListener(k, f as EventListener, o); this.off.push(() => t.removeEventListener(k, f as EventListener, o)); };
    on(el, 'pointerdown', this.down); on(window, 'pointermove', this.move); on(window, 'pointerup', this.up); on(window, 'pointercancel', this.up);
    on(el, 'wheel', this.wheel, { passive: false }); on(el, 'contextmenu', (e: Event) => e.preventDefault()); on(el, 'dblclick', this.dbl);
    on(window, 'keydown', this.kd); on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.code)); on(window, 'blur', () => this.keys.clear());
  }
  dispose(): void { this.off.forEach((f) => f()); }

  private castRay(px: number, py: number): THREE.Ray {
    const r = this.el.getBoundingClientRect(); this.nd.set(((px - r.left) / r.width) * 2 - 1, 1 - ((py - r.top) / r.height) * 2);
    this.ray.setFromCamera(this.nd, this.cam); return this.ray.ray;
  }
  pick(px: number, py: number): THREE.Vector3 | null {
    const r = this.castRay(px, py), h = this.hf.raycast(r.origin.x, r.origin.y, r.origin.z, r.direction.x, r.direction.y, r.direction.z);
    return h ? new THREE.Vector3(h.x, h.y, h.z) : null;
  }
  private user(): void { this.fly = null; this.spin = 0; this.onUser(); }

  private down = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.el.setPointerCapture?.(e.pointerId);
    this.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.moved = 0; this.downAt = performance.now(); this.vel.set(0, 0);
    if (this.ptr.size === 2) { this.mode = 'pinch'; this.readPinch(); this.user(); return; }
    if (this.ptr.size > 2) return;
    const turn = e.button === 2 || e.button === 1 || e.ctrlKey || e.shiftKey || this.turnMode || this.locked;
    this.mode = turn ? 'turn' : 'pan';
    if (!turn) { const p = this.pick(e.clientX, e.clientY); this.grabbed = !!p && p.distanceTo(this.cam.position) < this.cur.dist * 7 + 4000; if (p) this.grab.copy(p); }
  };
  private readPinch(): { d: number; a: number; x: number; y: number } {
    const [a, b] = [...this.ptr.values()];
    return (this.pinch = { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  private shift(dx: number, dy: number): void {
    const h = this.el.clientHeight || 1, k = (2 * Math.tan((this.cam.fov * D2R) / 2) * this.goal.dist) / h, b = this.goal.bearing * D2R, fy = k / Math.max(0.35, Math.cos(this.goal.pitch * D2R));
    const mx = -dx * k, mz = dy * fy;
    this.goal.x += mx * Math.cos(b) + mz * Math.sin(b); this.goal.z += mx * Math.sin(b) - mz * Math.cos(b);
  }
  private move = (e: PointerEvent): void => {
    const p = this.ptr.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; this.moved += Math.abs(dx) + Math.abs(dy);
    if (this.moved < 4) return;
    if (this.mode === 'pinch' && this.ptr.size === 2) {
      const o = this.pinch, n = this.readPinch();
      if (o.d > 10) this.zoomAt(o.d / Math.max(10, n.d), n.x, n.y);
      this.goal.bearing -= angle(o.a / D2R, n.a / D2R);
      const turnish = Math.abs(n.d - o.d) < 3;
      if (turnish) this.goal.pitch = clamp(this.goal.pitch - (n.y - o.y) * 0.28, 0, 88); else if (!this.locked) this.shift(n.x - o.x, n.y - o.y);
      return;
    }
    if (this.mode === 'turn') { this.user(); this.goal.bearing += dx * 0.28; this.goal.pitch = clamp(this.goal.pitch - dy * 0.22, 0, 88); return; }
    if (this.mode !== 'pan') return;
    this.user();
    const ox = this.goal.x, oz = this.goal.z;
    const r = this.castRay(e.clientX, e.clientY), t = (this.grab.y - r.origin.y) / r.direction.y;
    if (this.grabbed && r.direction.y < -0.02 && t > 0 && t < this.cur.dist * 9 + 5000) {
      const lim = this.cur.dist * 1.2 + 60;
      this.goal.x += clamp(this.grab.x - (r.origin.x + r.direction.x * t), -lim, lim); this.goal.z += clamp(this.grab.z - (r.origin.z + r.direction.z * t), -lim, lim);
      this.cur.x = this.goal.x; this.cur.z = this.goal.z; this.apply();
    } else this.shift(dx, dy);
    const now = performance.now(), dt = Math.max(8, now - this.lastMove); this.lastMove = now;
    this.vel.lerp(new THREE.Vector2((this.goal.x - ox) / dt, (this.goal.z - oz) / dt), 0.35);
  };
  private up = (e: PointerEvent): void => {
    if (!this.ptr.delete(e.pointerId)) return;
    if (this.moved < 5 && performance.now() - this.downAt < 450 && this.mode !== 'pinch' && e.type === 'pointerup' && e.button === 0) this.onClick(e.clientX, e.clientY);
    if (performance.now() - this.lastMove > 60 || this.mode !== 'pan') this.vel.set(0, 0);
    this.mode = 'none';
  };
  private wheel = (e: WheelEvent): void => {
    e.preventDefault(); if (!this.enabled) return;
    const d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY; this.fly = null;
    this.zoomAt(Math.exp(clamp(d, -160, 160) * 0.0021), e.clientX, e.clientY);
  };
  private dbl = (e: MouseEvent): void => { const p = this.pick(e.clientX, e.clientY); if (p && !this.locked) this.flyTo({ x: p.x, z: p.z, dist: this.goal.dist * 0.42 }, 0.9); };
  zoomAt(f: number, px?: number, py?: number): void {
    const g = this.goal, d = clamp(g.dist * f, MIN, MAX), k = d / g.dist;
    if (px !== undefined && !this.locked) { const p = this.pick(px, py!); if (p && p.distanceTo(this.cam.position) < g.dist * 6 + 3000) { g.x = p.x + (g.x - p.x) * k; g.z = p.z + (g.z - p.z) * k; } }
        // Far out the view flattens; remember the tilt and give it back on the way in
    if (this.tilt === null && (d > 30000 || g.dist > 30000)) this.tilt = g.dist > 60000 && g.pitch >= tiltCap(g.dist) - 3 ? 60 : g.pitch;
    g.dist = d;
    if (this.tilt !== null) { g.pitch = Math.min(this.tilt, tiltCap(d)); if (d <= 30000) this.tilt = null; }
  }
  private kd = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (!this.enabled || e.metaKey || e.ctrlKey || e.altKey || (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
    this.keys.add(e.code);
  };

  flyTo(v: Partial<View>, dur?: number, done?: () => void): void {
    this.tilt = null;
    const a = { ...this.cur }, b = { ...this.goal, ...v }; b.bearing = a.bearing + angle(a.bearing, b.bearing); b.dist = clamp(b.dist, MIN, MAX);
    const far = Math.hypot(b.x - a.x, b.z - a.z), mid = Math.max(a.dist, b.dist), lift = Math.max(0, Math.log(Math.max(far * 0.75, 1) / mid));
    this.vel.set(0, 0); this.spin = 0;
    this.fly = { a, b, t: 0, dur: dur ?? clamp(1.1 + lift * 0.9 + Math.abs(Math.log(b.dist / a.dist)) * 0.35, 1.1, 4.6), lift, done };
  }
  get flying(): boolean { return !!this.fly; }
  jump(v: Partial<View>): void { this.fly = null; Object.assign(this.goal, v); Object.assign(this.cur, this.goal); this.y = this.hf.at(this.cur.x, this.cur.z); this.apply(); }

  update(dt: number, targetY?: number): void {
    const g = this.goal, c = this.cur;
    if (this.fly) {
      const f = this.fly; f.t = Math.min(1, f.t + dt / f.dur); const t = f.t * f.t * f.t * (f.t * (6 * f.t - 15) + 10);
      const L = lerp(Math.log(f.a.dist), Math.log(f.b.dist), t) + f.lift * Math.sin(Math.PI * t) * 0.9;
      // Travel mostly while high up, so near start and finish the ground does not race by
      const w = f.lift > 0.2 ? smooth(0.12, 0.88, t) : t;
      g.x = lerp(f.a.x, f.b.x, w); g.z = lerp(f.a.z, f.b.z, w); g.dist = Math.exp(L); g.pitch = lerp(f.a.pitch, f.b.pitch, t) * (1 - 0.35 * Math.sin(Math.PI * t) * Math.min(1, f.lift)); g.bearing = lerp(f.a.bearing, f.b.bearing, t);
      Object.assign(c, g);
      if (f.t >= 1) { this.fly = null; f.done?.(); }
    } else {
      const k = this.keys;
      if (k.size) {
        const s = g.dist * dt * 0.9 * (k.has('ShiftLeft') ? 2.2 : 1), b = g.bearing * D2R, ax = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0), az = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
        if ((ax || az) && !this.locked) { this.user(); g.x += (ax * Math.cos(b) + az * Math.sin(b)) * s; g.z += (ax * Math.sin(b) - az * Math.cos(b)) * s; }
        const r = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0), p = (k.has('KeyR') ? 1 : 0) - (k.has('KeyF') ? 1 : 0), zz = (k.has('Minus') || k.has('NumpadSubtract') ? 1 : 0) - (k.has('Equal') || k.has('NumpadAdd') ? 1 : 0);
        if (r) g.bearing += r * 70 * dt; if (p) g.pitch = clamp(g.pitch + p * 45 * dt, 0, 88); if (zz) this.zoomAt(Math.exp(zz * dt * 1.5));
      }
      if (this.mode === 'none' && this.vel.lengthSq() > 1e-7 && !this.locked) { g.x += this.vel.x * dt * 1000; g.z += this.vel.y * dt * 1000; this.vel.multiplyScalar(Math.exp(-dt * 4.2)); }
      g.bearing += this.spin * dt;
      const e = 1 - Math.exp(-dt * 11);
      c.x += (g.x - c.x) * e; c.z += (g.z - c.z) * e; c.dist = Math.exp(lerp(Math.log(c.dist), Math.log(g.dist), e)); c.pitch += (g.pitch - c.pitch) * e; c.bearing += (g.bearing - c.bearing) * e;
    }
    const { x0, z0, w, h, cell } = this.hf.idx; g.x = clamp(g.x, x0, x0 + w * cell); g.z = clamp(g.z, z0, z0 + h * cell);
    const ty = targetY ?? this.hf.at(c.x, c.z); this.y += (ty - this.y) * (1 - Math.exp(-dt * (targetY === undefined ? (this.mode === 'pan' ? 1.5 : 6) : 14)));
    this.apply();
  }
  apply(): void {
    const c = this.cur, b = c.bearing * D2R, p = c.pitch * D2R, s = Math.sin(p) * c.dist, pos = this.cam.position;
    pos.set(c.x - Math.sin(b) * s, this.y + Math.cos(p) * c.dist, c.z + Math.cos(b) * s);
    const floor = this.hf.at(pos.x, pos.z) + 3 + Math.min(12, c.dist * 0.02); if (pos.y < floor) pos.y = floor;
    this.cam.rotation.set(p - Math.PI / 2, -b, 0, 'YXZ');
    this.cam.updateMatrixWorld();
  }
}
