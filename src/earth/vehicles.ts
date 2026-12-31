import * as THREE from 'three';
import { buildTransitModel } from '../game/goaTransitModels3D';
import type { TransitMode } from '../types/transit';
import type { Chunk } from './city';
import type { Earth, Frame, Layer } from './engine';
import { clamp, lerp, toLocal } from './geo';
import { Landmarks } from './landmarks';
import { simplify } from './lod';
import { addHaze } from './materials';
import { U } from './sky';
import { Structures } from './structures';

export type VehicleKind = 'plane' | 'train' | 'bus' | 'ferry' | 'ship';
export interface VehicleInfo {
  id: string; kind: VehicleKind; code: string; title: string; from?: string; to?: string; next?: string;
  speedKmh: number; altM?: number; headingDeg: number; x: number; y: number; z: number;
  /** true: position reported by the vehicle itself. false: simulated on its real route. */
  live: boolean; note: string;
}
const KINDS: VehicleKind[] = ['plane', 'train', 'bus', 'ferry', 'ship'];
const D2R = Math.PI / 180;
const LIVE_NOTE = 'Live position from ADS-B receivers (adsb.lol).';
const SIM_NOTE = 'Simulated on its real route. Not a live position.';
const MOORED_NOTE = 'Moored casino ship. Position from OpenStreetMap; the model is a general one.';
const LIVERY: Record<string, number> = { 'vande-bharat': 0x1d4fa0, 'konkan-express': 0xe07a1f, 'swr-passenger': 0x24459c, 'ktc-ev': 0x2fa58c, 'ktc-classic': 0xb3221f, 'goa-ferry': 0x2a8f9c, casino: 0xc79a3a, cargo: 0x9c3b2a };

/* ---------------------------------------------------------------- models --- */
interface Kit { parts: Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }>; len: number }
const ACCENT = 0xff00fe;
const bodyMaterial = (): THREE.MeshLambertMaterial => {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    // the instance colour paints only the livery, not glass and wheels
    s.vertexShader = `attribute vec2 aFx; varying float vGlow;\n${s.vertexShader.replace('#include <color_vertex>', 'vGlow = aFx.y; vColor = vec3(color.rgb);\n#ifdef USE_INSTANCING_COLOR\n vColor = mix(vColor, instanceColor.rgb, aFx.x);\n#endif')}`;
    s.fragmentShader = `varying float vGlow;\n${s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vColor * vGlow * (.12 + 1.6*uNight);')}`;
  };
  addHaze(m); m.customProgramCacheKey = () => 'vehicle'; return m;
};

/** addHaze puts text in front of the shader, whose first line is a #define. */
const newline = (s: { fragmentShader: string }): void => { s.fragmentShader = `\n${s.fragmentShader}`; };

/** Merge a model into one painted mesh plus one mesh per texture. */
class Shop {
  readonly body = bodyMaterial();
  private mapped = new Map<string, THREE.MeshLambertMaterial>();
  kit(root: THREE.Object3D, stretch = 1): Kit {
    root.updateMatrixWorld(true);
    const sets = new Map<THREE.Material, { pos: number[]; nor: number[]; uv: number[]; col: number[]; fx: number[]; idx: number[] }>(), v = new THREE.Vector3(), nm = new THREE.Matrix3(), box = new THREE.Box3();
    root.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh) return;
      const src = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
      if (!src.isMeshStandardMaterial || (src.transparent && src.opacity < 0.55)) return;
      let mat: THREE.Material = this.body;
      if (src.map) {
        let q = this.mapped.get(src.uuid);
        if (!q) { q = new THREE.MeshLambertMaterial({ map: src.map, color: src.color, emissive: src.emissive, emissiveMap: src.emissiveMap, side: src.side, alphaTest: src.transparent ? 0.4 : 0 }); q.onBeforeCompile = newline; addHaze(q); q.customProgramCacheKey = () => 'vehicle-map'; this.mapped.set(src.uuid, q); }
        mat = q;
      }
      let s = sets.get(mat); if (!s) sets.set(mat, (s = { pos: [], nor: [], uv: [], col: [], fx: [], idx: [] }));
      const g = m.geometry; if (!g.attributes.normal) g.computeVertexNormals();
      const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, base = s.pos.length / 3, flip = m.matrixWorld.determinant() < 0; nm.getNormalMatrix(m.matrixWorld);
      const acc = src.color.getHex() === ACCENT, glowAcc = src.emissive.getHex() === ACCENT, lum = glowAcc ? 0 : Math.min(1.5, src.emissiveIntensity * Math.max(src.emissive.r, src.emissive.g, src.emissive.b)), c = lum > 0.4 && !acc ? src.emissive : src.color;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); v.z *= stretch; box.expandByPoint(v); s.pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, i).applyMatrix3(nm); v.z /= stretch; v.normalize(); s.nor.push(v.x, v.y, v.z);
        s.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0); s.col.push(c.r, c.g, c.b); s.fx.push(acc ? 1 : 0, lum > 0.4 ? lum : 0);
      }
      const N = g.index ? g.index.count : p.count, ix = (i: number) => base + (g.index ? g.index.getX(i) : i);
      for (let i = 0; i + 2 < N; i += 3) { if (flip) s.idx.push(ix(i), ix(i + 2), ix(i + 1)); else s.idx.push(ix(i), ix(i + 1), ix(i + 2)); }
    });
    const parts: Kit['parts'] = [];
    for (const [mat, s] of sets) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(s.nor, 3));
      if (mat === this.body) { g.setAttribute('color', new THREE.Float32BufferAttribute(s.col, 3)); g.setAttribute('aFx', new THREE.Float32BufferAttribute(s.fx, 2)); } else g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2));
      g.setIndex(s.idx); parts.push({ geo: g, mat });
    }
    return { parts, len: box.max.z - box.min.z };
  }
  /** Painted boxes: centre, size, colour (null takes the instance colour), glow. */
  boxes(list: Array<[number, number, number, number, number, number, number | null, number?]>): Kit {
    const root = new THREE.Group(), geo = new THREE.BoxGeometry(1, 1, 1);
    for (const [x, y, z, w, h, l, c, glow] of list) { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: c ?? ACCENT, emissive: glow ? (c ?? 0) : 0, emissiveIntensity: glow ?? 0 })); m.position.set(x, y, z); m.scale.set(w, h, l); root.add(m); }
    const k = this.kit(root); geo.dispose(); return k;
  }
  night(n: number): void { for (const m of this.mapped.values()) m.emissiveIntensity = 0.06 + n * 0.85; }
  dispose(): void { this.body.dispose(); for (const m of this.mapped.values()) { m.map?.dispose(); m.dispose(); } }
}

