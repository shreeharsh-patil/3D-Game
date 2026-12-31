// Flora baker, browser half. Renders scanned trees into impostor cells: albedo + alpha, and directional light visibility.
// Driven by 04_flora.mjs, which calls window.bake(...) and saves the pixels it returns.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { palm } from './04_palm.js';

const R = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true }); R.autoClear = false;
document.body.appendChild(R.domElement);
const loader = new GLTFLoader(), V = (x, y, z) => new THREE.Vector3(x, y, z);

const cache = new Map();
async function gltf(id) { if (!cache.has(id)) cache.set(id, loader.loadAsync(`/__raw/${id}/${id}.gltf`).then((g) => { g.scene.updateMatrixWorld(true); return g.scene; })); return cache.get(id); }
const eachV = (root, st, f) => { const p = V(0, 0, 0); root.updateMatrixWorld(true); root.traverse((o) => { if (!o.isMesh) return; const a = o.geometry.attributes.position, k = Math.max(1, Math.floor(a.count / st)); for (let i = 0; i < a.count; i += k) f(p.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld), o); }); };
/** One scan as a unit tree: foot at the origin, 1 high. sink = share of the height (rock, roots) pushed under the ground. */
async function part(q) {
  const inner = new THREE.Group(), out = new THREE.Group(); out.add(inner);
  if (q.palm) inner.add(await palm(q.palm));
  else (await gltf(q.id)).traverse((o) => {
    if (!o.isMesh || (q.node && !new RegExp(q.node).test(o.name)) || (q.mat && !new RegExp(q.mat).test(o.material.name))) return;
    const m = new THREE.Mesh(o.geometry, o.material); m.name = o.name; m.applyMatrix4(o.matrixWorld); inner.add(m);
  });
  inner.updateMatrixWorld(true);
  // measured on the whole scan, so that a crown taken without its trunk still lines up with it
  let all = inner; if (q.mat) { all = new THREE.Group(); (await gltf(q.id)).traverse((o) => { if (o.isMesh && (!q.node || new RegExp(q.node).test(o.name))) { const m = new THREE.Mesh(o.geometry, o.material); m.applyMatrix4(o.matrixWorld); all.add(m); } }); all.updateMatrixWorld(true); }
  const b = new THREE.Box3(); eachV(all, 6e4, (p) => b.expandByPoint(p)); const h = b.max.y - b.min.y, y0 = b.min.y + h * (q.sink ?? 0);
  const foot = V(0, 0, 0); let n = 0; eachV(all, 6e4, (p) => { if (p.y > y0 && p.y < y0 + h * 0.08) { foot.add(p); n++; } }); foot.divideScalar(n || 1);
  const c = b.getCenter(V(0, 0, 0)), f = q.centre ?? 0.75; inner.position.set(-(foot.x * (1 - f) + c.x * f), -y0, -(foot.z * (1 - f) + c.z * f));
  const k = (q.s ?? 1) / (b.max.y - y0); out.scale.set(k * (q.w ?? 1), k, k * (q.w ?? 1)); out.rotation.y = q.ry ?? 0; out.position.set(...(q.at ?? [0, 0, 0])); return out;
}
export async function load(spec) {
  const pivot = new THREE.Group(), root = new THREE.Group(); pivot.add(root);
  for (const q of spec.parts ?? [spec]) root.add(await part(q));
  pivot.updateMatrixWorld(true); const b = new THREE.Box3(); eachV(pivot, 6e4, (p) => b.expandByPoint(p));
  const k = 1 / b.max.y; root.scale.setScalar(k); if (spec.wide) { root.scale.x *= spec.wide; root.scale.z *= spec.wide; } pivot.updateMatrixWorld(true);
  let tris = 0; const names = new Set(), bb = new THREE.Box3(); eachV(pivot, 6e4, (p) => bb.expandByPoint(p));
  pivot.traverse((o) => { if (o.isMesh) { tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; names.add(o.material.name); } });
  return { pivot, info: [...names], tris, size: bb.max.toArray().concat(bb.min.toArray()).map((x) => +x.toFixed(3)) };
}

