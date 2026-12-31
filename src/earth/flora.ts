import * as THREE from 'three';
import { HAZE_PARS, U } from './sky';

/**
 * Trees from photo-scanned models (Poly Haven, CC0), rendered offline by scripts/earth/04_flora.*:
 * impostor cells (8 viewing heights per look) for nearly all trees, and foliage-card models around the camera.
 * Sizes and places come from the canopy height model; which species stands where is generated.
 */
export const SPECIES = 8; // 0 mango, 1 rain tree, 2 forest canopy, 3 tall forest tree, 4 bush, 5 small open tree, 6 coconut palm, 7 leaning coconut palm
const PITCHES = 8, COLS = 14, FIRST = [0, 2, 4, 6, 8, 10, 12, 13], HALF = [0.64, 0.68, 0.66, 0.62, 0.68, 0.68, 0.56, 0.56];
/** Below this distance an impostor pixel is larger than a screen pixel, so real foliage takes over. */
export const NEAR_M = 72;
const MAX_NEAR = 220;
const DIR = '/earth/flora/';

/** Share of the trees drawn at a distance (0..1 of the range). The shader widens the rest, so the canopy stays closed. */
export const thinning = (x: number) => Math.min(1, Math.max(0.26, 1.12 - 1.5 * x));
const THIN = 'clamp(1.12 - 1.5 * camD / uFar, .26, 1.)';
const CASTERS = 0.45; // share of the trees that cast, each a little wider

/** Species and proportions follow from height, one random byte and forest density. The same rules live in GLSL below. */
const split = (a: number): [number, boolean] => [(a & 127) / 127, a > 127];
const fr = (x: number) => x - Math.floor(x);
export function speciesOf(h: number, a: number, isPalm: boolean): number {
  const [r, dense] = split(a), q = fr(r * 7.31);
  if (isPalm) return q < 0.68 ? 6 : 7;
  if (h < 5) return 4;
  if (dense) return q < 0.52 ? 2 : q < 0.74 ? 3 : q < 0.92 ? 0 : 1;
  return h > 14 ? (q < 0.4 ? 1 : q < 0.7 ? 3 : 2) : q < 0.36 ? 0 : q < 0.54 ? 1 : q < 0.68 ? 3 : q < 0.88 ? 5 : 2;
}
const widthOf = (sp: number, a: number) => { const [r, dense] = split(a), q = fr(r * 3.7); return sp > 5 ? 0.92 + 0.2 * q : dense ? 1.12 + 0.38 * q : 0.88 + 0.3 * q; };
const tallOf = (sp: number, a: number) => { const [r, dense] = split(a); return dense && sp < 4 ? 0.9 + 0.34 * fr(r * 11.9) ** 3 : 1; };
const RULES = /* glsl */ `
  float speciesOf(float h, float r, float dense){ float q = fract(r*7.31);
    if (uPalm > .5) return q < .68 ? 6. : 7.; if (h < 5.) return 4.;
    if (dense > .5) return q < .52 ? 2. : q < .74 ? 3. : q < .92 ? 0. : 1.;
    return h > 14. ? (q < .4 ? 1. : q < .7 ? 3. : 2.) : q < .36 ? 0. : q < .54 ? 1. : q < .68 ? 3. : q < .88 ? 5. : 2.; }
  float widthOf(float sp, float r, float dense){ float q = fract(r*3.7); return sp > 5.5 ? .92+.2*q : dense > .5 ? 1.12+.38*q : .88+.3*q; }
  float tallOf(float sp, float r, float dense){ float q = fract(r*11.9); return dense > .5 && sp < 3.5 ? .9+.34*q*q*q : 1.; }
`;

