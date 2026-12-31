import * as THREE from 'three';
import { City } from './city';
import { Controls, type View } from './controls';
import { clamp, toLocal } from './geo';
import { HeightField } from './heightField';
import type { HeightIndex } from './heightCodec';
import { Jobs } from './jobs';
import { Sky, U, sunDirection } from './sky';
import { loadGround } from './materials';
import { TONE } from './tone';
import { Terrain, type WaterIndex } from './terrain';

export interface EarthIndex { height: HeightIndex; water: WaterIndex; tiles: string[]; stats: { buildings: number; trees: number } }
export type TimeMode = 'live' | 'morning' | 'noon' | 'golden' | 'night';
export interface Frame { dt: number; time: number; agl: number; cam: THREE.PerspectiveCamera; width: number; height: number }
export interface Layer { update(f: Frame): void; dispose(): void }

const LEVELS = [
  { pr: 0.65, d: 0.5, sh: 1024 }, { pr: 0.8, d: 0.62, sh: 1024 }, { pr: 0.9, d: 0.78, sh: 2048 }, { pr: 1, d: 0.9, sh: 2048 },
  { pr: 1, d: 1, sh: 2048 }, { pr: 1.3, d: 1, sh: 2048 }, { pr: 1.6, d: 1.1, sh: 4096 }, { pr: 2, d: 1.2, sh: 4096 },
];
/** Hand-built landmarks replace the generated building underneath: x, z, radius. */
export type KeepOut = [number, number, number];

export class Earth {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(38, 1, 1, 160000);
  readonly sky = new Sky();
  readonly jobs = new Jobs();
  hf!: HeightField; terrain!: Terrain; city!: City; controls!: Controls; index!: EarthIndex;
  readonly layers: Layer[] = [];
  /** Called right after the target moved, before the camera is placed. */
  follow: ((dt: number) => number | undefined) | null = null;
  timeMode: TimeMode = 'live'; cloud = 0.15; rain = 0;
  quality: 'auto' | number = 'auto';
  fps = 60; level = 4;
  onLost: () => void = () => {};
  private raf = 0; private last = 0; private acc = 0; private frames = 0; private good = 0; private ceiling = LEVELS.length - 1;
  private ro: ResizeObserver; private w = 1; private h = 1;
  private shadow = { x: 1e9, z: 1e9, r: 0, v: -1, at: 0, sun: new THREE.Vector3() };
  private skyAt = -1e9; private disposed = false;

