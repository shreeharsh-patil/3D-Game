import * as THREE from 'three';
import type { Earth, Frame, Layer } from './engine';
import { clamp, lerp, tileSize } from './geo';
import { BRIDGE_IDS } from './landmarks';
import { addHaze } from './materials';

interface RawBridge { p: number[]; w: number; c: number; n?: string; l: number; id: number }
interface Raw { bridges: RawBridge[]; rail: number[][] }
interface Way { p: number[]; w: number; c: number; l: number; bridge: boolean; name: string; oneway: boolean }
/** Ways joined end to end. Links hold the node keys of both ends. */
interface Chain { ways: Array<{ way: Way; flip: boolean }>; a: string; b: string }
interface Line { x: Float64Array; z: Float64Array; s: Float64Array; way: Way[]; len: number }
interface Seg { ax: number; az: number; ay: number; bx: number; bz: number; by: number; hw: number }
interface Site { x: number; z: number; r: number; state: 0 | 1 | 2; mesh: THREE.Mesh | null; dist: number; build: () => Promise<Mesher>; reach: number }

const key = (x: number, z: number) => `${Math.round(x)}_${Math.round(z)}`;
const CELL = tileSize(13);

/* ------------------------------------------------------------- geometry --- */
type RGB = [number, number, number];
const CONC: RGB = [176, 173, 165], SIDE: RGB = [160, 157, 150], UNDER: RGB = [118, 116, 112], ASPH: RGB = [66, 67, 70], STEEL: RGB = [128, 130, 132], BALLAST: RGB = [112, 104, 96], BANK: RGB = [96, 84, 60], RAILTOP: RGB = [150, 142, 134], LAMP: RGB = [235, 232, 220];
const PLAIN = 0, ONEWAY = 1, TWOWAY = 2, TRACK = 3, GLOW = 4;

class Mesher {
  pos: number[] = []; nor: number[] = []; col: number[] = []; road: number[] = []; idx: number[] = [];
  segs: Seg[] = []; rail: Seg[] = [];
  constructor(readonly ox: number, readonly oz: number) {}
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: RGB, u = 0, v = 0, hw = 0, t = PLAIN): number {
    this.pos.push(x - this.ox, y, z - this.oz); this.nor.push(nx * 127, ny * 127, nz * 127, 0); for (const v of c) this.col.push(255 * (v / 255) ** 2.2); this.col.push(255); this.road.push(u, v, hw, t);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number): void { this.idx.push(a, b, c, b, d, c); }
  /** Box between two heights; half sizes along the direction (tx,tz) and across it. */
  box(x: number, z: number, y0: number, y1: number, along: number, across: number, tx: number, tz: number, c: RGB, type = PLAIN, taper = 1): void {
    const rx = -tz, rz = tx;
    const P = (a: number, r: number, y: number, k: number): [number, number, number] => [x + tx * a * k + rx * r * k, y, z + tz * a * k + rz * r * k];
    const faces: Array<[number, number, number, number, number, number]> = [[along, -across, along, across, 1, 0], [along, across, -along, across, 0, 1], [-along, across, -along, -across, -1, 0], [-along, -across, along, -across, 0, -1]];
    for (const [a0, r0, a1, r1, na, nr] of faces) {
      const nx = tx * na + rx * nr, nz = tz * na + rz * nr, A = P(a0, r0, y0, taper), B = P(a1, r1, y0, taper), C = P(a0, r0, y1, 1), D = P(a1, r1, y1, 1);
      const i = this.vert(...A, nx, 0, nz, c, 0, 0, 0, type); this.vert(...B, nx, 0, nz, c, 0, 0, 0, type); this.vert(...C, nx, 0, nz, c, 0, 0, 0, type); this.vert(...D, nx, 0, nz, c, 0, 0, 0, type);
      this.quad(i, i + 2, i + 1, i + 3);
    }
    const i = this.vert(...P(-along, -across, y1, 1), 0, 1, 0, c, 0, 0, 0, type); this.vert(...P(-along, across, y1, 1), 0, 1, 0, c, 0, 0, 0, type); this.vert(...P(along, -across, y1, 1), 0, 1, 0, c, 0, 0, 0, type); this.vert(...P(along, across, y1, 1), 0, 1, 0, c, 0, 0, 0, type);
    this.quad(i, i + 1, i + 2, i + 3);
  }
  mesh(mat: THREE.Material): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.col), 4, true)); g.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.road, 4)); g.setIndex(this.idx); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.position.set(this.ox, 0, this.oz); m.castShadow = m.receiveShadow = true; m.updateMatrixWorld(); return m;
  }
}