/** Crown colour: sunlit leaves are dark and olive; the photo adds its local tone, all of it in the distance. */
const LEAF = /* glsl */ `
  vec3 leafTone(vec3 photo, float r, float palm, float far){
    vec3 c = pow(photo, vec3(2.2)); c.r = clamp(c.r, c.g*.62, c.g*.92); c.b = clamp(c.b, c.g*.40, c.g*.66); float l = max(dot(c, vec3(.25,.65,.10)), .004);
    vec3 own = mix(vec3(.045,.068,.033), vec3(.070,.086,.040), fract(r*5.1)); own = mix(own, vec3(.076,.094,.040), palm*.7);
    own = mix(own, vec3(.088,.080,.042), step(.96, fract(r*13.7))*(1.-palm)*.5);
    float lo = dot(own, vec3(.25,.65,.10)); vec3 near = mix(own, c*(lo/l), .35) * mix(1., clamp(l/lo, .6, 1.5), .5);
    return mix(near, c*1.15 + .004, .8*far) * (.86 + .28*fract(r*29.3));
  }
`;
const LIGHT = /* glsl */ `
  // light reaching a spot in the crown: v = first harmonics of its visibility (rgb direction, a mean)
  vec2 crownLight(vec3 dir, float open, vec3 up){ return vec2(clamp(open*.42 + 1.9*dot(dir, uSun), .03, 1.15), clamp(.05 + open*.95 + .8*dot(dir, up), .08, 1.3)); }
`;
type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
const swap = (s: string, a: string, b: string) => { if (!s.includes(a)) throw new Error(`shader chunk missing ${a}`); return s.replace(a, b); };
/** Lambert with full sun on every leaf, then scaled by the baked light. Needs vec2 cl and vec3 vWp in scope. */
const relight = (f: string, view: string, haze: string) => {
  f = swap(f, '#include <normal_fragment_begin>', `vec3 normal = normalize((viewMatrix * vec4(uSun, 0.)).xyz); vec3 nonPerturbedNormal = normal;`);
  // crowns are porous: neighbours take part of the sun, never all of it. One tap is enough on leaves; the soft filter costs 17.
  f = swap(f, '#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>
    #ifdef USE_SHADOWMAP
    float leafShade(sampler2D m, vec2 size, float k, float bias, float radius, vec4 c){ c.xyz /= c.w; c.z += bias; return c.x < 0. || c.x > 1. || c.y < 0. || c.y > 1. || c.z > 1. ? 1. : mix(1., texture2DCompare(m, c.xy, c.z), k*.5); }
    #define getShadow leafShade
    #endif`);
  f = swap(f, '#include <lights_fragment_end>', `#include <lights_fragment_end>
    reflectedLight.directDiffuse *= cl.x; reflectedLight.indirectDiffuse *= cl.y;
    { float back = max(dot(-(${view}), uSun), 0.); reflectedLight.directDiffuse *= 1. + 2.2 * back * back * leafy * vec3(1.05, 1.1, .55); }`);
  return swap(f, '#include <opaque_fragment>', `#include <opaque_fragment>\n gl_FragColor.rgb = ${haze};`);
};
/** Shadows on a crown come from its neighbours; its own shade is baked in, so look the map up from the sunny side.
 *  The quads have no normals, and a zero normal would turn the lookup into NaN: always shaded. */
const lift = (v: string, size: string) => swap(swap(v, '#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.);'), '#include <shadowmap_vertex>', `#ifdef USE_SHADOWMAP\n { float up_ = ${size}; worldPosition.xyz += uSun * up_ + vec3(0., up_*.5, 0.); }\n #endif\n #include <shadowmap_vertex>`);

interface Data { cut: number[]; box: number[]; near: Array<{ cards: number[]; trunk: Array<{ p: number[]; i: number[]; v: number[] }> }>; palms: Array<{ trunk: number[][]; heart: number[]; fronds: Array<{ p: number[][]; dead: number; old: number; twist: number }> }> }
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
class Build {
  p: number[] = []; t: number[] = []; l: number[] = []; i: number[] = [];
  /** cell: column, row in quarters of near.webp; kind 0 leaf, 1 bark, 2 frond */
  v(q: THREE.Vector3, u: number, w: number, kind: number, light: number[]) { this.p.push(q.x, q.y, q.z); this.t.push(u, w, kind); this.l.push(...light); return this.p.length / 3 - 1; }
  quad(a: number, b: number, c: number, d: number) { this.i.push(a, b, c, a, c, d); }
  done() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('aTex', new THREE.Float32BufferAttribute(this.t, 3)); g.setAttribute('aLight', new THREE.Float32BufferAttribute(this.l, 4)); g.setIndex(this.i); return g; }
}
const rng = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;