  constructor(readonly el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.toneMapping = TONE; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
    r.domElement.className = 'earth-canvas'; el.appendChild(r.domElement);
    r.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.onLost(); });
    const s = this.sky.sun; s.castShadow = true; s.shadow.mapSize.set(2048, 2048); s.shadow.bias = -0.0006; s.shadow.normalBias = 0.6; s.shadow.camera.near = 10; s.shadow.camera.far = 9000;
    this.scene.add(this.sky.dome, s, s.target, this.sky.hemi);
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    document.addEventListener('visibilitychange', this.vis);
  }

  async load(start: View & { lon?: number; lat?: number }, keepOut: KeepOut[], progress: (p: number) => void): Promise<void> {
    const res = await fetch('/earth/index.json');
    if (!res.ok) throw new Error(`Map data is missing (${res.status})`);
    this.index = (await res.json()) as EarthIndex; progress(0.3);
    this.hf = await HeightField.load(this.index.height); progress(0.6);
    if (this.disposed) return;
    const an = this.renderer.capabilities.getMaxAnisotropy(); void loadGround(an).catch(() => {});
    this.terrain = new Terrain(this.hf, this.jobs, this.index.water, Math.min(8, an));
    this.city = new City(this.hf, this.jobs, this.index.tiles, keepOut, an, this.renderer);
    this.controls = new Controls(this.renderer.domElement, this.cam, this.hf, start);
    this.scene.add(this.terrain.group, this.city.group);
    this.resize(); this.controls.apply(); this.refreshSky(true);
    this.last = performance.now(); this.raf = requestAnimationFrame(this.tick);
  }

  private vis = (): void => { this.last = performance.now(); this.acc = this.frames = 0; };
  private resize(): void {
    this.w = Math.max(1, this.el.clientWidth); this.h = Math.max(1, this.el.clientHeight);
    const l = LEVELS[this.level]; this.renderer.setPixelRatio(Math.min(l.pr, Math.max(1, window.devicePixelRatio || 1)));
    this.renderer.setSize(this.w, this.h); this.cam.aspect = this.w / this.h; this.cam.fov = this.w < this.h ? 52 : 38; this.cam.updateProjectionMatrix();
  }
  setLevel(i: number): void {
    this.level = clamp(i, 0, LEVELS.length - 1); const l = LEVELS[this.level]; this.resize();
    if (this.terrain) { this.terrain.detail = clamp(l.d, 0.7, 1.15); this.city.detail = l.d; }
    const s = this.sky.sun.shadow; if (s.mapSize.x !== l.sh) { s.mapSize.set(l.sh, l.sh); s.map?.dispose(); s.map = null; }
    this.shadow.v = -1;
  }
  setQuality(q: 'auto' | number): void { this.quality = q; this.ceiling = LEVELS.length - 1; if (q !== 'auto') this.setLevel(q); }
  /** Trade detail for smoothness. Never climbs back above a level that proved too heavy. */
  private govern(ms: number): void {
    this.acc += ms; this.frames++;
    if (this.acc < 900) return;
    const avg = this.acc / this.frames; this.fps = 1000 / avg; this.acc = this.frames = 0;
    if (this.quality !== 'auto') return;
    const busy = this.terrain.loading > 3 || this.city.loading > 1;           // streaming hitches say nothing about the GPU
    if (avg > 25) { this.good = 0; if (busy && avg < 90) return; if (this.level > 0) { if (!busy) this.ceiling = Math.max(1, this.level - 1); this.setLevel(this.level - (avg > 45 ? 2 : 1)); } }
    else if (avg < 17.6 && this.terrain.loading < 4 && this.city.loading < 2) { if (++this.good >= 4 && this.level < this.ceiling && LEVELS[this.level + 1].pr <= Math.max(1, devicePixelRatio)) { this.good = 0; this.setLevel(this.level + 1); } }
    else this.good = 0;
  }

  now(): Date {
    if (this.timeMode === 'live') return new Date();
    const h = { morning: 8.6, noon: 12.2, golden: 17.35, night: 21.5 }[this.timeMode], ist = new Date(Date.now() + 19800000);
    return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) + h * 3600000 - 19800000);
  }
  refreshSky(force = false): void {
    if (!force && performance.now() - this.skyAt < 15000) return;
    this.skyAt = performance.now(); this.sky.set(sunDirection(this.now()), this.cloud, this.rain); this.renderer.toneMappingExposure = this.sky.exposure;
  }

  private shadows(agl: number): void {
    const s = this.sky.sun, c = this.controls.cur, st = this.shadow, d = c.dist;
    const strength = 1 - clamp((agl - 2600) / 1400, 0, 1); s.shadow.intensity = strength * (1 - U.uNight.value * 0.55) * (1 - this.rain * 0.5) * (1 - this.cloud * 0.35);
    if (strength <= 0) return;
    const r = clamp(d * 0.95, 160, 2400), rr = Math.pow(1.35, Math.ceil(Math.log(r) / Math.log(1.35)));
    const f = c.pitch > 60 ? Math.min(d * 0.35, rr * 0.5) : 0, b = (c.bearing * Math.PI) / 180, fx = c.x - Math.sin(b) * f * 0.6, fz = c.z + Math.cos(b) * f * 0.6;
    const t = performance.now(), moved = Math.hypot(fx - st.x, fz - st.z) > rr * 0.16 || rr !== st.r || st.sun.distanceToSquared(U.uSun.value) > 1e-5;
    if (!(moved && t - st.at > 90) && !(st.v !== this.city.version && t - st.at > 500)) return;
    const y = this.hf.at(fx, fz); st.x = fx; st.z = fz; st.r = rr; st.v = this.city.version; st.at = t; st.sun.copy(U.uSun.value);
    s.target.position.set(fx, y, fz); // The bias is a share of the depth range, so keep the range tight: 0.35 m at any zoom, or low things lose their shadow
    const e = Math.max(0.2, U.uSun.value.y), D = Math.min(4500, (rr * Math.sqrt(1 - e * e)) / e + 260 + rr * 0.6), kc = s.shadow.camera;
    kc.near = 1; kc.far = D * 2; s.shadow.bias = -(0.25 + (rr / s.shadow.mapSize.x) * 0.8) / (D * 2);
    s.position.copy(U.uSun.value).multiplyScalar(D).add(s.target.position); s.target.updateMatrixWorld(); s.updateMatrixWorld();
    const k = s.shadow.camera; k.left = k.bottom = -rr; k.right = k.top = rr; k.updateProjectionMatrix(); s.shadow.normalBias = (rr / s.shadow.mapSize.x) * 2.2;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private tick = (t: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    if (document.hidden) return;
    const ms = t - this.last; this.last = t; const dt = clamp(ms / 1000, 0.001, 0.1);
    if (ms < 400) this.govern(ms);
    U.uTime.value = (U.uTime.value + dt) % 36000;
    this.controls.update(dt, this.follow?.(dt)); this.refreshSky();
    const p = this.cam.position, ground = this.hf.at(p.x, p.z), agl = Math.max(1, p.y - ground);
    const near = clamp(Math.min(agl, this.controls.cur.dist) * 0.12, 0.6, 400);
    // Both limits follow the height: near stops growing at 400 m, far must not, or a high camera sees nothing
    const far = Math.max(90000, agl * 4 + 60000);
    if (Math.abs(near / this.cam.near - 1) > 0.08 || Math.abs(far / this.cam.far - 1) > 0.08) { this.cam.near = near; this.cam.far = far; this.cam.updateProjectionMatrix(); }
    this.terrain.update(this.cam, this.h * Math.min(1.25, this.renderer.getPixelRatio())); this.city.update(this.cam, ground);
    const f: Frame = { dt, time: U.uTime.value, agl, cam: this.cam, width: this.w, height: this.h };
    for (const l of this.layers) l.update(f);
    this.shadows(agl); this.renderer.render(this.scene, this.cam);
  };
  get busy(): number { return this.terrain ? this.terrain.loading + this.city.loading : 1; }
  viewAt(lon: number, lat: number, dist: number, pitch = 60, bearing = 0): View { return { ...toLocal(lon, lat), dist, pitch, bearing }; }

  dispose(): void {
    this.disposed = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); document.removeEventListener('visibilitychange', this.vis);
    for (const l of this.layers) l.dispose();
    this.controls?.dispose(); this.city?.dispose(); this.terrain?.dispose(); this.jobs.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}