const VS = `varying vec2 vU; varying vec3 vN, vW, vC; varying float vK;
#ifdef VCOL
 attribute vec3 color;
#endif
uniform mat4 uL; varying vec4 vL; void main(){ vU = uv; vC = vec3(1.);
#ifdef VCOL
 vC = color;
#endif
 vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; vN = normalize(mat3(modelMatrix)*normal); vL = uL*w; gl_Position = projectionMatrix*viewMatrix*w; }`;
const HEAD = `varying vec2 vU; varying vec3 vN, vW, vC; varying vec4 vL; uniform sampler2D uMap; uniform float uCut, uAlpha; uniform vec4 uBall;\n// clumps end raggedly, not on a circle\nbool torn(vec3 w){ vec3 d = w - uBall.xyz, q = normalize(d + 1e-6)*2.6 + uBall.xyz*37.; float n = sin(q.x*1.9+q.y)*sin(q.y*2.3+q.z*1.1)*sin(q.z*1.7+q.x*1.3); return length(d) > uBall.w*clamp(.76 + .62*n + .1*sin(q.x*7.)*sin(q.y*8.), .38, 1.); }\n`;
const mats = (o, kind, uni) => {
  const m = o.material, key = 'bk_' + kind; if (o.userData[key]) return o.userData[key];
  const leaf = m.alphaTest > 0 || m.transparent || /leaf|leaves|frond|twig|branch(es)?$|flower/i.test(m.name) && !/trunk|bark/i.test(m.name);
  const fs = kind === 'albedo' ? HEAD + `void main(){ vec4 t = texture2D(uMap, vU); if (t.a < uCut || (uCut > 0. && max(t.r, max(t.g, t.b)) < .006) || vW.y < -.004 || (uBall.w > 0. && torn(vW))) discard; gl_FragColor = vec4(pow(t.rgb*pow(vC, vec3(2.2)), vec3(1./2.2)), 1.); }`
    : kind === 'wood' ? HEAD + `void main(){ vec4 t = texture2D(uMap, vU); if (t.a < uCut || (uCut > 0. && max(t.r, max(t.g, t.b)) < .006) || vW.y < -.004 || (uBall.w > 0. && torn(vW))) discard; gl_FragColor = vec4(vec3(1.-uAlpha), 1.); }`
    : kind === 'depth' ? HEAD + `void main(){ vec4 t = texture2D(uMap, vU); if (t.a < uCut || (uCut > 0. && max(t.r, max(t.g, t.b)) < .006) || vW.y < -.004 || (uBall.w > 0. && torn(vW))) discard; gl_FragColor = vec4(1.); }`
    : HEAD + `uniform sampler2D uSh; uniform vec3 uDir; uniform float uTx, uW; uniform mat3 uView;
      void main(){ vec4 t = texture2D(uMap, vU); if (t.a < uCut || (uCut > 0. && max(t.r, max(t.g, t.b)) < .006) || vW.y < -.004 || (uBall.w > 0. && torn(vW))) discard;
        vec3 q = vL.xyz/vL.w*.5+.5; float s = 0.; for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) s += step(q.z - .0035, texture2D(uSh, q.xy + vec2(x,y)*uTx).r); s /= 9.;
        vec3 n = gl_FrontFacing ? vN : -vN; float c = dot(normalize(n), uDir);
        // leaves scatter light through, wood does not
        float f = uAlpha > .5 ? mix(.55, 1., abs(c)) * (c > 0. ? 1. : .72) : max(c, 0.);
        float vis = s*f; vec3 d = uView*uDir; gl_FragColor = vec4(d*vis, vis) * uW; }`;
  const map = m.map; const mt = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: VS, fragmentShader: fs, defines: o.geometry.attributes.color ? { VCOL: 1 } : {}, uniforms: { uMap: { value: map }, uCut: { value: leaf ? 0.4 : 0 }, uAlpha: { value: leaf ? 1 : 0 }, ...uni } });
  if (kind === 'vis') { mt.blending = THREE.CustomBlending; mt.blendSrc = mt.blendDst = THREE.OneFactor; mt.blendEquation = THREE.AddEquation; mt.depthFunc = THREE.EqualDepth; mt.depthWrite = false; }
  return (o.userData[key] = mt);
};
const use = (root, kind, uni) => root.traverse((o) => { if (o.isMesh) { o.userData.src ??= o.material; o.material = o.userData.src; const m = mats(o, kind, uni); o.material = m; } });
const restore = (root) => root.traverse((o) => { if (o.isMesh && o.userData.src) o.material = o.userData.src; });