/** Extrude a cross-section along a line. The section runs clockwise seen along the direction of travel. */
function sweep(m: Mesher, L: Line, H: Float64Array, from: number, to: number, at: (i: number, out: number[]) => boolean, style: Array<{ c: RGB; t?: number }>): void {
  const n = style.length, buf: number[] = [], prev = new Int32Array(n).fill(-1);
  for (let i = from; i <= to; i++) {
    if (!at(i, buf)) { prev.fill(-1); continue; }
    const j0 = Math.max(0, i - 1), j1 = Math.min(L.x.length - 1, i + 1); let tx = L.x[j1] - L.x[j0], tz = L.z[j1] - L.z[j0]; const q = Math.hypot(tx, tz) || 1; tx /= q; tz /= q;
    const rx = -tz, rz = tx, hw = L.way[i].w / 2;
    for (let k = 0; k < n; k++) {
      const u0 = buf[k * 4], y0 = buf[k * 4 + 1], u1 = buf[k * 4 + 2], y1 = buf[k * 4 + 3], du = u1 - u0, dy = y1 - y0, l = Math.hypot(du, dy) || 1, nu = -dy / l, ny = du / l, st = style[k];
      const a = m.vert(L.x[i] + rx * u0, H[i] + y0, L.z[i] + rz * u0, rx * nu, ny, rz * nu, st.c, u0, L.s[i], hw, st.t ?? PLAIN);
      m.vert(L.x[i] + rx * u1, H[i] + y1, L.z[i] + rz * u1, rx * nu, ny, rz * nu, st.c, u1, L.s[i], hw, st.t ?? PLAIN);
      if (prev[k] >= 0) m.quad(prev[k], prev[k] + 1, a, a + 1);
      prev[k] = a;
    }
  }
}

function structureMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = 'attribute vec4 aRoad; varying vec4 vRoad;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRoad = aRoad;');
    s.fragmentShader = /* glsl */ `varying vec4 vRoad;
      float sH(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
      float sN(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(sH(i),sH(i+vec2(1,0)),f.x),mix(sH(i+vec2(0,1)),sH(i+vec2(1,1)),f.x),f.y); }
      float ln(float d, float w, float fw){ return clamp((w*.5-abs(d))/fw+.5,0.,1.)*min(1.,w/fw); }
      ` + s.fragmentShader.replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      vec3 glowAdd = vec3(0.);
      { float ty = vRoad.w, u = vRoad.x, v = vRoad.y, hw = vRoad.z, fu = max(fwidth(u), .004), fv = max(fwidth(v), .004);
        if(ty > .5 && ty < 2.5){
          diffuseColor.rgb *= .86 + .28*sN(vec2(u*.7, v*.06)) + .12*(sN(vec2(u,v)*3.)-.5)*(1.-smoothstep(.1,.6,fu));
          float p = ln(abs(u)-hw+.3, .14, fu);
          float dash = clamp((1.5-abs(mod(v,9.)-4.5))/fv+.5,0.,1.); dash = mix(dash, .33, smoothstep(2.,6.,fv));
          if(ty < 1.5){ float n = max(1., floor(hw*2./3.4)); float q = (u+hw)/(hw*2.)*n; float k = floor(q+.5); if(k > .5 && k < n-.5) p = max(p, ln((q-k)*hw*2./n, .12, fu)*dash); }
          else if(hw > 2.4) p = max(p, ln(u, .12, fu)*dash);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.72,.71,.67), p*.85);
          diffuseColor.rgb *= 1. - .45*ln(mod(v+18.,36.)-18., .12, fv);
          glowAdd = vec3(1.,.66,.34)*(.045+.26*pow(.5+.5*cos(v*.1745), 3.))*step(2.4, hw)*uNight;
        } else if(ty > 2.5 && ty < 3.5){
          float near = 1.-smoothstep(.12,.5,fu);
          diffuseColor.rgb *= .8 + .4*mix(.5, sH(floor(vec2(u,v)*11.)), near);
          float sl = clamp((.13-abs(mod(v,.62)-.31))/fv+.5,0.,1.); sl = mix(sl, .42, smoothstep(.15,.5,fv)) * clamp((1.32-abs(u))/fu+.5,0.,1.);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.40,.38,.35), sl*.85);
        } else if(ty > 3.5) glowAdd = vec3(1.,.8,.5)*3.*uNight;
        else { float hz = vWp.x*.8 + vWp.z*.6; diffuseColor.rgb *= mix(vec3(1.), vec3(.80,.77,.70), .75*sN(vec2(hz*1.3, vWp.y*.16))) * (.88 + .2*sN(vWp.xz*.35 + vWp.y*.5)); }
      }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += glowAdd;');
  };
  addHaze(m); m.customProgramCacheKey = () => 'structure'; return m;
}

