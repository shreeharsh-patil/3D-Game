// Coconut palm, modelled leaflet by leaflet for the offline baker (no CC0 scan of one was found). Bark is a scanned texture.
import * as THREE from 'three';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rng = (s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
class B { p = []; n = []; u = []; c = []; i = [];
  v(p, n, u, w, c) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, w); this.c.push(...c); return this.p.length / 3 - 1; }
  geo() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i); return g; }
}
function tube(b, pts, rad, seg, col, uvK = 1) {
  let prev = -1, along = 0;
  pts.forEach((p, k) => {
    const d = (pts[k + 1] ?? p).clone().sub(pts[k - 1] ?? p).normalize(), x = V(0.31, 0.1, 0.95).cross(d).normalize(), y = d.clone().cross(x), r = rad(k / (pts.length - 1)); if (k) along += p.distanceTo(pts[k - 1]);
    const s0 = b.p.length / 3; for (let s = 0; s <= seg; s++) { const a = (s / seg) * Math.PI * 2, n = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(y, Math.sin(a)); b.v(p.clone().addScaledVector(n, r), n, s / seg, along * uvK, col(k / (pts.length - 1))); }
    if (prev >= 0) for (let s = 0; s < seg; s++) b.i.push(prev + s, prev + s + 1, s0 + s, prev + s + 1, s0 + s + 1, s0 + s); prev = s0;
  });
}
/** Heights in metres; the baker rescales to 1. */
export async function palm({ seed = 7, h = 15, lean = 1.5, fronds = 27, dead = 5 }) {
  const r = rng(seed), wood = new B(), leaf = new B(), g = new THREE.Group();
  const at = (t) => V(lean * (1.5 * t * t - 0.5 * t * t * t) - lean * 0.45, t * h * 0.80, lean * 0.25 * Math.sin(t * 2.6));
  const pts = Array.from({ length: 46 }, (_, i) => at(i / 45));
  tube(wood, pts, (t) => 0.125 + 0.13 * Math.exp(-t * 22) - 0.035 * t + 0.008 * Math.sin(t * 260), 14, (t) => mix([0.86, 0.82, 0.76], [0.72, 0.66, 0.58], t), 0.55);
  const top = at(1);
  // crown shaft of old leaf bases and brown fibre
  tube(wood, [0, 0.12, 0.3, 0.55, 0.8, 1.0].map((y) => top.clone().add(V(0, y - 0.2, 0))), (t) => [0.12, 0.21, 0.25, 0.21, 0.13, 0.03][Math.round(t * 5)], 12, () => [0.62, 0.48, 0.32], 1);
  const heart = top.clone().add(V(0, 0.35, 0)), total = fronds + dead, bones = [];
  for (let f = 0; f < total; f++) {
    const old = f / (fronds - 1), isDead = f >= fronds, a = f * 2.39996 + (r() - 0.5) * 0.5;
    let el = isDead ? -0.75 - r() * 0.55 : 1.36 - old * 1.75 + (r() - 0.5) * 0.3; const L = (isDead ? 3.6 : 5.5 - 1.6 * Math.max(0, 0.14 - old) / 0.14) * (0.88 + r() * 0.24), N = 34, droop = (isDead ? 0.75 : 1.15 + old * 0.75) * (0.8 + r() * 0.45), twist = (r() - 0.5) * 1.1;
    const dir = V(Math.cos(a), 0, Math.sin(a)), sw = V(-Math.sin(a), 0, Math.cos(a)).multiplyScalar((r() - 0.5) * 0.35), spine = []; let p = heart.clone().addScaledVector(dir, 0.1);
    for (let k = 0; k <= N; k++) { spine.push(p.clone()); const t = k / N; p.addScaledVector(dir.clone().addScaledVector(sw, t).normalize(), (Math.cos(el) * L) / N); p.y += (Math.sin(el) * L) / N; el -= (droop / N) * (0.35 + 1.5 * t); }
    bones.push({ p: [0, 5, 11, 17, 23, 29, N].map((k) => spine[k].clone()), dead: isDead ? 1 : 0, old: Math.min(1, old), twist }); // for the close-up version
    const age = isDead ? 1 : Math.max(0, old - 0.8) * 1.2 * r(), hue = r(), green = mix([0.105, 0.150, 0.036], [0.150, 0.180, 0.048], hue), young = mix(green, [0.235, 0.245, 0.075], Math.max(0, 0.16 - old) * 4), brown = mix([0.27, 0.185, 0.10], [0.36, 0.26, 0.15], r()), base = mix(young, brown, age);
    // stored as sRGB: the baker treats vertex colours like texture values
    const srgb = (c) => c.map((x) => Math.pow(x, 1 / 2.2)), rib = srgb(mix([0.30, 0.29, 0.10], brown, age));
    tube(leaf, spine, (t) => 0.042 * (1 - t * 0.86), 5, () => rib);
    const pairs = 92;
    for (let q = 0; q < pairs; q++) for (const s of [-1, 1]) {
      const t = 0.13 + 0.87 * ((q + r() * 0.7) / pairs), x = t * N, k = Math.min(N - 1, Math.floor(x)), o = spine[k].clone().lerp(spine[k + 1], x - k), tan = spine[k + 1].clone().sub(spine[k]).normalize();
      if (r() < (isDead ? 0.35 : 0.03 + old * 0.05)) continue;
      const side = V(-dir.z, 0, dir.x).multiplyScalar(s), nrm = side.clone().cross(tan).multiplyScalar(s).normalize(); side.applyAxisAngle(tan, twist * t); nrm.applyAxisAngle(tan, twist * t);
      const len = (0.30 + 0.85 * Math.sin(Math.min(1, t * 1.08 + 0.1) * Math.PI) ** 0.7) * (0.88 + r() * 0.24) * (isDead ? 0.75 : 1), W = 0.027 * (0.8 + r() * 0.4), out = side.clone().multiplyScalar(0.80).addScaledVector(tan, 0.45 + t * 0.35).addScaledVector(nrm, 0.18 - old * 0.15).normalize();
      const sag = (isDead ? 1.5 : 0.75 + old * 0.75) * (0.7 + r() * 0.6), c = srgb(mix(base, base.map((z) => z * 0.62), r() * 0.8)), SEG = 5; let v = o.clone(), pr = -1; const d = out.clone();
      const wd = tan.clone().addScaledVector(out, -tan.dot(out)).normalize().addScaledVector(nrm, (r() - 0.5) * 1.1).normalize();
      for (let j = 0; j <= SEG; j++) {
        const z = j / SEG, w = W * (z < 0.12 ? 0.55 + z * 3.7 : 1 - ((z - 0.12) / 0.88) ** 2.2), n = wd.clone().cross(d).normalize(), cc = mix(c, srgb(brown), Math.max(0, z - 0.8) * 1.6 * r()), i0 = leaf.v(v.clone().addScaledVector(wd, w), n, 0, z, cc); leaf.v(v.clone().addScaledVector(wd, -w), n, 1, z, cc);
        if (pr >= 0) leaf.i.push(pr, pr + 1, i0, pr + 1, i0 + 1, i0); pr = i0; v.addScaledVector(d, len / SEG); d.y -= (sag * (0.3 + z)) / SEG; d.normalize();
      }
    }
  }
  // bunches of nuts
  const nuts = new B(); const sph = new THREE.IcosahedronGeometry(1, 2);
  for (let q = 0; q < 26; q++) { const a = (q % 4) * 1.6 + r() * 0.7, R = 0.25 + r() * 0.26, o = heart.clone().add(V(Math.cos(a) * R, -0.32 - r() * 0.42, Math.sin(a) * R)), s = 0.115 + r() * 0.03, k0 = nuts.p.length / 3, P = sph.attributes.position, c = mix([0.36, 0.42, 0.16], [0.58, 0.45, 0.24], r()); for (let i = 0; i < P.count; i++) { const n = V(P.getX(i), P.getY(i), P.getZ(i)); nuts.v(o.clone().add(V(n.x * s, n.y * s * 1.25, n.z * s)), n, 0.5, 0.5, c); nuts.i.push(k0 + i); } }
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
  const bark = await new THREE.TextureLoader().loadAsync('/__raw/tex/palm_tree_bark.jpg'); bark.wrapS = bark.wrapT = THREE.RepeatWrapping; bark.repeat.set(1, 1); bark.anisotropy = 8;
  const mk = (b, map, name) => { const m = new THREE.MeshBasicMaterial({ map }); m.name = name; const o = new THREE.Mesh(b.geo(), m); o.name = name; g.add(o); };
  mk(wood, bark, 'bark'); mk(leaf, white, 'leaves'); mk(nuts, white, 'bark_nuts'); g.userData.palm = { trunk: Array.from({ length: 9 }, (_, i) => at(i / 8)), heart, bones }; return g;
}