function broadleaf(d: Data['near'][0], sp: number): THREE.BufferGeometry {
  const b = new Build(), r = rng(31 + sp * 7), c = d.cards;
  for (let k = 0; k < c.length; k += 8) {
    const o = V(c[k] / 1000, c[k + 1] / 1000, c[k + 2] / 1000), s = Math.max(0.05, (c[k + 3] / 1000) * 1.95), light = [4, 5, 6, 7].map((j) => c[k + j] / 255);
    const out = V(o.x, (o.y - 0.45) * 0.8, o.z).normalize(), n = out.clone().add(V(r() - 0.5, r() * 0.7, r() - 0.5)).normalize();
    for (let two = 0; two < 2; two++) {
      const x = V(n.z, 0, -n.x).normalize().applyAxisAngle(n, (r() - 0.5) * 1.6), y = n.clone().cross(x), cell = sp * 2 + (r() < 0.5 ? 0 : 1), cx = (cell % 4) / 4, cy = (cell >> 2) / 4, f = r() < 0.5 ? 1 : 0;
      const at = (i: number, j: number) => { const q = o.clone().addScaledVector(x, i * s).addScaledVector(y, j * s), e = ((q.x - o.x) * out.x + (q.y - o.y) * out.y + (q.z - o.z) * out.z) * 1.2; return b.v(q, cx + 0.002 + 0.246 * ((i * (f ? -1 : 1) + 1) / 2), cy + 0.002 + 0.246 * ((1 - j) / 2), 0, [light[0] + out.x * e, light[1] + out.y * e, light[2] + out.z * e, Math.min(1, light[3] + e)]); };
      b.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)); n.copy(x).addScaledVector(out, 0.35).normalize();
    }
  }
  for (const t of d.trunk) { const o = b.p.length / 3; for (let k = 0; k < t.p.length / 3; k++) b.v(V(t.p[k * 3] / 1000, t.p[k * 3 + 1] / 1000, t.p[k * 3 + 2] / 1000), 0.5, 0.75, 1, [0, 1, 2, 3].map((j) => t.v[k * 4 + j] / 255)); for (const i of t.i) b.i.push(i + o); }
  return b.done();
}
function palm(d: Data['palms'][0]): THREE.BufferGeometry {
  const b = new Build(), at = (a: number[]) => V(a[0], a[1], a[2]); let prev = -1;
  d.trunk.forEach((q, k) => { const c = at(q), rad = 0.0085 + 0.007 * Math.exp(-k * 1.6) - 0.0016 * (k / 8), s = b.p.length / 3; for (let j = 0; j <= 6; j++) { const a = (j / 6) * 6.2832, n = V(Math.cos(a), 0, Math.sin(a)); b.v(c.clone().addScaledVector(n, rad), 0.75, 0.75, 1, [n.x * 0.24, 0.1, n.z * 0.24, 0.42]); } if (prev >= 0) for (let j = 0; j < 6; j++) b.quad(prev + j, s + j, s + j + 1, prev + j + 1); prev = s; });
  for (const f of d.fronds) {
    const P = f.p.map(at), d0 = P[P.length - 1].clone().sub(P[0]).setY(0).normalize(), W = 0.066, open = f.dead ? 0.35 : 0.95 - 0.45 * f.old; let pv = -1;
    P.forEach((c, k) => {
      const t = k / (P.length - 1), tan = (P[k + 1] ?? c).clone().sub(P[k - 1] ?? c).normalize(), side = V(-d0.z, 0, d0.x).applyAxisAngle(tan, f.twist * t), up = side.clone().cross(tan).normalize(); if (up.y < 0 && !f.dead) up.negate();
      const light = [up.x * 0.25 * open + d0.x * 0.1, 0.12 + 0.24 * open, up.z * 0.25 * open + d0.z * 0.1, open * (0.65 + 0.35 * t)], v0 = (6 + f.dead / 2) / 8, s = b.p.length / 3, fold = f.dead ? 0.8 : 0.3 + 0.35 * f.old;
      for (const j of [-1, 0, 1]) b.v(c.clone().addScaledVector(side, j * W * (1 - fold * 0.35)).addScaledVector(up, -Math.abs(j) * W * fold), 0.004 + 0.492 * (0.055 + 0.89 * t), v0 + 0.1245 * (0.5 + j * 0.49) + 0.0003, 2, light);
      if (pv >= 0) for (let j = 0; j < 2; j++) b.quad(pv + j, s + j, s + j + 1, pv + j + 1); pv = s;
    });
  }
  const h = at(d.heart), nut = new THREE.OctahedronGeometry(0.011, 1).attributes.position;
  for (let k = 0; k < 12; k++) { const a = k * 2.4, o = h.clone().add(V(Math.cos(a) * 0.024, -0.025 - (k % 3) * 0.013, Math.sin(a) * 0.024)), s = b.p.length / 3; for (let j = 0; j < nut.count; j++) { b.v(V(nut.getX(j), nut.getY(j) * 1.2, nut.getZ(j)).add(o), 0.75, 0.75, 1, [nut.getX(j) * 20, 0.08, nut.getZ(j) * 20, 0.45]); b.i.push(s + j); } }
  return b.done();
}