const BALL = new THREE.Vector4(0, 0, 0, 0);
const DIRS = 56, dirs = Array.from({ length: DIRS }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / DIRS, a = i * 2.39996, r = Math.sqrt(1 - y * y); return V(Math.cos(a) * r, y, Math.sin(a) * r); }).filter((d) => d.y > -0.35);
let SH = null; const SN = 1536;
/** One view: returns {albedo, vis} render targets of px x px. vis = first-order harmonics of light visibility in view space. */
function shoot(root, cam, px, out) {
  const scene = new THREE.Scene(); scene.add(root);
  const u = { uBall: { value: BALL }, uSh: { value: null }, uDir: { value: V(0, 1, 0) }, uTx: { value: 1 / SN }, uW: { value: 1 }, uView: { value: new THREE.Matrix3() }, uL: { value: new THREE.Matrix4() } };
  root.userData.u ??= u; const U = root.userData.u;
  cam.updateMatrixWorld(true); U.uView.value.setFromMatrix4(cam.matrixWorldInverse);
  SH ??= new THREE.WebGLRenderTarget(SN, SN, { depthTexture: new THREE.DepthTexture(SN, SN, THREE.UnsignedIntType), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  R.setClearColor(0, 0);
  use(root, 'albedo', U); R.setRenderTarget(out.albedo); R.clear(); R.render(scene, cam);
  use(root, 'wood', U); R.setRenderTarget(out.wood); R.clear(); R.render(scene, cam);
  use(root, 'depth', U); R.setRenderTarget(out.vis); R.clear(); R.render(scene, cam); R.clearColor();
  for (const d of dirs) {
    const l = new THREE.OrthographicCamera(-1.05, 1.05, 1.05, -1.05, 0.1, 8); l.position.set(0, 0.5, 0).addScaledVector(d, 4); l.up.set(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0); l.lookAt(0, 0.5, 0); l.updateMatrixWorld(true);
    use(root, 'depth', U); R.setRenderTarget(SH); R.clear(); R.render(scene, l);
    U.uSh.value = SH.depthTexture; U.uDir.value.copy(d); U.uW.value = 1 / dirs.length; U.uL.value.multiplyMatrices(l.projectionMatrix, l.matrixWorldInverse);
    use(root, 'vis', U); R.setRenderTarget(out.vis); R.render(scene, cam);
  }
  restore(root); R.setRenderTarget(null);
}
const target = (px, type) => new THREE.WebGLRenderTarget(px, px, { type, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, generateMipmaps: false });
const b64 = (a) => { let s = ''; const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
/** Average k x k samples; colour is weighted by coverage. */
function read(t, px, k) {
  const n = px * k, half = t.albedo.texture.type, A = new Uint8Array(n * n * 4), W = new Uint8Array(n * n * 4), S = new Float32Array(n * n * 4);
  R.readRenderTargetPixels(t.albedo, 0, 0, n, n, A); R.readRenderTargetPixels(t.wood, 0, 0, n, n, W); R.readRenderTargetPixels(t.vis, 0, 0, n, n, S); void half;
  const c = new Float32Array(px * px * 5), v = new Float32Array(px * px * 4);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    let a = 0, r = 0, g = 0, b = 0, w = 0, s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const q = ((y * k + j) * n + x * k + i) * 4; if (A[q + 3] > 0) { a++; r += (A[q] / 255) ** 2; g += (A[q + 1] / 255) ** 2; b += (A[q + 2] / 255) ** 2; w += W[q] / 255; s0 += S[q]; s1 += S[q + 1]; s2 += S[q + 2]; s3 += S[q + 3]; } }
    const o = (px - 1 - y) * px + x, d = a || 1; c[o * 5] = Math.sqrt(r / d); c[o * 5 + 1] = Math.sqrt(g / d); c[o * 5 + 2] = Math.sqrt(b / d); c[o * 5 + 3] = a / (k * k); c[o * 5 + 4] = w / d; v[o * 4] = s0 / d; v[o * 4 + 1] = s1 / d; v[o * 4 + 2] = s2 / d; v[o * 4 + 3] = s3 / d;
  }
  return { c: b64(c), v: b64(v) };
}
let cur = null, T = null;
window.open_ = async (spec) => { cur = await load(spec); return { info: cur.info, tris: cur.tris, size: cur.size }; };
/** View cell: elevation e, yaw y, half extent, pixels, supersampling. */
window.cell = (y, e, half, px, k) => {
  const n = px * k; if (!T || T.n !== n) { T = { n, albedo: target(n, THREE.UnsignedByteType), wood: target(n, THREE.UnsignedByteType), vis: target(n, THREE.FloatType) }; }
  cur.pivot.rotation.y = y; const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 10);
  cam.position.set(0, 0.5 + Math.sin(e) * 4, Math.cos(e) * 4); cam.up.set(0, Math.cos(e), -Math.sin(e)); cam.lookAt(0, 0.5, 0);
  shoot(cur.pivot, cam, n, T); return read(T, px, k);
};