/** One frond laid flat along +x (length 2, centred), for the close-up card texture. */
export function frond(dead) {
  const r = rng(dead ? 91 : 41), leaf = new B(), base = dead ? [0.31, 0.21, 0.12] : [0.125, 0.165, 0.042], srgb = (c) => c.map((x) => Math.pow(x, 1 / 2.2));
  tube(leaf, Array.from({ length: 24 }, (_, i) => V(-1 + (2 * i) / 23, 0.02, 0)), (t) => 0.014 * (1 - t * 0.85), 5, () => srgb(dead ? base : [0.30, 0.29, 0.10]));
  for (let q = 0; q < 96; q++) for (const s of [-1, 1]) {
    if (r() < (dead ? 0.3 : 0.05)) continue; const t = 0.1 + 0.9 * ((q + r() * 0.6) / 96), len = (0.10 + 0.27 * Math.sin(Math.min(1, t * 1.08 + 0.1) * Math.PI) ** 0.7) * (0.85 + r() * 0.3), W = 0.0095 * (0.8 + r() * 0.4), sh = 0.6 + r() * 0.6, c = srgb(base.map((z) => z * sh));
    const d = V(0.42 + t * 0.4 + (r() - 0.5) * 0.12, 0, s * 0.85).normalize(), w = V(-d.z, 0, d.x); let v = V(-1 + 2 * t, r() * 0.01, 0), pr = -1;
    for (let j = 0; j <= 4; j++) { const z = j / 4, k = W * (z < 0.1 ? 0.6 : 1 - z ** 2.4), i0 = leaf.v(v.clone().addScaledVector(w, k), V(0, 1, 0), 0, z, c); leaf.v(v.clone().addScaledVector(w, -k), V(0, 1, 0), 1, z, c); if (pr >= 0) leaf.i.push(pr, pr + 1, i0, pr + 1, i0 + 1, i0); pr = i0; v.addScaledVector(d, len / 4); d.x += 0.05; d.normalize(); }
  }
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true; const m = new THREE.MeshBasicMaterial({ map: white }); m.name = 'leaves'; return new THREE.Mesh(leaf.geo(), m);
}