/* ---------------------------------------------------------------- lines --- */
/** Join ways that continue each other into chains; at forks the straightest pair wins. */
function join(ways: Way[]): Chain[] {
  const ends = new Map<string, Array<{ i: number; e: 0 | 1; dx: number; dz: number }>>();
  ways.forEach((w, i) => {
    const p = w.p, n = p.length;
    const add = (e: 0 | 1, a: number, b: number) => { const l = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1]) || 1, k = key(p[a], p[a + 1]); let q = ends.get(k); if (!q) ends.set(k, (q = [])); q.push({ i, e, dx: (p[b] - p[a]) / l, dz: (p[b + 1] - p[a + 1]) / l }); };
    add(0, 0, 2); add(1, n - 2, n - 4);
  });
  const link = new Map<string, string>();
  for (const list of ends.values()) {
    const free = new Set(list);
    for (;;) {
      let best = -0.75, pa = null, pb = null;
      for (const a of free) for (const b of free) if (a !== b && a.i !== b.i) { const d = a.dx * b.dx + a.dz * b.dz; if (d < best) { best = d; pa = a; pb = b; } }
      if (!pa || !pb) break;
      link.set(`${pa.i}:${pa.e}`, `${pb.i}:${pb.e}`); link.set(`${pb.i}:${pb.e}`, `${pa.i}:${pa.e}`); free.delete(pa); free.delete(pb);
    }
  }
  const used = new Set<number>(), out: Chain[] = [];
  const walk = (i: number, e: number) => {
    const c: Chain['ways'] = []; let cur = i, enter = e;
    while (!used.has(cur)) { used.add(cur); c.push({ way: ways[cur], flip: enter === 1 }); const nx = link.get(`${cur}:${1 - enter}`); if (!nx) break; const [a, b] = nx.split(':').map(Number); cur = a; enter = b; }
    const f = c[0], l = c[c.length - 1], end = (w: Way, at: number) => key(at ? w.p[w.p.length - 2] : w.p[0], at ? w.p[w.p.length - 1] : w.p[1]);
    out.push({ ways: c, a: end(f.way, f.flip ? 1 : 0), b: end(l.way, l.flip ? 0 : 1) });
  };
  ways.forEach((_, i) => { if (used.has(i)) return; if (!link.has(`${i}:0`)) walk(i, 0); else if (!link.has(`${i}:1`)) walk(i, 1); });
  ways.forEach((_, i) => { if (!used.has(i)) walk(i, 0); });
  return out;
}

/** Even samples along a chain, corners eased. */
function resample(c: Chain, step: number): Line {
  const px: number[] = [], pz: number[] = [], ps: number[] = [], pw: Way[] = [];
  for (const { way, flip } of c.ways) {
    const n = way.p.length / 2;
    for (let k = 0; k < n; k++) { const j = flip ? n - 1 - k : k, x = way.p[j * 2], z = way.p[j * 2 + 1], l = px.length; if (l) { const d = Math.hypot(x - px[l - 1], z - pz[l - 1]); if (d < 0.05) continue; ps.push(ps[l - 1] + d); } else ps.push(0); px.push(x); pz.push(z); pw.push(way); }
  }
  const len = ps[ps.length - 1], n = Math.max(2, Math.ceil(len / step)), L: Line = { x: new Float64Array(n + 1), z: new Float64Array(n + 1), s: new Float64Array(n + 1), way: [], len };
  for (let i = 0, k = 1; i <= n; i++) { const s = (len * i) / n; while (k < ps.length - 1 && ps[k] < s) k++; const t = clamp((s - ps[k - 1]) / (ps[k] - ps[k - 1]), 0, 1); L.x[i] = lerp(px[k - 1], px[k], t); L.z[i] = lerp(pz[k - 1], pz[k], t); L.s[i] = s; L.way.push(pw[k]); }
  for (let r = 0; r < 3; r++) { let ox = L.x[0], oz = L.z[0]; for (let i = 1; i < n; i++) { const x = L.x[i], z = L.z[i]; L.x[i] = (ox + 2 * x + L.x[i + 1]) / 4; L.z[i] = (oz + 2 * z + L.z[i + 1]) / 4; ox = x; oz = z; } }
  return L;
}