/** A foliage clump cut out of the crown (sphere at c, radius r), seen along dir: texture for the near trees' cards. */
window.clump = (c, r, dir, px, k) => {
  const n = px * k; if (!T || T.n !== n) T = { n, albedo: target(n, THREE.UnsignedByteType), wood: target(n, THREE.UnsignedByteType), vis: target(n, THREE.FloatType) };
  cur.pivot.rotation.y = 0; BALL.set(...c, r); const cam = new THREE.OrthographicCamera(-r, r, r, -r, 0.1, 10), d = V(...dir).normalize(); cam.position.set(...c).addScaledVector(d, 4); cam.lookAt(...c);
  shoot(cur.pivot, cam, n, T); BALL.w = 0; return read(T, px, k);
};
/** Any view of a stand-alone model (used for the flat palm frond). */
window.flat = (halfW, halfH, w, h, k) => {
  T = null; const mk = (type) => new THREE.WebGLRenderTarget(w * k, h * k, { type, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), t = mk(THREE.UnsignedByteType), cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 20), sc = new THREE.Scene(); sc.add(cur.pivot);
  cam.position.set(0, 8, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
  use(cur.pivot, 'albedo', (cur.pivot.userData.u ??= { uBall: { value: BALL } })); R.setClearColor(0, 0); R.setRenderTarget(t); R.clear(); R.render(sc, cam); restore(cur.pivot);
  const A = new Uint8Array(w * k * h * k * 4); R.readRenderTargetPixels(t, 0, 0, w * k, h * k, A); R.setRenderTarget(null); t.dispose(); return b64(A);
};
window.openFrond = async (dead) => { const { frond } = await import('./04_palm.js'); const pivot = new THREE.Group(); pivot.add(frond(dead)); pivot.updateMatrixWorld(true); cur = { pivot }; };
const isLeaf = (m) => m.alphaTest > 0 || m.transparent || (/leaf|leaves/i.test(m.name) && !/trunk|bark/i.test(m.name));
/** k-means over leaf positions: centres, spread and share of the leaves in each. */
window.clusters = (K, seed = 5) => {
  cur.pivot.rotation.y = 0; cur.pivot.updateMatrixWorld(true); const P = []; eachV(cur.pivot, 5e4, (p, o) => { if (isLeaf(o.userData.src ?? o.material) && p.y > 0.03) P.push([p.x, p.y, p.z]); });
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; const C = [P[(rnd() * P.length) | 0].slice()];
  const best = new Float32Array(P.length).fill(1e9); while (C.length < K) { const l = C[C.length - 1]; let sum = 0; for (let i = 0; i < P.length; i++) { const d = (P[i][0] - l[0]) ** 2 + (P[i][1] - l[1]) ** 2 + (P[i][2] - l[2]) ** 2; if (d < best[i]) best[i] = d; sum += best[i]; } let t = rnd() * sum, i = 0; while (i < P.length - 1 && (t -= best[i]) > 0) i++; C.push(P[i].slice()); }
  const own = new Uint16Array(P.length); let acc;
  for (let it = 0; it < 7; it++) { acc = C.map(() => [0, 0, 0, 0, 0]); for (let i = 0; i < P.length; i++) { let b = 1e9, w = 0; for (let j = 0; j < K; j++) { const d = (P[i][0] - C[j][0]) ** 2 + (P[i][1] - C[j][1]) ** 2 + (P[i][2] - C[j][2]) ** 2; if (d < b) { b = d; w = j; } } own[i] = w; const a = acc[w]; a[0] += P[i][0]; a[1] += P[i][1]; a[2] += P[i][2]; a[3]++; a[4] += b; } C.forEach((c, j) => { const a = acc[j]; if (a[3]) { c[0] = a[0] / a[3]; c[1] = a[1] / a[3]; c[2] = a[2] / a[3]; } }); }
  return C.map((c, j) => [...c, Math.sqrt(acc[j][4] / Math.max(1, acc[j][3])), acc[j][3] / P.length]);
};
/** Merge vertices that share a cell of a 1/g grid; breaks topology, which thin limbs do not mind. */
function snap(idx, p, g) { const m = new Map(), f = (i) => { const k = `${Math.round(p[i * 3] * g)},${Math.round(p[i * 3 + 1] * g * 0.5)},${Math.round(p[i * 3 + 2] * g)}`; if (!m.has(k)) m.set(k, i); return m.get(k); }, o = []; for (let t = 0; t < idx.length; t += 3) { const a = f(idx[t]), b = f(idx[t + 1]), c = f(idx[t + 2]); if (a !== b && b !== c && a !== c) o.push(a, b, c); } return Uint32Array.from(o); }
/** Trunk and main limbs, simplified. */
window.trunk = async (tris, match) => {
  const { MeshoptSimplifier: S } = await import('meshoptimizer'); await S.ready; cur.pivot.rotation.y = 0; cur.pivot.updateMatrixWorld(true); const re = new RegExp(match, 'i'), out = [];
  const list = []; cur.pivot.traverse((o) => { const m = o.isMesh && (o.userData.src ?? o.material); if (m && !isLeaf(m) && re.test(m.name)) list.push([o, m]); });
  for (const [o, m] of list) {
    const g = o.geometry, A = g.attributes.position, N = A.count, p = new Float32Array(N * 3), v = V(0, 0, 0); for (let i = 0; i < N; i++) { v.fromBufferAttribute(A, i).applyMatrix4(o.matrixWorld); p.set([v.x, v.y, v.z], i * 3); }
    let idx = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: N }, (_, i) => i); const want = Math.floor(tris / list.length) * 3;
    const key = new Map(), remap = new Uint32Array(N); for (let i = 0; i < N; i++) { const s = `${Math.round(p[i * 3] * 2e4)},${Math.round(p[i * 3 + 1] * 2e4)},${Math.round(p[i * 3 + 2] * 2e4)}`; if (!key.has(s)) key.set(s, i); remap[i] = key.get(s); } idx = idx.map((i) => remap[i]);
    if (idx.length > want) [idx] = S.simplify(idx, p, 3, want, 1, []); for (let g = 400; idx.length > want * 1.35 && g > 20; g *= 0.85) idx = snap(idx, p, g);
    const use = new Map(), op = [], oi = []; for (let t = 0; t < idx.length; t += 3) { const y = [0, 1, 2].map((k) => p[idx[t + k] * 3 + 1]); if (Math.max(...y) < -0.01) continue; for (let k = 0; k < 3; k++) { const i = idx[t + k]; if (!use.has(i)) { use.set(i, op.length / 3); op.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); } oi.push(use.get(i)); } }
    out.push({ name: m.name, p: op.map((x) => +x.toFixed(4)), i: oi });
  }
  return out;
};
/** Trunk line and frond spines of the palm, in tree units. */
window.palmBones = () => {
  let g = null; cur.pivot.rotation.y = 0; cur.pivot.updateMatrixWorld(true); cur.pivot.traverse((o) => { if (o.userData.palm) g = o; });
  const d = g.userData.palm, f = (v) => v.clone().applyMatrix4(g.matrixWorld).toArray().map((x) => +x.toFixed(4));
  return { trunk: d.trunk.map(f), heart: f(d.heart), fronds: d.bones.map((b) => ({ p: b.p.map(f), dead: b.dead, old: +b.old.toFixed(3), twist: +b.twist.toFixed(3) })) };
};
window.ready = true;