/** Decoded without premultiplying, so that the colours carried past the leaf edges survive. */
async function picture(name: string, srgb: boolean, aniso: number): Promise<THREE.Texture> {
  const r = await fetch(DIR + name); if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const im = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), t = new THREE.Texture(im);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = aniso; t.needsUpdate = true; t.onUpdate = () => { im.close(); t.onUpdate = null; }; return t;
}

export class Flora {
  readonly near = new THREE.Group();
  readonly quad: THREE.BufferGeometry;
  private uni = { uAtlas: { value: null as THREE.Texture | null }, uLit: { value: null as THREE.Texture | null }, uNearTex: { value: null as THREE.Texture | null }, uCut: { value: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5] }, uBox: { value: new Float32Array(COLS * PITCHES * 4) } };
  private mats: Record<'leaf' | 'palm', { color: THREE.MeshLambertMaterial; depth: THREE.MeshDepthMaterial }>;
  private nearMat = this.closeMaterial();
  private nearSets: Array<{ mesh: THREE.InstancedMesh; tint: THREE.InstancedBufferAttribute }> = [];
  private nearR = { value: 0 };
  readonly farR = { value: 6800 };
  private gx = 1e9; private gy = 0; private gz = 0; private ver = -1; private dead = false;

  constructor(r: THREE.WebGLRenderer) {
    this.quad = new THREE.PlaneGeometry(2, 2); this.quad.deleteAttribute('normal');
    this.mats = { leaf: this.impostor(false), palm: this.impostor(true) };
    for (const m of [this.mats.leaf.color, this.mats.palm.color, this.mats.leaf.depth, this.mats.palm.depth]) m.visible = false;
    this.load(r).catch((e) => console.warn('Trees could not be loaded', e));
  }
  material(palmy: boolean) { return palmy ? this.mats.palm : this.mats.leaf; }

  private async load(r: THREE.WebGLRenderer): Promise<void> {
    const [a, l, n, d] = await Promise.all([picture('trees.webp', true, 2), picture('light.webp', false, 1), picture('near.webp', true, 4), fetch(DIR + 'flora.json').then((q) => q.json() as Promise<Data>)]);
    if (this.dead) { a.dispose(); l.dispose(); n.dispose(); return; }
    this.uni.uAtlas.value = a; this.uni.uLit.value = l; this.uni.uNearTex.value = n; this.uni.uCut.value = d.cut; this.uni.uBox.value.set(d.box.map((x) => x / 256)); for (const t of [a, l, n]) r.initTexture(t);
    for (let sp = 0; sp < SPECIES; sp++) {
      const g = sp < 6 ? broadleaf(d.near[sp], sp) : palm(d.palms[sp - 6]), tint = new THREE.InstancedBufferAttribute(new Uint8Array(MAX_NEAR * 4), 4, true); g.setAttribute('aTint', tint);
      const m = new THREE.InstancedMesh(g, this.nearMat, MAX_NEAR); m.count = 0; m.frustumCulled = false; m.receiveShadow = true; this.nearSets.push({ mesh: m, tint }); this.near.add(m);
    }
    for (const m of [this.mats.leaf.color, this.mats.palm.color, this.mats.leaf.depth, this.mats.palm.depth]) m.visible = true;
    this.ver = -1;
  }

  /** Groves cast with fewer, wider cards: the shadow map cannot show the difference. */
  casts(m: THREE.Mesh<THREE.InstancedBufferGeometry>): void {
    let n = 0; m.castShadow = true;
    m.onBeforeShadow = () => { n = m.geometry.instanceCount; m.geometry.instanceCount = Math.ceil(n * CASTERS); }; m.onAfterShadow = () => { m.geometry.instanceCount = n; };
  }

  /** Mark trees that stand in closed forest (top bit of the random byte): there crowns widen, interlock and vary in height. */
  mark(pos: Int16Array, tint: Uint8Array, n: number): void {
    const C = 27 / 0.02, W = 64, count = new Uint8Array(W * W), cell = (i: number) => Math.min(W - 1, Math.max(0, Math.floor(pos[i * 4] / C + 32))) + W * Math.min(W - 1, Math.max(0, Math.floor(pos[i * 4 + 2] / C + 32)));
    for (let i = 0; i < n; i++) count[cell(i)]++;
    for (let i = 0; i < n; i++) {
      const c = cell(i), x = c % W, y = (c - x) / W; let s = 0, k = 0;
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const q = count[Math.min(W - 1, Math.max(0, x + u)) + W * Math.min(W - 1, Math.max(0, y + v))]; if (q) { s += q; k++; } }
      tint[i * 4 + 3] = (tint[i * 4 + 3] >> 1) | (k > 3 && s / k > 5.2 ? 128 : 0);
    }
  }

  private impostor(palmy: boolean) {
    const own = { ...this.uni, uPalm: { value: palmy ? 1 : 0 }, uNear: this.nearR, uFar: this.farR, uHalf: { value: HALF }, uFirst: { value: FIRST } };
    const patch = (s: Shader, depth: boolean) => {
      Object.assign(s.uniforms, U, own);
      s.vertexShader = `attribute vec4 aPos; attribute vec4 aTint; varying vec2 vAt; varying vec3 vRt, vUpv, vFw, vWp; uniform float uPalm, uNear, uFar, uHalf[8], uFirst[8]; uniform vec4 uBox[${COLS * PITCHES}]; ${depth ? 'uniform vec3 uSun;' : 'varying vec3 vTone, vHaze, vClear;'}\n${depth ? '' : HAZE_PARS + LEAF}${RULES}\n` +
        swap(s.vertexShader, '#include <begin_vertex>', /* glsl */ `
          vec3 base = (modelMatrix * vec4(aPos.xyz * .02, 1.)).xyz; float raw = aPos.w * .01, code = floor(aTint.a*255.+.5), dense = step(127.5, code), r = (code - 128.*dense)/127., camD = distance(cameraPosition, base);
          float sp = speciesOf(raw, r, dense), size = raw * tallOf(sp, r, dense), hgt = size * smoothstep(uFar, uFar*.72, camD); vec3 mid = base + vec3(0., hgt*.5, 0.); int k = int(sp + .5);
          ${depth ? 'vec3 fw = uSun; float gone = 0.;' : 'vec3 fw = normalize(cameraPosition - mid); float gone = step(camD, uNear);'}
          vec3 rt = normalize(vec3(fw.z, 0., -fw.x) + vec3(1e-5,0.,0.)), up = cross(fw, rt);
          float flip = fract(r*17.3) < .5 ? -1. : 1., yaw = sp < 5.5 ? step(.5, fract(r*23.9)) : 0., half_ = uHalf[k];
          float row = clamp(floor(asin(clamp(fw.y, 0., 1.)) / 1.5707963 * ${PITCHES - 1}. + .2 + .6*fract(r*41.3)), 0., ${PITCHES - 1}.);
          vec4 bx = uBox[int(uFirst[k] + yaw + .5)*${PITCHES} + int(row + .5)]; vec2 q = vec2(position.x*flip, -position.y)*.5+.5, cel = mix(bx.xy, bx.zw, q), at = vec2((cel.x*2.-1.)*flip, 1.-cel.y*2.);
          vAt = vec2((uFirst[k]+yaw+cel.x)/${COLS}., (row+cel.y)/${PITCHES}.);
          vRt = rt*flip; vUpv = up; vFw = fw;
          vec3 wp = mid + (rt*at.x*widthOf(sp, r, dense)*${depth ? '1.32' : `(sp > 5.5 ? 1. : pow(${THIN}, -.36))`} + up*at.y) * hgt * half_ * (1.-gone); ${depth ? 'wp -= uSun * hgt * (sp > 5.5 ? .05 : .16);' : 'wp += fw * hgt * .34 * fw.y; // seen from above the crown is near the top, clear of the slope'}
          vWp = wp;
          ${depth ? '' : `// constant or nearly so across a tree: leaf tone, and haze as clear * colour + haze
          vTone = 5.55 * leafTone(aTint.rgb, r, uPalm, smoothstep(500., 3500., camD)); vHaze = goaHaze(vec3(0.), wp); vClear = goaHaze(vec3(1.), wp) - vHaze;`}
          vec3 transformed = wp - modelMatrix[3].xyz;`);
      if (!depth) s.vertexShader = lift(s.vertexShader, 'size * (sp > 5.5 ? .2 : .62)');
      const cut = /* glsl */ `vec4 imp = texture2D(uAtlas, vAt);
        { vec2 px = fwidth(vAt) * vec2(${COLS * 256}., ${PITCHES * 256}.); float lod = clamp(log2(max(max(px.x, px.y), 1.)), 0., 4.99); int i0 = int(lod); if (imp.a < mix(uCut[i0], uCut[i0+1], fract(lod))) discard; }`;
      s.fragmentShader = `varying vec2 vAt; varying vec3 vRt, vUpv, vFw, vWp; ${depth ? '' : 'varying vec3 vTone, vHaze, vClear; uniform vec3 uSun;'} uniform sampler2D uAtlas, uLit; uniform float uCut[6];\n` + (depth ? '' : LIGHT) + (depth ? swap(s.fragmentShader, '#include <alphatest_fragment>', cut) : s.fragmentShader);
      if (depth) return;
      s.fragmentShader = relight(swap(s.fragmentShader, '#include <map_fragment>', `${cut}
        vec4 li = texture2D(uLit, vAt); vec3 ld = li.rgb*2.-1.; vec2 cl = crownLight(vRt*ld.x + vUpv*ld.y + vFw*ld.z, li.a, vec3(0.,1.,0.)); const float leafy = 1.;
        diffuseColor.rgb = imp.rgb * vTone;`), 'vFw', 'gl_FragColor.rgb * vClear + vHaze');
    };
    // shadowSide: three derives the caster's side from the colour material, and these cards face the sun
    const color = new THREE.MeshLambertMaterial({ shadowSide: THREE.DoubleSide }), depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    color.onBeforeCompile = (s) => patch(s, false); depth.onBeforeCompile = (s) => patch(s, true);
    color.customProgramCacheKey = () => 'imp2'; depth.customProgramCacheKey = () => 'impd2';
    return { color, depth };
  }

  private closeMaterial(): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, U, this.uni);
      s.vertexShader = 'attribute vec3 aTex; attribute vec4 aLight, aTint; varying vec3 vTex, vWp, vDir, vLoc; varying float vOpen; varying vec4 vTint; uniform float uTime; uniform vec3 uSun;\n' + lift(swap(swap(s.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
        { float ph = instanceMatrix[3].x*.11 + instanceMatrix[3].z*.07, k = position.y*position.y, fl = aTex.z == 1. ? 0. : 1.; transformed.x += sin(uTime*1.2+ph)*.007*k + sin(uTime*3.1+ph+position.z*19.)*.0025*fl; transformed.z += cos(uTime*1.0+ph)*.006*k + sin(uTime*3.6+position.x*23.)*.0025*fl; }`),
        '#include <project_vertex>', '#include <project_vertex>\n vTex = aTex; vTint = aTint; vLoc = position*vec3(1., length(instanceMatrix[1].xyz), 1.); vWp = (modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz; vDir = normalize(mat3(instanceMatrix)*aLight.xyz + 1e-6)*length(aLight.xyz); vOpen = aLight.w;'), 'length(instanceMatrix[1].xyz) * .62');
      s.fragmentShader = 'varying vec3 vTex, vWp, vDir, vLoc; varying float vOpen; varying vec4 vTint; uniform sampler2D uNearTex;\n' + HAZE_PARS + LEAF + LIGHT + relight(swap(s.fragmentShader, '#include <map_fragment>', /* glsl */ `
        float bark = step(.5, vTex.z) * step(vTex.z, 1.5), frond = step(1.5, vTex.z), leafy = 1. - bark; vec4 t; vec3 fv = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), fn = (vec4(fv, 0.) * viewMatrix).xyz, ld = vDir; // from view space: world coordinates are too large for fine derivatives
        if (bark > .5) { vec2 q = vec2(abs(fn.x) > abs(fn.z) ? vWp.z : vWp.x, vLoc.y) * vec2(.5, .33), g = q*.25; t = textureGrad(uNearTex, vTex.xy + (.02 + .96*fract(q))*.25, dFdx(g), dFdy(g)); ld = mix(vDir, fn*(dot(fn, cameraPosition - vWp) < 0. ? -1. : 1.)*vOpen*.5, .6); }
        else { t = texture2D(uNearTex, vTex.xy); if (t.a < mix(1.02, .42, frond > .5 ? 1. : smoothstep(.10, .34, abs(dot(fv, normalize(vViewPosition)))) * smoothstep(3., 8., length(vViewPosition)))) discard; }
        vec2 cl = crownLight(ld, vOpen, vec3(0.,1.,0.)); float cr = floor(vTint.a*255.+.5); cr = (cr - 128.*step(127.5, cr))/127.;
        diffuseColor.rgb = t.rgb * 5.55 * leafTone(vTint.rgb, cr, frond, 0.);`), 'normalize(cameraPosition - vWp)', 'goaHaze(gl_FragColor.rgb, vWp)');
    };
    m.customProgramCacheKey = () => 'closetree2';
    return m;
  }

  /** Refill the detailed trees around the camera whenever it has moved a few metres. */
  update(cam: THREE.Vector3, version: number, visible: boolean, groves: () => Iterable<{ pos: Int16Array; tint: Uint8Array; n: number; ox: number; oy: number; oz: number; palm: boolean }>): void {
    this.near.visible = visible = visible && this.nearSets.length > 0; if (!visible) { this.nearR.value = 0; this.gx = 1e9; return; }
    if (version === this.ver && Math.hypot(cam.x - this.gx, cam.y - this.gy, cam.z - this.gz) < 3) return;
    this.gx = cam.x; this.gy = cam.y; this.gz = cam.z; this.ver = version;
    const found: Array<[number, number, number, number, number, number, number, boolean]> = [], R2 = NEAR_M * NEAR_M;
    for (const g of groves()) for (let i = 0; i < g.n; i++) {
      const x = g.pos[i * 4] * 0.02 + g.ox - cam.x, z = g.pos[i * 4 + 2] * 0.02 + g.oz - cam.z, y = g.pos[i * 4 + 1] * 0.02 + g.oy - cam.y, d = x * x + y * y + z * z;
      if (d < R2) found.push([d, x + cam.x, y + cam.y, z + cam.z, g.pos[i * 4 + 3] * 0.01, g.tint[i * 4 + 3], (g.tint[i * 4] << 16) | (g.tint[i * 4 + 1] << 8) | g.tint[i * 4 + 2], g.palm]);
    }
    found.sort((a, b) => a[0] - b[0]);
    const count = new Array(SPECIES).fill(0); let limit = NEAR_M; const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0, 1, 0), s = V(1, 1, 1), p = V(0, 0, 0);
    for (const t of found) {
      const sp = speciesOf(t[4], t[5], t[7]);
      if (count[sp] >= MAX_NEAR) { limit = Math.sqrt(t[0]) - 0.01; break; }
      const h = t[4] * tallOf(sp, t[5]), w = h * widthOf(sp, t[5]); q.setFromAxisAngle(up, split(t[5])[0] * 37.7); M.compose(p.set(t[1], t[2], t[3]), q, s.set(w, h, w));
      const n = this.nearSets[sp], k = count[sp]++, a = n.tint.array as Uint8Array; n.mesh.setMatrixAt(k, M); a[k * 4] = t[6] >> 16; a[k * 4 + 1] = (t[6] >> 8) & 255; a[k * 4 + 2] = t[6] & 255; a[k * 4 + 3] = t[5];
    }
    this.nearR.value = limit;
    this.nearSets.forEach((n, i) => { n.mesh.count = count[i]; n.mesh.instanceMatrix.needsUpdate = true; n.tint.needsUpdate = true; });
  }
  dispose(): void {
    this.dead = true; this.quad.dispose(); this.nearMat.dispose(); for (const u of [this.uni.uAtlas, this.uni.uLit, this.uni.uNearTex]) u.value?.dispose();
    for (const m of [this.mats.leaf, this.mats.palm]) { m.color.dispose(); m.depth.dispose(); } for (const n of this.nearSets) { n.mesh.geometry.dispose(); n.mesh.dispose(); }
  }
}