/** Relax a height line while keeping it above a floor and pinned at both ends. */
function relax(H: Float64Array, floor: Float64Array, passes: number): void {
  const n = H.length - 1;
  for (let r = 0; r < passes; r++) { let o = H[0]; for (let i = 1; i < n; i++) { const h = H[i]; H[i] = Math.max(floor[i], (o + 2 * h + H[i + 1]) / 4); o = h; } }
}

/** Every mapped bridge, flyover and railway line of Goa, built near the camera from OpenStreetMap. */
export class Structures implements Layer {
  readonly group = new THREE.Group();
  readonly ready: Promise<void>;
  showRail = true;
  private sites: Site[] = [];
  private mat = structureMaterial();
  private grid = new Map<string, Seg[]>(); private railGrid = new Map<string, Seg[]>();
  private rails: Line[] = [];
  private busy = 0; private at = 0; private dead = false;

  constructor(private earth: Earth) { this.group.name = 'structures'; earth.scene.add(this.group); this.ready = this.init().catch((e) => { console.warn('Bridges could not be loaded', e); }); }
  static async load(earth: Earth): Promise<Structures> { const s = new Structures(earth); await s.ready; return s; }

  private async init(): Promise<void> {
    const res = await fetch('/earth/structures.json'); if (!res.ok) throw new Error(String(res.status));
    const raw = (await res.json()) as Raw, skip = new Set(BRIDGE_IDS);
    const roads: Way[] = [], rail: Way[] = raw.rail.filter((p) => p.length >= 4).map((p) => ({ p, w: 3, c: 9, l: 0, bridge: false, name: '', oneway: false }));
    const dual = new Map<string, number>(); for (const b of raw.bridges) if (b.n) dual.set(b.n, (dual.get(b.n) ?? 0) + 1);
    for (const b of raw.bridges) if (!skip.has(b.id) && b.p.length >= 4) (b.c === 9 ? rail : roads).push({ p: b.p, w: b.w, c: b.c, l: b.l, bridge: true, name: b.n ?? '', oneway: b.c === 0 });
    this.roadSites(join(roads)); this.railSites(join(rail));
  }