/** One kind of body drawn many times, detailed close by and simplified further off. Refilled every frame with what is near enough. */
class Fleet {
  static readonly eye = new THREE.Vector3();
  readonly meshes: THREE.InstancedMesh[]; private far: THREE.InstancedMesh[] = []; private n = 0; private f = 0; private near2: number;
  constructor(readonly kit: Kit, private cap: number, parent: THREE.Group, tint: boolean) {
    const make = (simple: boolean) => kit.parts.map(({ geo, mat }) => {
      const m = new THREE.InstancedMesh(simple ? simplify(geo, clamp(kit.len / 16, 0.22, 2)) : geo, mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (tint && mat === kit.parts[0].mat) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      m.frustumCulled = false; m.receiveShadow = true; m.count = 0; m.visible = false; parent.add(m); return m;
    });
    this.meshes = make(false); const d = clamp(kit.len * 24, 90, 900); this.near2 = d * d;
    const tris = kit.parts.reduce((t, q) => t + q.geo.index!.count / 3, 0); if (tris > 150) this.far = make(true); else this.near2 = Infinity;
  }
  begin(): void { this.n = this.f = 0; }
  add(m: THREE.Matrix4, c?: THREE.Color): void {
    const e = m.elements, v = Fleet.eye, dx = e[12] - v.x, dy = e[13] - v.y, dz = e[14] - v.z, off = dx * dx + dy * dy + dz * dz > this.near2, i = off ? this.f : this.n; if (i >= this.cap) return;
    for (const q of off ? this.far : this.meshes) { q.setMatrixAt(i, m); if (c && q.instanceColor) q.setColorAt(i, c); } if (off) this.f++; else this.n++;
  }
  end(): void { this.flush(this.meshes, this.n); this.flush(this.far, this.f); }
  private flush(list: THREE.InstancedMesh[], n: number): void {
    for (const q of list) {
      q.count = n; q.visible = n > 0; if (!n) continue;
      q.instanceMatrix.clearUpdateRanges(); q.instanceMatrix.addUpdateRange(0, n * 16); q.instanceMatrix.needsUpdate = true; if (q.instanceColor) q.instanceColor.needsUpdate = true;
    }
  }
  dispose(): void { for (const q of [...this.meshes, ...this.far]) { q.geometry.dispose(); q.dispose(); } }
}

/* ---------------------------------------------------------------- planes --- */
const AIRLINES: Record<string, [string, number]> = {
  IGO: ['IndiGo', 0x1c2f8f], AIC: ['Air India', 0xb3122b], AXB: ['Air India Express', 0xe2561b], SEJ: ['SpiceJet', 0xd2201f], AKJ: ['Akasa Air', 0xf0702a], LLR: ['Alliance Air', 0xc8322d], SDG: ['Star Air', 0xc4202e],
  QTR: ['Qatar Airways', 0x5b0f2f], UAE: ['Emirates', 0xc41f2f], ETD: ['Etihad Airways', 0xb8955a], OMA: ['Oman Air', 0x1f7a78], ABY: ['Air Arabia', 0xc3202c], GFA: ['Gulf Air', 0xa88a52], FDB: ['flydubai', 0x1b5fa8], SVA: ['Saudia', 0x1f6b3c], KAC: ['Kuwait Airways', 0x1d5aa0],
  SIA: ['Singapore Airlines', 0x1b2c5c], THA: ['Thai Airways', 0x5a2a82], ALK: ['SriLankan', 0x1a4f8f], BAW: ['British Airways', 0x1d3b77], DLH: ['Lufthansa', 0x10264d], AFL: ['Aeroflot', 0x1f4f9c],
};
const TYPES: Record<string, [string, number]> = {
  A319: ['Airbus A319', 33.8], A320: ['Airbus A320', 37.6], A20N: ['Airbus A320neo', 37.6], A321: ['Airbus A321', 44.5], A21N: ['Airbus A321neo', 44.5], A332: ['Airbus A330-200', 58.8], A333: ['Airbus A330-300', 63.7], A339: ['Airbus A330-900', 63.7], A359: ['Airbus A350-900', 66.8], A35K: ['Airbus A350-1000', 73.8], A388: ['Airbus A380', 72.7],
  B737: ['Boeing 737-700', 33.6], B738: ['Boeing 737-800', 39.5], B38M: ['Boeing 737 MAX 8', 39.5], B39M: ['Boeing 737 MAX 9', 42.2], B752: ['Boeing 757', 47.3], B763: ['Boeing 767', 54.9], B772: ['Boeing 777-200', 63.7], B77L: ['Boeing 777-200LR', 63.7], B77W: ['Boeing 777-300ER', 73.9], B788: ['Boeing 787-8', 56.7], B789: ['Boeing 787-9', 62.8], B78X: ['Boeing 787-10', 68.3], B748: ['Boeing 747-8', 76.3], B744: ['Boeing 747-400', 70.7],
  AT72: ['ATR 72', 27.2], AT75: ['ATR 72', 27.2], AT76: ['ATR 72', 27.2], DH8D: ['Dash 8', 32.8], E75L: ['Embraer 175', 31.7], E145: ['Embraer 145', 29.9], D228: ['Dornier 228', 16.6], C172: ['Cessna 172', 8.3],
};
interface AcRow { id: string; lat: number; lon: number; ground: boolean; flight: string | null; reg: string | null; type: string | null; altFt: number | null; gs: number | null; track: number | null; vs: number | null; seen: number }
/** A report (x, y, z at time `at`), its velocity, and the step from the previous estimate (e*) that is eased away after `fix`. */
interface Plane { row: AcRow; at: number; fix: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; head: number; ex: number; ey: number; ez: number; eh: number; info: VehicleInfo; color: THREE.Color; len: number }
const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/* --------------------------------------------------------------- traffic --- */
interface Car { chunk: Chunk; line: number; seg: number; t: number; dir: 1 | -1; v: number; kind: number; color: THREE.Color; side: number; x: number; y: number; z: number; dx: number; dz: number; up: number }
const PAINT = [0xf2f2ee, 0xf2f2ee, 0xe8e8e4, 0xb9bdc0, 0x8b9094, 0x2c3034, 0x9d2a26, 0x27406e, 0x6e4a32, 0x4b5a48].map((c) => new THREE.Color(c));
/** By road class: metres per second, and relative share of the traffic. */
const SPEED = [19, 14, 12, 10.5, 7, 4.5], SHARE = [2.6, 2.2, 1.7, 1.2, 0.35, 0.12];

/** src/earth/services.json: real railway, road and ferry lines from OpenStreetMap, routed between real stations. Paths are half-metre steps. */
interface Service {
  id: string; kind: 'train' | 'bus' | 'ferry' | 'ship'; code: string; back?: string; title: string; model: string; cars?: number; frm?: string; to?: string; kmh: number; n: number; hours?: string;
  stops: Array<[string, number]>; path: number[]; use?: string; stops2?: Array<[string, number]>; path2?: number[]; at?: [number, number]; len?: number;
}
interface Route { x: Float64Array; z: Float64Array; s: Float64Array; len: number }
/** One way along a route as a timetable: at time t[i] the vehicle is at s[i], waiting (same s) or moving to the next stop. */
interface Leg { route: Route; from: string; to: string; code: string; stops: Array<[string, number]>; t: number[]; s: number[]; dur: number }
interface Sim { svc: Service; legs: Leg[]; cycle: number; shift: number; info: VehicleInfo; y: number; leg: Leg; at: number; on: boolean; fixed: boolean }
const DWELL = { train: 100, bus: 28, ferry: 0, ship: 0 }, REST = { train: 420, bus: 240, ferry: 260, ship: 600 };
const ACCEL = { train: 0.35, bus: 0.8, ferry: 0.12, ship: 0.05 };
/** Seconds since midnight in Goa; everybody sees the same timetable. */
const goaTime = () => ((Date.now() / 1000 + 19800) % 86400);
const openNow = (hours?: string): boolean => { const m = hours && /(\d+):(\d+)-(\d+):(\d+)/.exec(hours); if (!m) return true; const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4], t = goaTime() / 60; return b > a ? t >= a && t <= b : t >= a || t <= b; };