  private roadSites(chains: Chain[]): void {
    // chains meeting at a fork are built together, the longest first
    const root = chains.map((_, i) => i), find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]))), at = new Map<string, number>();
    chains.forEach((c, i) => { for (const { way } of c.ways) for (const k of [key(way.p[0], way.p[1]), key(way.p[way.p.length - 2], way.p[way.p.length - 1])]) { const o = at.get(k); if (o === undefined) at.set(k, i); else root[find(i)] = find(o); } });
    const groups = new Map<number, Chain[]>(); chains.forEach((c, i) => { const r = find(i), g = groups.get(r); if (g) g.push(c); else groups.set(r, [c]); });
    const cells = new Map<string, Line[][]>();
    for (const g of groups.values()) { const ls = g.map((c) => resample(c, 7)).sort((a, b) => b.len - a.len), m = ls[0], h = m.x.length >> 1, k = `${Math.floor(m.x[h] / CELL)}_${Math.floor(m.z[h] / CELL)}`, q = cells.get(k); if (q) q.push(ls); else cells.set(k, [ls]); }
    for (const sets of cells.values()) {
      const box = new THREE.Box2(), v = new THREE.Vector2(); for (const s of sets) for (const l of s) for (let i = 0; i < l.x.length; i++) box.expandByPoint(v.set(l.x[i], l.z[i]));
      const c = box.getCenter(new THREE.Vector2()), r = box.getSize(v).length() / 2;
      this.sites.push({ x: c.x, z: c.y, r, state: 0, mesh: null, dist: 0, reach: 9000, build: async () => { await this.earth.hf.ensure(box.min.x - 60, box.min.y - 60, box.max.x + 60, box.max.y + 60); const m = new Mesher(c.x, c.y); for (const s of sets) for (const l of s) this.bridge(m, l); return m; } });
    }
  }

  private profile(m: Mesher, L: Line): { H: Float64Array; g: Float64Array } {
    const n = L.x.length, g = new Float64Array(n), H = new Float64Array(n), floor = new Float64Array(n); let water = 0, run = 0;
    for (let i = 0; i < n; i++) { g[i] = Math.max(0, this.earth.hf.at(L.x[i], L.z[i])); if (g[i] < 0.35) { run += L.len / (n - 1); water = Math.max(water, run); } else run = 0; }
    const end = (i: number) => { let y = -1; for (const s of m.segs) { const t = clamp(((L.x[i] - s.ax) * (s.bx - s.ax) + (L.z[i] - s.az) * (s.bz - s.az)) / ((s.bx - s.ax) ** 2 + (s.bz - s.az) ** 2 || 1), 0, 1); if (Math.hypot(L.x[i] - lerp(s.ax, s.bx, t), L.z[i] - lerp(s.az, s.bz, t)) < 1.5) y = Math.max(y, lerp(s.ay, s.by, t)); } return y; };
    const e0 = end(0), e1 = end(n - 1), y0 = e0 >= 0 ? e0 : Math.max(g[0] + 0.12, 0.9), y1 = e1 >= 0 ? e1 : Math.max(g[n - 1] + 0.12, 0.9), minor = L.way[0].c >= 4;
    const slope = Math.max(minor ? 0.08 : 0.05, (Math.abs(y1 - y0) / L.len) * 1.25), over = water > 15 ? clamp(2.4 + water * 0.02, 2.6, 13) : 0, fly = L.len > 130 && !minor ? 6.4 : 0;
    for (let i = 0; i < n; i++) {
      const s = L.s[i], line = lerp(y0, y1, s / L.len); floor[i] = g[i] < 0.35 ? 1.1 : g[i] + 0.3;
      const need = g[i] < 0.35 ? over : fly ? g[i] + fly * Math.max(1, L.way[i].l * 0.95) : 0;
      H[i] = Math.max(line, need);
    }
    const ds = (L.len / (n - 1)) * slope;
    for (let i = 1; i < n; i++) H[i] = Math.max(H[i], H[i - 1] - ds); for (let i = n - 2; i >= 0; i--) H[i] = Math.max(H[i], H[i + 1] - ds);
    for (let i = 0; i < n; i++) H[i] = Math.max(floor[i], Math.min(H[i], y0 + L.s[i] * slope, y1 + (L.len - L.s[i]) * slope));
    H[0] = floor[0] = y0; H[n - 1] = floor[n - 1] = y1;
    relax(H, floor, L.len > 200 ? 40 : L.len > 80 ? 12 : 4); return { H, g };
  }

  private bridge(m: Mesher, L: Line): void {
    const { H, g } = this.profile(m, L), n = L.x.length, way = L.way[0], big = L.len > 90, depth = big ? 1.9 : clamp(0.55 + L.len * 0.012, 0.6, 1.5), ph = big ? 0.95 : 0.8, type = way.oneway ? ONEWAY : TWOWAY;
    sweep(m, L, H, 0, n - 1, (i, o) => {
      const hw = L.way[i].w / 2, p = hw + 0.12, e = hw + 0.42, b = hw * 0.62;
      const q = [-e, ph, -p, ph, -p, ph, -p, 0, -p, 0, p, 0, p, 0, p, ph, p, ph, e, ph, e, ph, e, -0.4, e, -0.4, b, -depth, b, -depth, -b, -depth, -b, -depth, -e, -0.4, -e, -0.4, -e, ph]; for (let k = 0; k < q.length; k++) o[k] = q[k]; return true;
    }, [{ c: CONC }, { c: SIDE }, { c: ASPH, t: type }, { c: SIDE }, { c: CONC }, { c: CONC }, { c: SIDE }, { c: UNDER }, { c: SIDE }, { c: CONC }]);
    // retaining walls where the deck comes down to the ground
    sweep(m, L, H, 0, n - 1, (i, o) => { const lift = H[i] - g[i]; if (g[i] < 0.35 || lift > 3.4 || lift < 0.35) return false; const e = L.way[i].w / 2 + 0.4, d = -lift - 0.8; o[0] = e; o[1] = -0.3; o[2] = e; o[3] = d; o[4] = -e; o[5] = d; o[6] = -e; o[7] = -0.3; return true; }, [{ c: SIDE }, { c: SIDE }]);
    for (let i = 1; i < n; i++) m.segs.push({ ax: L.x[i - 1], az: L.z[i - 1], ay: H[i - 1], bx: L.x[i], bz: L.z[i], by: H[i], hw: L.way[i].w / 2 + 0.6 });
    this.piers(m, L, H, g, depth, way.w, L.len > 700 ? 40 : 30);
    if (way.c <= 1 && L.len > 170) for (let s = 18, i = 1; s < L.len - 10; s += 36) {
      while (i < n - 1 && L.s[i] < s) i++;
      const [tx, tz] = this.dir(L, i), e = L.way[i].w / 2 + 0.27, x = L.x[i] - tz * -e, z = L.z[i] + tx * -e, y = H[i] + ph;
      m.box(x, z, y, y + 7.6, 0.08, 0.08, tx, tz, STEEL); m.box(x - tz * 0.9, z + tx * 0.9, y + 7.45, y + 7.55, 0.05, 0.95, tx, tz, STEEL); m.box(x - tz * 1.7, z + tx * 1.7, y + 7.36, y + 7.48, 0.14, 0.4, tx, tz, LAMP, GLOW);
    }
  }
  private dir(L: Line, i: number): [number, number] { const a = Math.max(0, i - 1), b = Math.min(L.x.length - 1, i + 1), x = L.x[b] - L.x[a], z = L.z[b] - L.z[a], l = Math.hypot(x, z) || 1; return [x / l, z / l]; }
  private piers(m: Mesher, L: Line, H: Float64Array, g: Float64Array, depth: number, w: number, span: number): void {
    const count = Math.round(L.len / span); if (count < 2) return;
    for (let k = 1, i = 0; k < count; k++) {
      const s = (L.len * k) / count; while (i < L.s.length - 1 && L.s[i] < s) i++;
      const top = H[i] - depth, wet = g[i] < 0.35, base = wet ? -4 : g[i] - 1.2; if (top - g[i] < 1.4) continue;
      const [tx, tz] = this.dir(L, i), hw = w / 2, cap = Math.min(1.3, (top - g[i]) * 0.3);
      m.box(L.x[i], L.z[i], top - cap, top + 0.05, 1.1, hw * 0.72, tx, tz, SIDE, PLAIN, 0.8); m.box(L.x[i], L.z[i], base, top - cap, 0.75, Math.max(0.8, hw * 0.36), tx, tz, SIDE);
      if (wet) m.box(L.x[i], L.z[i], -3, 0.75, 1.9, hw * 0.62 + 0.8, tx, tz, UNDER);
    }
  }

  /* ------------------------------------------------------------- railway --- */
  private railSites(chains: Chain[]): void {
    const PART = 1400;
    for (const c of chains) {
      const L = resample(c, 10); if (L.len < 30) continue; this.rails.push(L);
      const parts = Math.max(1, Math.round(L.len / PART)), n = L.x.length - 1;
      for (let p = 0; p < parts; p++) {
        const a = Math.floor((n * p) / parts), b = Math.floor((n * (p + 1)) / parts), h = (a + b) >> 1; let r = 0; for (let i = a; i <= b; i++) r = Math.max(r, Math.hypot(L.x[i] - L.x[h], L.z[i] - L.z[h]));
        this.sites.push({ x: L.x[h], z: L.z[h], r, state: 0, mesh: null, dist: 0, reach: 2600, build: async () => {
          const M = 90, i0 = Math.max(0, a - M), i1 = Math.min(n, b + M); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
          for (let i = i0; i <= i1; i++) { x0 = Math.min(x0, L.x[i]); x1 = Math.max(x1, L.x[i]); z0 = Math.min(z0, L.z[i]); z1 = Math.max(z1, L.z[i]); }
          await this.earth.hf.ensure(x0, z0, x1, z1); const m = new Mesher(L.x[h], L.z[h]); this.track(m, L, a, b, i0, i1); return m;
        } });
      }
    }
  }
  /** Heights depend only on the surroundings, so neighbouring parts meet exactly. */
  private track(m: Mesher, L: Line, a: number, b: number, i0: number, i1: number): void {
    const n = L.x.length, g = new Float64Array(n), F = new Float64Array(n), H = new Float64Array(n), W = 14;
    for (let i = i0; i <= i1; i++) { g[i] = Math.max(0, this.earth.hf.at(L.x[i], L.z[i])); F[i] = Math.max(g[i], 0.8); }
    for (let i = i0; i <= i1; i++) if (L.way[i].bridge) {
      const s = i; while (i < i1 && L.way[i + 1].bridge) i++;
      const p = Math.max(i0, s - 2), q = Math.min(i1, i + 2); let wet = 0; for (let k = s; k <= i; k++) if (g[k] < 0.35) wet += 10;
      const up = wet > 15 ? clamp(3 + wet * 0.008, 3.5, 11) : 0.8; for (let k = s; k <= i; k++) F[k] = Math.max(lerp(F[p], F[q], (k - p) / (q - p || 1)), g[k] < 0.35 ? up : 0);
    }
    const blur = (src: Float64Array, r: number, max: boolean) => { const o = new Float64Array(n); for (let i = i0; i <= i1; i++) { let t = 0, w = 0; for (let k = -r; k <= r; k++) { const v = src[clamp(i + k, i0, i1)], q = 1 + Math.cos((Math.PI * k) / (r + 1)); if (max) t = Math.max(t, v); else { t += v * q; w += q; } } o[i] = max ? t : t / w; } return o; };
    const S = blur(F, W, false), lift = new Float64Array(n); for (let i = i0; i <= i1; i++) lift[i] = Math.max(0, F[i] - S[i]);
    const up = blur(blur(lift, 6, true), 6, false); for (let i = i0; i <= i1; i++) H[i] = S[i] + up[i] + 0.45;
    const X = 0.8375, rail = (u: number): number[] => [u - 0.036, 0.17, u + 0.036, 0.17, u + 0.036, 0.17, u + 0.036, 0, u - 0.036, 0, u - 0.036, 0.17], put = (o: number[], q: number[]) => { for (let k = 0; k < q.length; k++) o[k] = q[k]; return true; };
    sweep(m, L, H, a, b, (_, o) => put(o, [...rail(-X), ...rail(X)]), [{ c: RAILTOP }, { c: STEEL }, { c: STEEL }, { c: RAILTOP }, { c: STEEL }, { c: STEEL }]);
    sweep(m, L, H, a, b, (i, o) => { if (L.way[i].bridge) return false; const d = Math.max(0.5, H[i] - g[i] + 0.4), e = 1.75 + d * 1.35; return put(o, [-e, -d, -1.75, 0, -1.75, 0, 1.75, 0, 1.75, 0, e, -d]); }, [{ c: BANK }, { c: BALLAST, t: TRACK }, { c: BANK }]);
    sweep(m, L, H, a, b, (i, o) => { if (!L.way[i].bridge && !L.way[Math.max(0, i - 1)].bridge && !L.way[Math.min(n - 1, i + 1)].bridge) return false; return put(o, [-2.6, 0.5, -2.4, 0.5, -2.4, 0.5, -2.4, -0.02, -2.4, -0.02, 2.4, -0.02, 2.4, -0.02, 2.4, 0.5, 2.4, 0.5, 2.6, 0.5, 2.6, 0.5, 2.6, -0.4, 2.6, -0.4, 1.7, -2.1, 1.7, -2.1, -1.7, -2.1, -1.7, -2.1, -2.6, -0.4, -2.6, -0.4, -2.6, 0.5]); }, [{ c: CONC }, { c: SIDE }, { c: BALLAST, t: TRACK }, { c: SIDE }, { c: CONC }, { c: CONC }, { c: SIDE }, { c: UNDER }, { c: SIDE }, { c: CONC }]);
    for (let i = a; i <= b; i++) {
      if (i > a) m.rail.push({ ax: L.x[i - 1], az: L.z[i - 1], ay: H[i - 1] + 0.17, bx: L.x[i], bz: L.z[i], by: H[i] + 0.17, hw: 9 });
      if (i % 3 || !L.way[i].bridge || !L.way[Math.max(0, i - 2)].bridge || !L.way[Math.min(n - 1, i + 2)].bridge || H[i] - 2.1 - g[i] < 1.4) continue;
      const [tx, tz] = this.dir(L, i), wet = g[i] < 0.35; m.box(L.x[i], L.z[i], wet ? -4 : g[i] - 1.2, H[i] - 2, 0.8, 1.5, tx, tz, SIDE); if (wet) m.box(L.x[i], L.z[i], -3, 0.75, 1.9, 2.6, tx, tz, UNDER);
    }
  }
  /** Nearest built track within a few metres, so that trains sit exactly on the rails. */
  railSnap(x: number, z: number): { x: number; y: number; z: number } | null {
    let best = 12, out: { x: number; y: number; z: number } | null = null;
    for (const s of this.railGrid.get(`${Math.floor(x / 64)}_${Math.floor(z / 64)}`) ?? []) { const ux = s.bx - s.ax, uz = s.bz - s.az, t = clamp(((x - s.ax) * ux + (z - s.az) * uz) / (ux * ux + uz * uz || 1), 0, 1), X = s.ax + ux * t, Z = s.az + uz * t, d = Math.hypot(x - X, z - Z); if (d < best) { best = d; out = { x: X, y: lerp(s.ay, s.by, t), z: Z }; } }
    return out;
  }
  /** Mapped railway lines as points (x, z), used by the train simulation. */
  get railLines(): ReadonlyArray<{ x: Float64Array; z: Float64Array }> { return this.rails; }

  /* -------------------------------------------------------------- lookup --- */
  private index(grid: Map<string, Seg[]>, segs: Seg[]): void {
    for (const s of segs) { const x0 = Math.floor((Math.min(s.ax, s.bx) - s.hw) / 64), x1 = Math.floor((Math.max(s.ax, s.bx) + s.hw) / 64), z0 = Math.floor((Math.min(s.az, s.bz) - s.hw) / 64), z1 = Math.floor((Math.max(s.az, s.bz) + s.hw) / 64); for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) { const k = `${a}_${b}`, q = grid.get(k); if (q) q.push(s); else grid.set(k, [s]); } }
  }
  private look(grid: Map<string, Seg[]>, x: number, z: number, dx?: number, dz?: number): number | null {
    let y: number | null = null, best = Infinity;
    for (const s of grid.get(`${Math.floor(x / 64)}_${Math.floor(z / 64)}`) ?? []) {
      const ux = s.bx - s.ax, uz = s.bz - s.az, l2 = ux * ux + uz * uz || 1; if (dx !== undefined && dz !== undefined && Math.abs(ux * dx + uz * dz) < 0.8 * Math.sqrt(l2)) continue;
      const t = clamp(((x - s.ax) * ux + (z - s.az) * uz) / l2, 0, 1), d = Math.hypot(x - s.ax - ux * t, z - s.az - uz * t); if (d > s.hw || d > best + 0.4) continue;
      const h = lerp(s.ay, s.by, t); if (d < best - 0.4 || y === null || h > y) y = h; best = Math.min(best, d);
    }
    return y;
  }
  /** Road deck height, or null. With a direction only decks running that way count (not the flyover overhead). */
  deckAt(x: number, z: number, dx?: number, dz?: number): number | null { return this.look(this.grid, x, z, dx, dz); }
  /** Top of rail where the track is built. */
  railAt(x: number, z: number): number | null { return this.look(this.railGrid, x, z); }

  update(f: Frame): void {
    const p = f.cam.position, high = f.agl > 11000;
    for (const s of this.sites) if (s.mesh) { s.dist = Math.hypot(Math.max(0, Math.hypot(p.x - s.x, p.z - s.z) - s.r), f.agl); s.mesh.visible = !high && s.dist < (s.reach < 5000 ? s.reach : s.reach + f.agl * 0.6) && (s.reach > 5000 || this.showRail); }
    if (f.time - this.at < 0.2 && f.time >= this.at) return; this.at = f.time;
    let next: Site | null = null;
    for (const s of this.sites) {
      if (!s.mesh) s.dist = Math.hypot(Math.max(0, Math.hypot(p.x - s.x, p.z - s.z) - s.r), f.agl);
      const reach = s.reach < 5000 ? s.reach : s.reach + f.agl * 0.6;
      if (s.state === 0 && s.dist < reach && !high && (!next || s.dist < next.dist)) next = s;
      if (s.state === 2 && s.reach < 5000 && s.mesh && s.dist > s.reach * 2.2) { this.group.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh = null; s.state = 0; }
    }
    if (!next || this.busy >= 2) return;
    const s = next; s.state = 1; this.busy++;
    s.build().then((m) => {
      if (this.dead) return; s.state = 2; if (!m.idx.length) return;
      s.mesh = m.mesh(this.mat); this.group.add(s.mesh); this.earth.city.version++;
      if (!('indexed' in s)) { this.index(this.grid, m.segs); this.index(this.railGrid, m.rail); Object.assign(s, { indexed: true }); }
    }).catch((e) => { s.state = 2; console.warn('Bridge could not be built', e); }).finally(() => { this.busy--; });
  }
  dispose(): void { this.dead = true; for (const s of this.sites) s.mesh?.geometry.dispose(); this.mat.dispose(); this.group.removeFromParent(); }
}