/** Live aircraft; simulated trains, buses, ferries and ships; everyday road traffic. */
export class Vehicles implements Layer {
  readonly group = new THREE.Group();
  readonly status = { aircraftOk: false, aircraftAgeSec: 0, aircraftCount: 0 };
  traffic = true;
  structures: Structures | null; landmarks: Landmarks | null;
  private visible: Record<VehicleKind, boolean> = { plane: true, train: true, bus: true, ferry: true, ship: true };
  private shop = new Shop(); private fleets = new Map<string, Fleet>();
  private planes = new Map<string, Plane>(); private sims: Sim[] = []; private byId = new Map<string, VehicleInfo>();
  private cars: Car[] = []; private spawnAt = 0; private nodes = new WeakMap<object, Map<string, number[]>>();
  private blob: THREE.InstancedMesh; private blobs = 0;
  private timer = 0; private gone = false; private abort: AbortController | null = null; private stamp = 0; private okAt = 0; private last = 0;
  private chase: { id: string; ox: number; oz: number; head: number } | null = null;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(0, 0, 0, 'YXZ'); private p = new THREE.Vector3(); private s = new THREE.Vector3();
  private tmp = { x: 0, z: 0, dx: 0, dz: 0 };

  constructor(private earth: Earth, structures?: Structures | null, landmarks?: Landmarks | null) {
    this.structures = structures ?? null; this.landmarks = landmarks ?? null;
    this.group.name = 'vehicles'; earth.scene.add(this.group);
    const bg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), bm = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
    bm.onBeforeCompile = (s) => {
      s.vertexShader = `varying vec2 vQ;\n${s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vQ = position.xz * 2.;')}`;
      s.fragmentShader = `varying vec2 vQ;\n${s.fragmentShader.replace('#include <opaque_fragment>', 'vec2 b = 1. - smoothstep(vec2(.55), vec2(1.), abs(vQ)); diffuseColor.a = .42 * b.x * b.y;\n#include <opaque_fragment>')}`;
    };
    this.blob = new THREE.InstancedMesh(bg, bm, 400); this.blob.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.blob.frustumCulled = false; this.blob.count = 0; this.blob.renderOrder = 2; this.group.add(this.blob);
    import('./services.json').then((m) => { if (!this.gone) this.adopt(m.default as unknown as Service[]); }).catch((e) => console.warn('Transit could not be loaded', e));
    void this.poll(); document.addEventListener('visibilitychange', this.wake);
  }
  static async load(earth: Earth): Promise<Vehicles> { return new Vehicles(earth); }

  get show(): Record<VehicleKind, boolean> { return this.visible; }
  set show(v: boolean | Partial<Record<VehicleKind, boolean>>) { for (const k of KINDS) this.visible[k] = typeof v === 'boolean' ? v : (v[k] ?? this.visible[k]); }

  /* ------------------------------------------------------------ aircraft --- */
  private wake = (): void => { if (!document.hidden && performance.now() - this.stamp > 10000) { clearTimeout(this.timer); void this.poll(); } };
  private async poll(): Promise<void> {
    if (this.gone) return;
    let wait = 10000; this.stamp = performance.now();
    if (!document.hidden) {
      const c = (this.abort = new AbortController()), kill = window.setTimeout(() => c.abort(), 12000);
      try {
        const res = await fetch('/api/aircraft', { signal: c.signal }); if (!res.ok) throw new Error(String(res.status));
        const d = (await res.json()) as { ageMs: number; ac: AcRow[] }; if (!Array.isArray(d.ac)) throw new Error('unexpected answer');
        if (!this.gone) this.receive(d.ac, performance.now() - d.ageMs);
      } catch { if (!this.okAt || performance.now() - this.okAt > 60000) this.status.aircraftOk = false; wait = 20000; } finally { clearTimeout(kill); }
    }
    if (!this.gone) { clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.poll(), wait); }
  }
  private receive(rows: AcRow[], at: number): void {
    this.okAt = at; this.status.aircraftOk = true; const now = performance.now();
    for (const r of rows) {
      const l = toLocal(r.lon, r.lat); if (r.seen > 60 || (!r.ground && (r.altFt === null || r.gs === null || r.track === null))) continue; // too little to place or move it
      const old = this.planes.get(r.id), gs = (r.gs ?? 0) * 0.514444, tr = r.track ?? old?.head ?? 0, code = r.flight || r.reg || r.id.toUpperCase(), air = AIRLINES[code.slice(0, 3)], type = r.type ? TYPES[r.type] : undefined;
      const title = [air ? `${air[0]} ${code.slice(3)}` : code, type?.[0] ?? r.type].filter(Boolean).join(' · ');
      const info: VehicleInfo = old?.info ?? { id: `ac-${r.id}`, kind: 'plane', code, title, speedKmh: 0, headingDeg: tr, x: l.x, y: 0, z: l.z, live: true, note: LIVE_NOTE };
      Object.assign(info, { code, title, speedKmh: Math.round(gs * 3.6) });
      const p: Plane = { row: r, at: at - r.seen * 1000, fix: now, x: l.x, y: (r.altFt ?? 0) * 0.3048, z: l.z, vx: Math.sin(tr * D2R) * gs, vy: r.ground ? 0 : (r.vs ?? 0) * 0.00508, vz: -Math.cos(tr * D2R) * gs, head: tr, ex: 0, ey: 0, ez: 0, eh: 0, info, color: old?.color ?? new THREE.Color(air?.[1] ?? 0x2a5ea8), len: type?.[1] ?? 38 };
      if (old) { const a = this.place(old, now), b = this.place(p, now); if (Math.hypot(a.x - b.x, a.z - b.z) < 6000) { p.ex = a.x - b.x; p.ey = a.y - b.y; p.ez = a.z - b.z; p.eh = turn(b.h, a.h); } }
      this.planes.set(r.id, p); this.byId.set(info.id, info);
    }
  }
  /** Dead reckoning from the last report. */
  private place(p: Plane, now: number): { x: number; y: number; z: number; h: number } {
    const t = clamp((now - p.at) / 1000, 0, 60), k = Math.exp(-(now - p.fix) / 2200);
    return { x: p.x + p.vx * t + p.ex * k, y: Math.max(0, p.y + p.vy * Math.min(t, 20) + p.ey * k), z: p.z + p.vz * t + p.ez * k, h: p.head + p.eh * k };
  }

  /* ----------------------------------------------------- trains and boats --- */
  private adopt(list: Service[]): void {
    const read = (p: number[]): Route => {
      const n = p.length / 2, o: Route = { x: new Float64Array(n), z: new Float64Array(n), s: new Float64Array(n), len: 0 }; let a = 0, b = 0;
      for (let i = 0; i < n; i++) { a += p[i * 2]; b += p[i * 2 + 1]; o.x[i] = a / 2; o.z[i] = b / 2; if (i) o.s[i] = o.s[i - 1] + Math.hypot(o.x[i] - o.x[i - 1], o.z[i] - o.z[i - 1]); }
      o.len = n ? o.s[n - 1] : 0; return o;
    };
    const flip = (r: Route): Route => ({ x: r.x.slice().reverse(), z: r.z.slice().reverse(), s: r.s.slice().reverse().map((v) => r.len - v), len: r.len });
    const leg = (g: Service, route: Route, stops: Array<[string, number]>, from: string, to: string, code: string): Leg => {
      // trains halt with the middle of the train at the platform, except at the ends of the line
      const v = g.kmh / 3.6, t: number[] = [0], s: number[] = [0]; let now = 0, at = 0;
      const run = (b: number) => { const d = b - at; if (d < 1) return; const acc = ACCEL[g.kind], q = Math.min(v, Math.sqrt(d * acc)); now += d / q + q / acc; at = b; t.push(now); s.push(at); };
      for (const [, b] of stops) { if (b > 40 && b < route.len - 40) { run(b); now += DWELL[g.kind]; t.push(now); s.push(at); } }
      run(route.len); return { route, from, to, code, stops, t, s, dur: now };
    };
    const routes = new Map(list.filter((g) => g.path.length > 2).map((g) => [g.id, read(g.path)]));
    for (const [k, g] of list.entries()) {
      const there = routes.get(g.use ?? g.id), info = (id: string, note: string): VehicleInfo => ({ id, kind: g.kind, code: g.code, title: g.title, from: g.frm, to: g.to, speedKmh: 0, headingDeg: 95, x: 0, y: 0, z: 0, live: false, note });
      if (!there) {
        if (!g.at) continue;
        const i = info(g.id, MOORED_NOTE), r: Route = { x: new Float64Array([g.at[0]]), z: new Float64Array([g.at[1]]), s: new Float64Array(1), len: 0 }; i.x = g.at[0]; i.z = g.at[1];
        this.sims.push({ svc: g, legs: [], cycle: 1, shift: 0, info: i, y: 0, leg: { route: r, from: '', to: '', code: g.code, stops: [], t: [0], s: [0], dur: 1 }, at: 0, on: true, fixed: true }); this.byId.set(i.id, i); continue;
      }
      const back = g.path2 ? read(g.path2) : flip(there), rev = g.stops2 ?? g.stops.map(([n, s]): [string, number] => [n, there.len - s]).reverse();
      const legs = [leg(g, there, g.stops, g.frm ?? '', g.to ?? '', g.code), leg(g, back, rev, g.to ?? '', g.frm ?? '', g.back ?? g.code)], cycle = legs[0].dur + legs[1].dur + REST[g.kind] * 2;
      for (let j = 0; j < g.n; j++) { const i = info(g.n > 1 ? `${g.id}-${j + 1}` : g.id, SIM_NOTE); this.sims.push({ svc: g, legs, cycle, shift: (j / g.n + ((k * 0.618) % 1)) * cycle, info: i, y: NaN, leg: legs[0], at: 0, on: true, fixed: false }); this.byId.set(i.id, i); }
    }
  }
  /** Where the timetable puts a vehicle now. */
  private run(s: Sim, clock: number): void {
    const rest = REST[s.svc.kind]; let u = (clock + s.shift) % s.cycle, L = s.legs[0]; if (u >= L.dur + rest) { u -= L.dur + rest; L = s.legs[1]; }
    if (L !== s.leg) { s.leg = L; s.y = NaN; }
    u = Math.min(u, L.dur); let i = 0; while (i < L.t.length - 2 && L.t[i + 1] <= u) i++;
    const T = L.t[i + 1] - L.t[i], D = L.s[i + 1] - L.s[i], w = clamp(u - L.t[i], 0, T); let d = 0, v = 0;
    if (D > 0) { // speed up, cruise, slow down
      const a = ACCEL[s.svc.kind], q = Math.min(s.svc.kmh / 3.6, Math.sqrt(D * a)), up = q / a; if (w < up) { d = (a * w * w) / 2; v = a * w; } else if (w > T - up) { const r = T - w; d = D - (a * r * r) / 2; v = a * r; } else { d = (q * up) / 2 + q * (w - up); v = q; }
    }
    s.at = L.s[i] + d; const n = s.info; n.speedKmh = Math.round(v * 3.6); n.code = L.code; n.from = L.from; n.to = L.to; n.next = u >= L.dur ? undefined : (L.stops.find((q) => q[1] >= s.at - 30)?.[0] ?? L.to);
    // the trains leave Goa at the ends of the line and are gone until they come back
    s.on = openNow(s.svc.hours) && !(s.svc.kind === 'train' && u >= L.dur);
  }
  private along(r: Route, s: number, out: { x: number; z: number; dx: number; dz: number }): void {
    s = clamp(s, 0, r.len); let a = 0, b = r.s.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (r.s[m] <= s) a = m; else b = m; }
    const l = r.s[b] - r.s[a] || 1, t = (s - r.s[a]) / l; out.x = lerp(r.x[a], r.x[b], t); out.z = lerp(r.z[a], r.z[b], t); out.dx = (r.x[b] - r.x[a]) / l; out.dz = (r.z[b] - r.z[a]) / l;
  }
  /** Road surface: a bridge deck running this way, otherwise the ground. */
  private ground(x: number, z: number, dx: number, dz: number, last: number): number {
    const g = this.earth.hf.at(x, z), d = this.structures?.deckAt(x, z, dx, dz) ?? null; if (d !== null) return d;
    const l = this.landmarks?.deckAt(x, z) ?? null; return l !== null && (g < 0.4 || Math.abs(l - g) < 3 || Math.abs(l - last) < 3) ? l : g;
  }

  /* -------------------------------------------------------------- lookup --- */
  list(): VehicleInfo[] {
    const out: VehicleInfo[] = [];
    if (this.visible.plane) for (const p of this.planes.values()) out.push(p.info);
    for (const s of this.sims) if (s.on && this.visible[s.info.kind]) out.push(s.info);
    return out;
  }
  get(id: string): VehicleInfo | undefined { return this.byId.get(id); }
  /** Vehicle under a screen position (client pixels). */
  pick(px: number, py: number): VehicleInfo | null {
    const r = this.earth.renderer.domElement.getBoundingClientRect(), cam = this.earth.cam, f = r.height / 2 / Math.tan((cam.fov * D2R) / 2); let best: VehicleInfo | null = null, near = 1;
    for (const v of this.list()) {
      const d = this.p.set(v.x, v.y + 3, v.z).distanceTo(cam.position); if (d > (v.kind === 'plane' ? 90000 : 6000)) continue;
      this.p.project(cam); if (this.p.z > 1) continue;
      const size = Math.max(16, ((v.kind === 'bus' ? 7 : v.kind === 'train' ? 16 : 22) * f) / d), q = Math.hypot(r.left + ((this.p.x + 1) / 2) * r.width - px, r.top + ((1 - this.p.y) / 2) * r.height - py) / size;
      if (q < near) { near = q; best = v; }
    }
    return best;
  }
  /** Ride along with a vehicle; the user can still orbit and zoom. null lets go. */
  follow(id: string | null): void {
    const e = this.earth, c = e.controls; if (id) this.advance(performance.now());
    const v = id ? this.byId.get(id) : undefined;
    if (!v) { if (this.chase) { this.chase = null; e.follow = null; c.locked = false; } return; }
    const k = Math.hypot(c.cur.x - v.x, c.cur.z - v.z) > 15000 ? 0 : 1; this.chase = { id: v.id, ox: (c.cur.x - v.x) * k, oz: (c.cur.z - v.z) * k, head: v.headingDeg };
    c.locked = true; c.goal.dist = { plane: 190, train: 210, bus: 75, ferry: 95, ship: 230 }[v.kind]; c.goal.pitch = 68; c.goal.bearing = c.cur.bearing + turn(c.cur.bearing, v.headingDeg + 28);
    e.follow = (dt) => {
      const h = this.chase, t = h && this.byId.get(h.id); if (!h || !t) { this.follow(null); return undefined; }
      this.advance(performance.now()); const q = Math.exp(-dt * 3.2); h.ox *= q; h.oz *= q;
      c.goal.x = c.cur.x = t.x + h.ox; c.goal.z = c.cur.z = t.z + h.oz;
      const d = turn(h.head, t.headingDeg); h.head = t.headingDeg; if (t.kind !== 'ferry') { c.goal.bearing += d; c.cur.bearing += d; }
      return t.y + 2;
    };
  }

  /* ------------------------------------------------------------- movement --- */
  /** Bring all positions to this moment; safe to call twice in a frame. */
  private advance(now: number): void {
    if (now - this.last < 2) return;
    const dt = Math.min(0.2, (now - this.last) / 1000); this.last = now;
    for (const [id, p] of this.planes) {
      const i = p.info; if (now - p.at > 75000) { this.planes.delete(id); this.byId.delete(i.id); continue; }
      const a = this.place(p, now), g = this.earth.hf.at(a.x, a.z); i.x = a.x; i.z = a.z; i.y = p.row.ground ? g : Math.max(a.y, g); i.altM = Math.round(i.y); i.headingDeg = (a.h + 360) % 360;
    }
    this.status.aircraftCount = this.planes.size;
    const clock = goaTime();
    for (const s of this.sims) {
      if (s.fixed) continue;
      this.run(s, clock); const i = s.info, t = this.tmp; this.along(s.leg.route, s.at, t);
      const h = (Math.atan2(t.dx, -t.dz) / D2R + 360) % 360, first = Number.isNaN(s.y); let y = 0;
      i.headingDeg = first ? h : (i.headingDeg + turn(i.headingDeg, h) * (1 - Math.exp(-dt * 5)) + 360) % 360; i.x = t.x; i.z = t.z;
      if (i.kind === 'bus') { i.x += t.dz * 1.9; i.z -= t.dx * 1.9; y = this.ground(i.x, i.z, t.dx, t.dz, s.y); }
      else if (i.kind === 'train') { const q = this.structures?.railSnap(t.x, t.z); if (q) { i.x = q.x; i.z = q.z; y = q.y; } else y = this.earth.hf.at(t.x, t.z) + 0.6; }
      s.y = first || Math.abs(y - s.y) > 12 ? y : lerp(s.y, y, 1 - Math.exp(-dt * 7)); i.y = s.y;
    }
  }

  /* -------------------------------------------------------------- drawing --- */
  private fleet(name: string, cap: number, make: () => Kit, tint = false): Fleet { let f = this.fleets.get(name); if (!f) { f = new Fleet(make(), cap, this.group, tint); this.fleets.set(name, f); } return f; }
  private model(mode: TransitMode, variant: string, part?: (g: THREE.Group) => THREE.Object3D, stretch = 1): Kit {
    const h = buildTransitModel(mode, variant, '#ff00fe'), paint = LIVERY[variant];
    if (paint !== undefined) h.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (!m?.isMeshStandardMaterial) return; if (m.color.getHex() === ACCENT) m.color.setHex(paint); if (m.emissive.getHex() === ACCENT) m.emissive.setHex(paint); });
    let root: THREE.Object3D = h.group; if (part) { root = part(h.group); root.removeFromParent(); root.position.set(0, 0, 0); }
    return this.shop.kit(root, stretch);
  }
  private put(f: Fleet, x: number, y: number, z: number, heading: number, pitch = 0, scale = 1, color?: THREE.Color, roll = 0): void {
    this.e.set(-pitch, Math.PI - heading, roll, 'YXZ'); this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e), this.s.setScalar(scale)); f.add(this.m, color);
  }
  /** Soft contact shadow; moving things stay out of the cached shadow map. */
  private shade(x: number, y: number, z: number, heading: number, w: number, l: number, pitch = 0): void {
    if (this.blobs >= 400) return;
    this.e.set(-pitch, Math.PI - heading, 0, 'YXZ'); this.m.compose(this.p.set(x, y + 0.06, z), this.q.setFromEuler(this.e), this.s.set(w, 1, l)); this.blob.setMatrixAt(this.blobs++, this.m);
  }
  private on(r: Route, s: number): { x: number; y: number; z: number } { const t = this.tmp; this.along(r, s, t); return this.structures?.railSnap(t.x, t.z) ?? { x: t.x, y: this.earth.hf.at(t.x, t.z) + 0.6, z: t.z }; }
  private train(s: Sim): void {
    const id = s.svc.model, vb = id === 'vande-bharat', cars = (g: THREE.Group) => g.children.filter((c) => (c as THREE.Group).isGroup);
    const head = this.fleet(`${id}:head`, 40, () => this.model('train', id, (g) => cars(g)[0], vb ? 1.7 : 1.45)), mid = this.fleet(`${id}:mid`, 160, () => this.model('train', id, (g) => cars(g)[vb ? 2 : 1], 1.7)), n = s.svc.cars ?? 8;
    const r = s.leg.route; let back = 0;
    for (let k = 0; k < n; k++) {
      const tail = vb && k === n - 1, f = k === 0 || tail ? head : mid, L = f.kit.len + 0.35, W = f.kit.len * 0.34; if (k) back += L / 2;
      const c = s.at - back; back += L / 2; if (c < W || c > r.len - W) continue; // the end of the line hides the rest of the train
      const A = this.on(r, c + W), B = this.on(r, c - W), dx = A.x - B.x, dz = A.z - B.z, h = Math.atan2(dx, -dz) + (tail ? Math.PI : 0), pitch = Math.atan2(A.y - B.y, Math.hypot(dx, dz) || 1) * (tail ? -1 : 1), x = (A.x + B.x) / 2, y = (A.y + B.y) / 2, z = (A.z + B.z) / 2;
      this.put(f, x, y, z, h, pitch); this.shade(x, y - 0.12, z, h, 3.9, L + 0.6, pitch);
    }
  }

  update(f: Frame): void {
    if (!this.structures || !this.landmarks) for (const l of this.earth.layers) { if (l instanceof Structures) this.structures ??= l; else if (l instanceof Landmarks) this.landmarks ??= l; }
    const now = performance.now(), cam = f.cam.position, px = f.height / (2 * Math.tan((f.cam.fov * D2R) / 2)), hf = this.earth.hf; this.advance(now);
    this.status.aircraftAgeSec = this.okAt ? Math.round((now - this.okAt) / 1000) : 0; this.shop.night(U.uNight.value);
    Fleet.eye.copy(cam); for (const q of this.fleets.values()) q.begin();
    this.blobs = 0;
    if (this.visible.plane) for (const p of this.planes.values()) {
      const i = p.info, d = Math.hypot(i.x - cam.x, i.y - cam.y, i.z - cam.z), h = i.headingDeg * D2R; if ((p.len * px) / d < 3 || d > 60000) continue;
      const q = this.fleet('plane', 60, () => this.model('plane', 'a320'), true); this.put(q, i.x, i.y, i.z, h, p.row.ground ? 0 : Math.atan2(p.vy, Math.max(40, Math.hypot(p.vx, p.vz))) + 0.035, p.len / q.kit.len, p.color);
      if (p.row.ground) this.shade(i.x, i.y, i.z, h, p.len * 0.8, p.len);
    }
    for (const s of this.sims) {
      const i = s.info; if (!s.on || !this.visible[i.kind]) continue;
      const d = Math.hypot(i.x - cam.x, i.y - cam.y, i.z - cam.z), h = i.headingDeg * D2R; if (d > (i.kind === 'bus' ? 2600 : i.kind === 'train' ? 6500 : 9000)) continue;
      if (i.kind === 'train') this.train(s);
      else if (i.kind === 'bus') {
        const id = s.svc.model, q = this.fleet(id, 60, () => this.model('bus', id)), sx = Math.sin(h) * 4, cz = Math.cos(h) * 4, y1 = hf.at(i.x + sx, i.z - cz), y0 = hf.at(i.x - sx, i.z + cz), pt = Math.abs(i.y - (y0 + y1) / 2) < 1 ? Math.atan2(y1 - y0, 8) : 0;
        this.put(q, i.x, i.y + 0.08, i.z, h, pt); this.shade(i.x, i.y, i.z, h, 3.3, 11.5, pt);
      } else {
        const id = s.svc.model, q = this.fleet(id, 40, () => this.model(i.kind, id)), k = s.svc.len ? s.svc.len / q.kit.len : 1.35, w = f.time + s.shift + i.x;
        this.put(q, i.x, Math.sin(w * 0.9) * 0.08 - 0.25 * k, i.z, h, Math.sin(w * 0.7) * 0.006, k, undefined, Math.sin(w * 0.8) * 0.012);
      }
    }
    this.drive(f, cam);
    for (const q of this.fleets.values()) q.end();
    this.blob.count = this.blobs; this.blob.visible = this.blobs > 0 && U.uNight.value < 0.7; if (this.blobs) this.blob.instanceMatrix.needsUpdate = true;
  }

  /* --------------------------------------------------------- road traffic --- */
  private kits(): Fleet[] {
    const S = this.shop, wheel = 0x161616, lamp = 0xfff0c8, red = 0xff2a20;
    return [
      this.fleet('car', 220, () => this.model('road', 'road'), true),
      this.fleet('taxi', 60, () => this.model('road', 'taxi'), true),
      this.fleet('scooter', 160, () => S.boxes([[0, 0.55, 0, 0.34, 0.42, 1.1, null], [0, 0.85, 0.55, 0.3, 0.5, 0.14, null], [0, 1.1, 0.52, 0.66, 0.06, 0.06, 0x222222], [0, 0.28, 0.66, 0.12, 0.54, 0.54, wheel], [0, 0.28, -0.6, 0.12, 0.54, 0.54, wheel], [0, 1.1, -0.12, 0.44, 0.62, 0.28, 0x3d5a78], [0, 0.78, 0.12, 0.4, 0.2, 0.5, 0x2b2f3a], [0, 1.56, -0.1, 0.26, 0.28, 0.28, 0x8a2020], [0, 0.95, 0.66, 0.14, 0.12, 0.04, lamp, 1], [0, 0.72, -0.62, 0.16, 0.08, 0.04, red, 1]]), true),
      this.fleet('truck', 60, () => S.boxes([[0, 1.55, 2.5, 2.2, 1.9, 1.7, 0xd98a24], [0, 1.95, 3.37, 1.9, 0.75, 0.06, 0x18222b], [0, 1.75, -1, 2.35, 1.7, 5.1, null], [0, 0.75, -0.3, 1, 0.3, 6.8, 0x2a2a2a], [-0.95, 0.5, 2.3, 0.3, 1, 1, wheel], [0.95, 0.5, 2.3, 0.3, 1, 1, wheel], [-0.95, 0.5, -1.4, 0.32, 1, 1, wheel], [0.95, 0.5, -1.4, 0.32, 1, 1, wheel], [-0.95, 0.5, -2.6, 0.32, 1, 1, wheel], [0.95, 0.5, -2.6, 0.32, 1, 1, wheel], [-0.75, 0.95, 3.4, 0.3, 0.2, 0.05, lamp, 1], [0.75, 0.95, 3.4, 0.3, 0.2, 0.05, lamp, 1], [-0.9, 0.95, -3.57, 0.25, 0.15, 0.05, red, 1], [0.9, 0.95, -3.57, 0.25, 0.15, 0.05, red, 1]]), true),
    ];
  }
  private spawn(near: Chunk[], cx: number, cz: number, R: number): Car | null {
    for (let tries = 0; tries < 10; tries++) {
      const c = near[Math.floor(Math.random() * near.length)], L = c.lines!, n = L.start.length - 1; if (n < 1) continue;
      const i = Math.floor(Math.random() * n), cls = L.meta[i] & 7, a = L.start[i], b = L.start[i + 1]; if (b - a < 2 || L.meta[i] & 16 || Math.random() * 2.6 > (SHARE[cls] ?? 0.1) * Math.min(2, (b - a) / 8)) continue;
      const seg = Math.floor(Math.random() * (b - a - 1)), x = L.pts[(a + seg) * 3], z = L.pts[(a + seg) * 3 + 2]; if (Math.hypot(x - cx, z - cz) > R) continue;
      const u = Math.random(), kind = u < 0.36 ? 0 : u < 0.44 ? 1 : u < 0.9 || cls > 3 ? 2 : 3, one = !!(L.meta[i] & 32), dir = one || Math.random() < 0.5 ? 1 : -1, w = L.width[i];
      const lane = one ? (w > 6 ? (Math.random() < 0.5 ? -0.25 : 0.25) * w : 0) : w * 0.24; // left of the centre line
      return { chunk: c, line: i, seg, t: Math.random(), dir, v: (SPEED[cls] ?? 5) * (0.75 + Math.random() * 0.4) * (kind === 3 ? 0.8 : 1), kind, color: kind === 1 ? PAINT[0] : PAINT[Math.floor(Math.random() * PAINT.length)], side: kind === 2 && !one ? lane + w * 0.1 : lane, x, y: NaN, z, dx: 0, dz: 1, up: 0 };
    }
    return null;
  }
  /** Lines of a chunk by the points where they begin or end. */
  private ends(c: Chunk): Map<string, number[]> {
    const L = c.lines!; let m = this.nodes.get(L); if (m) return m;
    m = new Map();
    for (let i = 0; i + 1 < L.start.length; i++) { if (L.meta[i] & 16) continue; for (const j of [L.start[i], L.start[i + 1] - 1]) { const k = `${Math.round(L.pts[j * 3])}_${Math.round(L.pts[j * 3 + 2])}`, q = m.get(k); if (q) q.push(i); else m.set(k, [i]); } }
    this.nodes.set(L, m); return m;
  }
  /** Move a car; false when it has nowhere to go. */
  private step(v: Car, dt: number): boolean {
    let go = v.v * dt;
    for (let guard = 0; guard < 12; guard++) {
      const L = v.chunk.lines; if (!L || !v.chunk.ready) return false;
      const P = L.pts, a = L.start[v.line], n = L.start[v.line + 1] - a, i = a + v.seg, j = i + 1, ax = P[i * 3], az = P[i * 3 + 2], bx = P[j * 3], bz = P[j * 3 + 2], l = Math.hypot(bx - ax, bz - az) || 0.01, left = (v.dir > 0 ? 1 - v.t : v.t) * l, tx = ((bx - ax) / l) * v.dir, tz = ((bz - az) / l) * v.dir;
      if (go < left) {
        v.t += (v.dir * go) / l; const first = Number.isNaN(v.y), k = first ? 1 : 1 - Math.exp(-dt * 6), bridge = !!(L.meta[v.line] & 8);
        v.dx = lerp(v.dx, tx, k); v.dz = lerp(v.dz, tz, k); const q = Math.hypot(v.dx, v.dz) || 1; v.dx /= q; v.dz /= q;
        v.x = lerp(ax, bx, v.t) + v.dz * v.side; v.z = lerp(az, bz, v.t) - v.dx * v.side;
        const y = bridge ? this.ground(v.x, v.z, tx, tz, v.y) : lerp(P[i * 3 + 1], P[j * 3 + 1], v.t); v.up = bridge ? 0 : ((P[j * 3 + 1] - P[i * 3 + 1]) / l) * v.dir; v.y = first ? y : lerp(v.y, y, 1 - Math.exp(-dt * 10)); return true;
      }
      go -= left; const s = v.seg + v.dir; if (s >= 0 && s < n - 1) { v.seg = s; v.t = v.dir > 0 ? 0 : 1; continue; }
      // end of the line: carry on along a road that meets it here
      const e = v.dir > 0 ? j : i, key = `${Math.round(P[e * 3])}_${Math.round(P[e * 3 + 2])}`; let best = -0.3, next = -1, nd: 1 | -1 = 1;
      for (const o of this.ends(v.chunk).get(key) ?? []) {
        if (o === v.line || (L.meta[o] & 7) > 4) continue;
        for (const d of [1, -1] as const) {
          if (d < 0 && L.meta[o] & 32) continue;
          const f0 = d > 0 ? L.start[o] : L.start[o + 1] - 1, f1 = f0 + d; if (`${Math.round(P[f0 * 3])}_${Math.round(P[f0 * 3 + 2])}` !== key) continue;
          const ux = P[f1 * 3] - P[f0 * 3], uz = P[f1 * 3 + 2] - P[f0 * 3 + 2], c = (ux * tx + uz * tz) / (Math.hypot(ux, uz) || 1) + Math.random() * 0.5; if (c > best) { best = c; next = o; nd = d; }
        }
      }
      if (next < 0) return false;
      v.side *= clamp(L.width[next] / (L.width[v.line] || 1), 0.5, 2); v.line = next; v.dir = nd; v.seg = nd > 0 ? 0 : L.start[next + 1] - L.start[next] - 2; v.t = nd > 0 ? 0 : 1;
    }
    return true;
  }
  private drive(f: Frame, cam: THREE.Vector3): void {
    const c = this.earth.controls.cur, city = this.earth.city; if (!this.traffic || f.agl > 1500 || !city.showRoads) { this.cars.length = 0; return; }
    const lead = Math.min(c.dist, 500) / (c.dist || 1), cx = lerp(cam.x, c.x, lead), cz = lerp(cam.z, c.z, lead), R = clamp(420 + f.agl * 0.7, 420, 1100), want = lerp(130, 170, clamp(f.agl / 600, 0, 1)) * (U.uNight.value > 0.8 ? 0.55 : 1), K = this.kits();
    if (f.time - this.spawnAt > 0.15 || f.time < this.spawnAt) {
      this.spawnAt = f.time; const near = [...city.chunks.values()].filter((k) => k.ready && k.lines && k.dist < R); let len = 0; for (const k of near) len += k.lines!.pts.length / 3;
      const goal = Math.min(want, len / 14); if (near.length) for (let i = 0; i < 24 && this.cars.length < goal; i++) { const v = this.spawn(near, cx, cz, R); if (v) this.cars.push(v); }
    }
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const v = this.cars[i]; if (!this.step(v, f.dt) || Math.hypot(v.x - cx, v.z - cz) > R * 1.35) { this.cars[i] = this.cars[this.cars.length - 1]; this.cars.pop(); continue; }
      const h = Math.atan2(v.dx, -v.dz), pt = Math.atan(v.up); this.put(K[v.kind], v.x, v.y + 0.07, v.z, h, pt, 1, v.color); this.shade(v.x, v.y, v.z, h, [2.3, 2.3, 0.9, 2.9][v.kind], [4.8, 4.8, 2.1, 7.6][v.kind], pt);
    }
  }

  dispose(): void {
    this.follow(null); this.gone = true; clearTimeout(this.timer); this.abort?.abort(); document.removeEventListener('visibilitychange', this.wake);
    for (const f of this.fleets.values()) f.dispose();
    this.blob.geometry.dispose(); (this.blob.material as THREE.Material).dispose(); this.blob.dispose(); this.shop.dispose(); this.group.removeFromParent();
  }
}
