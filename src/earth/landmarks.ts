import * as THREE from 'three';
import type { Earth, Frame, KeepOut, Layer } from './engine';
import { lerp, toLocal, toLonLat } from './geo';
import { simplify } from './lod';
import { NOISE, addHaze } from './materials';
import { U } from './sky';

/** Bridges built by hand here; structures.ts leaves these OSM ways out. */
export const BRIDGE_IDS: number[] = [
  1009939435, 1235818132, 837098406, 658699077, 759634255, 1009939434, 85192605, 156468722, 812658835, 1381299847, 1178275425, 1381299855,
];

type Source = 'monument' | 'hero';
/** Position and size of a piece of an old model, in the model's own axes. */
interface Piece { x: number; z: number; w: number; h: number; d: number }
/** One use of a model: where its pivot goes (x, z in the map frame) and the compass heading of its +Z side. */
interface Part { at: [number, number]; pivot?: [number, number]; head: number; scale?: number; sink?: number; pick?: (p: Piece) => boolean }
interface Def { name: string; src: Source; node: string; lon: number; lat: number; keep: number; parts: Part[]; houses?: number[][] }
const small = (p: Piece) => Math.max(p.w, p.d) < 38;
/** Models are set on the footprints seen in the aerial photo and OpenStreetMap, not on their old guesses. */
const DEFS: Def[] = [
  { name: 'Our Lady of the Immaculate Conception Church', src: 'monument', node: 'immaculate-conception-panaji', lon: 73.829736, lat: 15.498545, keep: 30, parts: [{ at: [-719, 384], head: 270 }] },
  { name: 'Aguada lighthouses', src: 'monument', node: 'fort-aguada', lon: 73.773932, lat: 15.492416, keep: 0, parts: [{ at: [-6699, 1066], head: 0, pick: (p) => p.h > 11 && (Math.hypot(p.x - 7.3, p.z + 32.6) < 4 || Math.hypot(p.x + 147, p.z + 46.6) < 6) }] },
  { name: 'Basilica of Bom Jesus', src: 'monument', node: 'basilica-bom-jesus', lon: 73.911308, lat: 15.500697, keep: 34, parts: [{ at: [8059, 121], pivot: [0, 2], head: 284, scale: 0.86 }],
    // professed house and cloister: x, z, length, depth, height, turn (degrees)
    houses: [[8002, 131, 62, 13, 9, 13], [7967, 142, 13, 38, 9, 20], [8032, 164, 13, 30, 9, 14], [8042, 172, 46, 12, 9, 14], [8066, 152, 12, 34, 9, 14], [8078, 164, 11, 42, 6, 26]] },
  { name: 'Se Cathedral', src: 'monument', node: 'se-cathedral', lon: 73.912195, lat: 15.503761, keep: 44, parts: [{ at: [8125, -202], pivot: [0, -1], head: 71, scale: 1.05, sink: 1 }] },
  { name: 'Arch of the Viceroys', src: 'hero', node: 'hero-arch-of-viceroys', lon: 73.91362, lat: 15.505773, keep: 13, parts: [{ at: [8276, -421], head: 15, scale: 0.75, pick: (p) => p.w < 20 }] },
  { name: 'Church of St. Cajetan', src: 'hero', node: 'hero-st-cajetan', lon: 73.915207, lat: 15.505623, keep: 28, parts: [{ at: [8446, -405], head: 255 }] },
  { name: 'Shri Mangueshi Temple', src: 'hero', node: 'hero-mangueshi-temple', lon: 73.96635, lat: 15.44485, keep: 24, parts: [
    { at: [13932, 6348], pivot: [4.5, 9], head: 72, scale: 1.15, sink: 1.7, pick: (p) => small(p) && Math.abs(p.x - 4.5) < 12 && p.z > -9 && p.z < 30 },
    { at: [13962, 6330], pivot: [11.5, -12.5], head: 72, sink: 1.7, pick: (p) => Math.hypot(p.x - 11.5, p.z + 12.5) < 2 && p.h > 10 }] },
  { name: 'Shri Shanta Durga Temple', src: 'hero', node: 'hero-shanta-durga-temple', lon: 73.98549, lat: 15.39615, keep: 24, parts: [
    { at: [15960, 11783], pivot: [0, 6], head: 84, scale: 1.25, sink: 1.5, pick: (p) => small(p) && Math.abs(p.x) < 6 && p.z > -9 },
    { at: [15942, 11796], pivot: [-9.5, -13.5], head: 84, sink: 1.5, pick: (p) => Math.hypot(p.x + 9.5, p.z + 13.5) < 2 && p.h > 10 }] },
  { name: 'Safa Shahouri Mosque', src: 'hero', node: 'hero-safa-mosque', lon: 74.00005, lat: 15.40645, keep: 11, parts: [{ at: [17527, 10603], pivot: [-8.5, -9], head: 93, scale: 0.7, sink: 1, pick: (p) => small(p) && p.x < 3 && p.z < 0 && p.h < 11.9 }] },
  { name: 'Holy Spirit Church, Margao', src: 'hero', node: 'hero-holy-spirit-margao', lon: 73.95915, lat: 15.28175, keep: 26, parts: [{ at: [13152, 24492], pivot: [0, -6], head: 270, scale: 0.95, sink: 0.9, pick: (p) => p.z < 15 && p.w < 40 }] },
  { name: 'Chapel of St. Sebastian', src: 'hero', node: 'hero-st-sebastian-chapel', lon: 73.83075, lat: 15.49619, keep: 11, parts: [{ at: [-617, 647.5], pivot: [0, -2], head: 270, sink: 0.4, pick: (p) => p.w < 15 }] },
];
const BRIDGES = [
  { name: 'Atal Setu', x: 60, z: -300, r: 2500, box: [-800, -2200, 1200, 1500] },
  { name: 'New Zuari Bridge', x: 7300, z: 9900, r: 3600, box: [6200, 8200, 10200, 13800] },
];

/** Fort walls as mapped in OpenStreetMap: height, then half-metre steps (dx, dz) from the frame origin. */
const FORTS: Array<{ name: string; x: number; z: number; r: number; walls: Array<[number, number[]]> }> = [
  { name: 'Fort Aguada', x: -6681, z: 1118, r: 207, walls: [[5.5, [-13311,2225,-22,-41,-12,5,-53,-133,16,-6,-16,-57,-50,30,8,17,-121,42,-3,-10,17,-8,0,-10,-67,11,28,53,18,-5,15,79,-16,0,0,48]], [5.5, [-13569,2240,33,-2,1,8,34,2,43,8,44,43,35,5,0,11,9,1,1,-2,7,0,0,-53,6,-3,8,18,25,-10,-12,-32,7,-3,169,69,0,2,15,7,7,-3,-1,-5,-16,-9,-3,5,-166,-68,12,-4]], [4, [-13361,2244,-7,-20,16,-7,-2,-5,6,-5,-50,-124,-6,2,-15,-39,-131,43,-5,21,28,127,31,4,44,9,42,44,36,4,0,12,8,1,-1,-64,6,-3]], [4, [-13311,2225,24,-6,-60,-108,-29,-165,-132,79,-150,11,65,129,-1,77,25,-2]], [3.5, [-13069,2528,-45,-57,-30,-162]], [3.5, [-13362,2314,12,3,37,138,-11,3,2,49,30,-8,6,24]]] },
  { name: 'Lower Aguada Fort', x: -7497, z: 438, r: 189, walls: [[5, [-14982,900,-41,51,-23,23,-14,4,-11,0,-163,-47,-19,-10,-66,48,-13,-10,-7,3,-8,6,-7,14,12,16,11,3,23,-16,-5,-8,60,-44,182,55,15,2,17,-7,17,-16,76,-93,15,-7,113,-33,182,-45,-18,-17,-287,83,-9,-6,-21,-23,-31,-36,3,-14,-6,-15,-10,-7,-11,0,-12,5,-5,6,-4,10,1,9,5,9,6,6,14,4,8,-3,54,57,2,8,-25,35]]] },
  { name: 'Reis Magos Fort', x: -2927, z: 613, r: 91, walls: [[7.5, [-5978,1186,25,-20,15,8,36,-43,-5,-11,19,-29,10,30,-8,8,50,75,8,-4,8,14,55,57,8,-12,24,19,-14,23,-7,-3,-34,47,-59,7,1,8,-26,2,0,-16,10,-1,6,-103,-24,-3,1,-11,-99,-42]]] },
  { name: 'Cabo de Rama Fort', x: 8900, z: 46037, r: 409, walls: [[4.5, [17372,92020,-35,-7,-9,-5,-10,7,7,10,8,22,43,18,7,88,-35,75,-103,32,-59,50,-13,27,17,41,-5,10,24,16,33,66,55,60,-8,14,3,7,18,1,1,12,5,6,10,-2,27,27,106,2,8,5,6,-3,-1,-10,9,-15,77,-19,27,-21,54,-16,21,8,166,-112,122,-18,53,-42,-9,-81,25,-27,112,-38,26,9,24,25,1,10,6,9,11,-1,3,-8,-2,-11,20,-12,39,-41,27,-15,8,0,3,-6,19,-2,15,-6,24,9,19,20,41,18,-1,9,8,8,6,-6,2,-9,-3,-9,4,-9,-149,-397,-55,-115,9,-15,-6,-11,-15,3,-9,12,-37,-19,-57,-39,-8,-22,2,-15,-14,-8,-12,7,2,15,-39,6,-67,19,-60,-28,-7,-6,-5,-15,-2,-14,-13,9,-12,17,-103,49,-46,54,-46,58,-177,122,-64,87,-13,55,-54,21]]] },
  { name: 'Chapora Fort', x: -10757, z: -11559, r: 178, walls: [[5, [-21513,-22920,-20,-21,-104,-21,-12,14]], [5, [-21256,-23070,12,38,-58,19,-31,48,-9,28,-35,-6,-18,-23,-77,6,-6,25,-35,15]], [5, [-21564,-23306,6,-6,11,-4,9,0,18,8,9,19,291,9,2,108,-43,86,5,16]], [5, [-21649,-22948,-128,-54,-6,2,-12,-6,-8,-6,-6,-10,-2,-10,2,-10,5,-7,8,-6,21,-6,156,-112,51,-112,4,-21]]] },
  { name: 'Corjuem Fort', x: 6038, z: -10547, r: 55, walls: [[5, [12071,-21015,17,-24,-7,-9,39,-33,8,8,27,-12,-20,-18,-11,7,-34,-45,8,-9,-11,-24,-16,19,5,12,-45,33,-7,-7,-26,14,21,15,8,-6,37,43,-8,8,15,28]]] },
  { name: 'Alorna Fort', x: 7394, z: -22055, r: 111, walls: [[4.5, [14745,-44269,15,-7,175,66,3,49,-31,22,-64,174,-13,21,-153,-82,-37,-43,38,-92,67,-108]]] },
];

/** Generated houses and trees stay clear of these: x, z, radius. */
export const KEEP_OUT: KeepOut[] = DEFS.filter((d) => d.keep).map((d) => [...d.parts[0].at, d.keep] as KeepOut);
// forts mapped as solid blocks: only that one block goes
for (const [x, z] of [[-2926, 622], [-2928, 619], [6038, -10546], [-7491, 434], [-6724, 1081], [-10737, -11556], [7403, -22058], [8033, 141], [13120, 24488], [8119, -198], [15958, 11785], [13927, 6347]]) KEEP_OUT.push([x, z, 9]);

type Std = THREE.MeshStandardMaterial;
interface Site { name: string; x: number; z: number; r: number; reach: number; state: 0 | 1 | 2; group: THREE.Group | null; load: () => Promise<THREE.Group | null> }

/** The photo textures are dark on average; lift them so that the material colour is what one sees. */
const GAIN: Record<string, [number, number, number]> = { concrete: [2.9, 3.2, 4.5], laterite: [1.65, 2, 2.3], terracotta: [1.35, 1.75, 2.1], wood: [1.8, 1.8, 1.9] };
/** Years of monsoon: blotches everywhere, streaks down walls, and fired clay or laterite kept earthy instead of orange. */
const WEATHER = /* glsl */ `
  { vec3 c = diffuseColor.rgb * uGain.rgb; float r = min(c.r, .30 + (c.r - .30) * .35);
    c = mix(c, vec3(r, max(min(c.g, r), r * .44), max(min(c.b, r), r * .29)), uGain.w);
    float side_ = vWp.x * .7 + vWp.z * .7, broad = texture2D(uNoise, vec2(side_, vWp.y + vWp.x * .3) * (.11 / 32.)).r, streak = texture2D(uNoise, vec2(side_ * 1.6, vWp.y * .12) / 32.).g, fine = texture2D(uNoise, (vWp.xz + vWp.y * .7) * (1.3 / 32.)).b;
    float old_ = .5 * broad + .3 * streak + .2 * fine;
    diffuseColor.rgb = c * mix(1.08, .74, smoothstep(.38, .68, old_)) * mix(vec3(1.), vec3(.97, 1., .92), broad * .5); }`;
/** Source material -> the lighter Lambert one that is drawn, so that landmarks share the look of the city around them. */
const prepared = new Map<THREE.Material, THREE.Material>();
function sync(a: Std, b: THREE.MeshLambertMaterial): void {
  b.color.copy(a.color); b.emissive.copy(a.emissive); b.emissiveIntensity = a.emissiveIntensity; b.opacity = a.opacity;
  if (b.map !== a.map || b.normalMap !== a.normalMap || b.emissiveMap !== a.emissiveMap) { b.map = a.map; b.normalMap = a.normalMap; b.emissiveMap = a.emissiveMap; b.needsUpdate = true; }
}
function prepare(m: THREE.Material): THREE.Material {
  const old = prepared.get(m); if (old) return old;
  const s = m as Std; let out: THREE.Material = m;
  if (s.isMeshStandardMaterial) {
    const dark = { 0x3c4147: 0x6e6a64, 0x676d75: 0x8b877f }[s.color.getHex()]; if (dark) s.color.setHex(dark);
    const l = new THREE.MeshLambertMaterial({ side: s.side, transparent: s.transparent, depthWrite: s.depthWrite, alphaTest: s.alphaTest, vertexColors: s.vertexColors, polygonOffset: s.polygonOffset, polygonOffsetFactor: s.polygonOffsetFactor, polygonOffsetUnits: s.polygonOffsetUnits, normalScale: s.normalScale.clone() }); sync(s, l); out = l;
  }
  prepared.set(m, out);
  if ((m as THREE.ShaderMaterial).isShaderMaterial) return out;
  const gain = (out.userData.gain = { value: new THREE.Vector4(1, 1, 1, 0) });
  // standard shaders open with #define, which has to start on its own line
  out.onBeforeCompile = (q) => { q.uniforms.uGain = gain; q.uniforms.uNoise = NOISE; q.fragmentShader = `uniform vec4 uGain; uniform sampler2D uNoise;\n${q.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
${WEATHER}`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .74, .46) * uNight * .32;')}`; }; // floodlit at night, as the real ones are
  addHaze(out); out.customProgramCacheKey = () => 'landmark'; out.needsUpdate = true; return out;
}
function balance(): void {
  for (const [a, m] of prepared) {
    if (a !== m) sync(a as Std, m as THREE.MeshLambertMaterial);
    const src = ((m as THREE.MeshLambertMaterial).map?.image as HTMLImageElement | undefined)?.src; if (m.userData.src === src) continue; m.userData.src = src; const k = Object.keys(GAIN).find((q) => src?.includes(`/${q}_`)); (m.userData.gain?.value as THREE.Vector4 | undefined)?.set(...(k ? GAIN[k] : [1, 1, 1] as [number, number, number]), k === 'terracotta' ? 1 : k === 'laterite' ? 0.8 : 0);
  }
}
/** Flatten a model into one mesh per material, in world axes around an origin. */
function bake(src: THREE.Object3D, origin: THREE.Vector3, skip: (o: THREE.Object3D) => boolean): THREE.Group {
  const out = new THREE.Group(), sets = new Map<string, { mat: THREE.Material; cast: boolean; pos: number[]; nor: number[]; uv: number[]; idx: number[] }>();
  const v = new THREE.Vector3(), nm = new THREE.Matrix3(), im = new THREE.Matrix4(), w = new THREE.Matrix4();
  const add = (g: THREE.BufferGeometry, mat: THREE.Material, mw: THREE.Matrix4, start: number, count: number, cast: boolean) => {
    const k = `${mat.uuid}${cast}`; let s = sets.get(k); if (!s) { sets.set(k, (s = { mat: prepare(mat), cast, pos: [], nor: [], uv: [], idx: [] })); }
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, base = s.pos.length / 3, flip = mw.determinant() < 0; nm.getNormalMatrix(mw);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(mw).sub(origin); s.pos.push(v.x, v.y, v.z); v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); s.nor.push(v.x, v.y, v.z); s.uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
    }
    const total = g.index ? g.index.count : p.count, end = Math.min(total, start + count);
    for (let i = start; i + 2 < end; i += 3) { const a = g.index ? g.index.getX(i) : i, b = g.index ? g.index.getX(i + 1) : i + 1, c = g.index ? g.index.getX(i + 2) : i + 2; if (flip) s.idx.push(base + a, base + c, base + b); else s.idx.push(base + a, base + b, base + c); }
  };
  const visit = (o: THREE.Object3D) => {
    if (skip(o)) return;
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      const mats = Array.isArray(m.material) ? m.material : [m.material], groups = Array.isArray(m.material) ? m.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }], inst = m as THREE.InstancedMesh;
      for (const g of groups) {
        const mat = mats[g.materialIndex ?? 0]; if (!mat) continue;
        const cast = !mat.transparent && !(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial;
        if (inst.isInstancedMesh) for (let i = 0; i < inst.count; i++) { inst.getMatrixAt(i, im); add(m.geometry, mat, w.multiplyMatrices(m.matrixWorld, im), g.start, g.count, cast); }
        else add(m.geometry, mat, m.matrixWorld, g.start, g.count, cast);
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(src);
  for (const s of sets.values()) {
    if (!s.idx.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(s.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2)); g.setIndex(s.idx);
    const m = new THREE.Mesh(g, s.mat); m.castShadow = s.cast; m.receiveShadow = true; out.add(m);
    // simplified twin for further off, unless that would wipe out something thin such as stay cables
    const tris = s.idx.length / 3; if (tris < 1500) continue;
    const f = simplify(g, 0.35), left = f.index!.count / 3; if (left > tris * 0.75 || left < tris * 0.12) { f.dispose(); continue; }
    const q = new THREE.Mesh(f, s.mat); q.castShadow = s.cast; q.receiveShadow = true; q.visible = false; q.name = 'far'; m.name = 'near'; out.add(q);
  }
  out.position.copy(origin); return out;
}

/** Plain two-storey laterite wings under hipped tile roofs. */
function houses(list: number[][], hf: Earth['hf'], ox: number, oz: number, wall: THREE.Material, tile: THREE.Material): THREE.Group {
  const root = new THREE.Group(), glass = new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.5 });
  for (const [x, z, l, w, h, turn] of list) {
    const g = new THREE.Group(), y = hf.at(x, z), box = new THREE.BoxGeometry(l, h + 3, w), uv = box.attributes.uv, n = box.attributes.normal, L = l / 2 + 0.7, W = w / 2 + 0.7, along = l > w, r = Math.min(L, W), top = h + r * 0.62;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * (Math.abs(n.getX(i)) > 0.5 ? w : l)) / 2.6, (uv.getY(i) * (h + 3)) / 2.6);
    const b = new THREE.Mesh(box, wall); b.position.y = (h - 3) / 2; g.add(b);
    const A = along ? [-L + r, 0] : [0, -W + r], B = along ? [L - r, 0] : [0, W - r], c = [[-L, -W], [L, -W], [L, W], [-L, W]], faces = along ? [[c[1], c[0], A, B], [c[2], c[1], B, B], [c[3], c[2], B, A], [c[0], c[3], A, A]] : [[c[1], c[0], A, A], [c[2], c[1], A, B], [c[3], c[2], B, B], [c[0], c[3], B, A]];
    const pos: number[] = [], tuv: number[] = []; for (const [p, q, s, t] of faces) { const e = Math.hypot(q[0] - p[0], q[1] - p[1]) / 3, v = r / 2.4; for (const [k, hh, a, bb] of [[p, h - 0.2, 0, 0], [q, h - 0.2, e, 0], [s, top, e * 0.75, v], [p, h - 0.2, 0, 0], [s, top, e * 0.75, v], [t, top, e * 0.25, v]] as Array<[number[], number, number, number]>) { pos.push(k[0], hh, k[1]); tuv.push(a, bb); } }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(tuv, 2)); rg.computeVertexNormals(); g.add(new THREE.Mesh(rg, tile));
    const N = Math.floor(Math.max(l, w) / 4), win = new THREE.BoxGeometry(along ? 1.2 : 0.12, 2, along ? 0.12 : 1.2); for (let i = 0; i < N; i++) for (const s of [-1, 1]) for (const fy of [2, 6]) { if (fy + 1.5 > h) continue; const o = ((i + 0.5) / N - 0.5) * Math.max(l, w), m = new THREE.Mesh(win, glass); m.position.set(along ? o : (s * w) / 2, fy, along ? (s * w) / 2 : o); if (!along) m.position.x = (s * l) / 2; g.add(m); }
    g.position.set(x, y, z); g.rotation.y = (-turn * Math.PI) / 180; root.add(g);
  }
  root.updateMatrixWorld(true); return bake(root, new THREE.Vector3(ox, 0, oz), () => false);
}

/** Laterite curtain walls that follow the ground, with battlements and sentry boxes at the sharp corners. */
function fortWalls(earth: Earth, f: (typeof FORTS)[number], stone: THREE.Material, lime: THREE.Material): THREE.Group {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [], out = new THREE.Group(), T = 1, posts: Array<[number, number, number]> = [];
  const quad = (p: number[][], n: [number, number, number], u: number[][]) => { const b = pos.length / 3; for (let i = 0; i < 4; i++) { pos.push(p[i][0] - f.x, p[i][1], p[i][2] - f.z); nor.push(...n); uv.push(u[i][0] / 2.6, u[i][1] / 2.6); } idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  for (const [h, d] of f.walls) {
    const P: Array<[number, number]> = []; let x = 0, z = 0; for (let i = 0; i < d.length; i += 2) { x += d[i]; z += d[i + 1]; P.push([x / 2, z / 2]); }
    const pts: Array<[number, number, number]> = []; let s = 0;
    for (let i = 0; i + 1 < P.length; i++) { const [ax, az] = P[i], [bx, bz] = P[i + 1], l = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(l / 5)); for (let k = 0; k < n; k++) pts.push([lerp(ax, bx, k / n), lerp(az, bz, k / n), s + (l * k) / n]); s += l; }
    pts.push([...P[P.length - 1], s]);
    const g = pts.map(([a, b]) => earth.hf.at(a, b)), top = g.map((_, i) => { let t = 0, w = 0; for (let k = -4; k <= 4; k++) if (g[i + k] !== undefined) { t += g[i + k]; w++; } return Math.max(t / w + h, g[i] + h * 0.7); });
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az, s0] = pts[i], [bx, bz, s1] = pts[i + 1], l = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / l, tz = (bz - az) / l, rx = -tz, rz = tx, ex = i ? 0 : -T * 0.5;
      for (const q of [1, -1]) {
        const a = [ax + rx * T * q + tx * ex, az + rz * T * q + tz * ex], b = [bx + rx * T * q, bz + rz * T * q], lo = [Math.min(g[i], g[i + 1]) - 2.5, 0]; const A = [a[0] + rx * q * 0.5, lo[0], a[1] + rz * q * 0.5], B = [b[0] + rx * q * 0.5, lo[0], b[1] + rz * q * 0.5], C = [b[0], top[i + 1], b[1]], D = [a[0], top[i], a[1]];
        const w = [[s0, lo[0]], [s1, lo[0]], [s1, top[i + 1]], [s0, top[i]]]; if (q > 0) quad([B, A, D, C], [rx, 0.08, rz], [w[1], w[0], w[3], w[2]]); else quad([A, B, C, D], [-rx, 0.08, -rz], w);
      }
      quad([[ax - rx * T, top[i], az - rz * T], [bx - rx * T, top[i + 1], bz - rz * T], [bx + rx * T, top[i + 1], bz + rz * T], [ax + rx * T, top[i], az + rz * T]], [0, 1, 0], [[s0, 0], [s1, 0], [s1, 2 * T], [s0, 2 * T]]);
      const n = Math.max(1, Math.round(l / 2.5)); for (let k = 0; k < n; k++) for (const q of [1, -1]) {
        if (q < 0 && h < 5) continue; const c = (k + 0.5) / n, y = lerp(top[i], top[i + 1], c), mx = lerp(ax, bx, c) + rx * q * 0.75, mz = lerp(az, bz, c) + rz * q * 0.75, H = q > 0 ? 0.95 : 0.6, W = q > 0 ? 0.75 : l / n / 2, V = 0.25;
        const c4 = [[-W, -V], [W, -V], [W, V], [-W, V]].map(([a, b]) => [mx + tx * a + rx * b, mz + tz * a + rz * b]);
        for (let e = 0; e < 4; e++) { const p = c4[e], r = c4[(e + 1) % 4], ny = [[-rx, -rz], [tx, tz], [rx, rz], [-tx, -tz]][e]; quad([[p[0], y - 0.1, p[1]], [r[0], y - 0.1, r[1]], [r[0], y + H, r[1]], [p[0], y + H, p[1]]], [ny[0], 0, ny[1]], [[0, 0], [1.5, 0], [1.5, 1], [0, 1]]); }
        quad(c4.map((p) => [p[0], y + H, p[1]]), [0, 1, 0], [[0, 0], [1.5, 0], [1.5, 0.5], [0, 0.5]]);
      }
    }
    if (h >= 5) for (let i = 1; i + 1 < P.length; i++) { const a = Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]), b = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]), t = Math.abs(((b - a + 9.4248) % 6.2832) - 3.1416), long = Math.min(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]), Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1])); if (t > 1.15 && long > 6 && !posts.some((q) => Math.hypot(q[0] - P[i][0], q[1] - P[i][1]) < 22)) posts.push([P[i][0], P[i][1], earth.hf.at(P[i][0], P[i][1]) + h]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = new THREE.Mesh(g, stone); m.castShadow = m.receiveShadow = true; out.add(m);
  if (posts.length) { const box = new THREE.Group(), body = new THREE.CylinderGeometry(1.15, 1.25, 3.4, 10), dome = new THREE.SphereGeometry(1.3, 10, 5, 0, 6.2832, 0, 1.5708); for (const [x, z, y] of posts) { const a = new THREE.Mesh(body, lime), b = new THREE.Mesh(dome, lime); a.position.set(x, y + 1.2, z); b.position.set(x, y + 2.9, z); box.add(a, b); } box.updateMatrixWorld(true); const q = bake(box, new THREE.Vector3(f.x, 0, f.z), () => false); for (const c of [...q.children]) out.add(c); }
  out.position.set(f.x, 0, f.z); return out;
}

/** Dudhsagar: white water on the real cliff, traced from the aerial photo (x, z, width around the anchor). */
const FALLS = [[69, -403, 3], [32, -358, 4], [15, -307, 5], [12, -226, 6], [5, -165, 8], [15, -130, 11], [12, -94, 9], [35, -59, 9], [58, -37, 10], [62, 8, 10], [45, 48, 9], [-10, 78, 11], [-22, 123, 9], [-32, 158, 8], [-30, 238, 7]];
function falls(earth: Earth, ox: number, oz: number): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(FALLS.map(([x, z, w]) => new THREE.Vector3(x, w, z))), N = 180, C = 4, pos: number[] = [], uv: number[] = [], idx: number[] = []; let s = 0, last: THREE.Vector3 | null = null;
  for (let i = 0; i <= N; i++) {
    const p = curve.getPoint(i / N), t = curve.getTangent(i / N), l = Math.hypot(t.x, t.z) || 1, y0 = earth.hf.at(ox + p.x, oz + p.z), q = new THREE.Vector3(p.x, y0, p.z); if (last) s += q.distanceTo(last); last = q;
    for (let c = 0; c <= C; c++) { const u = c / C - 0.5, x = p.x - (t.z / l) * u * p.y * 2, z = p.z + (t.x / l) * u * p.y * 2; pos.push(x, Math.max(earth.hf.at(ox + x, oz + z), y0 - 1) + 1.2 - Math.abs(u) * 1.4, z); uv.push(u * 2, s); }
    if (i) for (let c = 0; c < C; c++) { const a = (i - 1) * (C + 1) + c, b = a + C + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }); Object.assign(m, { defines: { USE_UV: '' } });
  m.onBeforeCompile = (q) => { q.fragmentShader = `\nfloat fH(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }\nfloat fN(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(fH(i),fH(i+vec2(1,0)),f.x),mix(fH(i+vec2(0,1)),fH(i+vec2(1,1)),f.x),f.y); }\n${q.fragmentShader.replace('#include <map_fragment>', 'float fl = fN(vec2(vUv.x*5., vUv.y*.16 - uTime*1.6))*.6 + fN(vec2(vUv.x*11., vUv.y*.5 - uTime*3.4))*.4; diffuseColor.rgb = mix(vec3(.62,.72,.76), vec3(.95), fl); diffuseColor.a = smoothstep(.2,.55, fl + .35 - abs(vUv.x)*.75) * .94;')}`; };
  addHaze(m); m.customProgramCacheKey = () => 'falls'; const o = new THREE.Mesh(g, m); o.position.set(ox, 0, oz); return o;
}

/** Hand-modelled churches, forts, temples and the two great bridges, loaded when the camera comes near. */
export class Landmarks implements Layer {
  readonly group = new THREE.Group();
  private sites: Site[] = [];
  private wrap = new THREE.Group();
  private monuments: Promise<Awaited<ReturnType<typeof import('../game/goaMonuments3D')['loadGoaMonuments3D']>>> | null = null;
  private heroes: Promise<Awaited<ReturnType<typeof import('../game/goaHeroPlaces3D')['loadGoaHeroPlaces3D']>>> | null = null;
  private bridges: Promise<Awaited<ReturnType<typeof import('../game/goaLandmarks3D')['loadGoaLandmarks3D']>>> | null = null;
  private deck: ((lat: number, lon: number) => number | null) | null = null;
  private spans: THREE.Object3D | null = null;
  private tick: Array<(t: number, tod: 'night' | 'noon' | 'sunset') => void> = [];
  private busy = false; private at = -1; private dead = false;

  constructor(private earth: Earth) {
    this.group.name = 'landmarks'; this.wrap.scale.z = -1; this.wrap.updateMatrixWorld(); earth.scene.add(this.group);
    for (const d of DEFS) { const [x, z] = d.parts[0].at; this.sites.push({ name: d.name, x, z, r: d.keep || 80, reach: 5200, state: 0, group: null, load: () => this.place(d, x, z) }); }
    for (const q of FORTS) this.sites.push({ name: q.name, x: q.x, z: q.z, r: q.r, reach: 5200, state: 0, group: null, load: async () => { await earth.hf.ensure(q.x - q.r, q.z - q.r, q.x + q.r, q.z + q.r); return fortWalls(earth, q, this.stone(), this.lime); } });
    const w = toLocal(74.3143, 15.3144); this.sites.push({ name: 'Dudhsagar Falls', x: w.x, z: w.z, r: 350, reach: 9000, state: 0, group: null, load: async () => { await earth.hf.ensure(w.x - 500, w.z - 600, w.x + 500, w.z + 600); const g = new THREE.Group(); g.add(falls(earth, w.x, w.z)); return g; } });
    for (const b of BRIDGES) this.sites.push({ name: b.name, x: b.x, z: b.z, r: b.r, reach: 9000, state: 0, group: null, load: () => this.bridge(b.box) });
  }
  private lime = new THREE.MeshStandardMaterial({ color: 0xf2ece0, roughness: 0.85 });
  private rock: Std | null = null;
  private stone(): Std {
    if (this.rock) return this.rock;
    const m = (this.rock = new THREE.MeshStandardMaterial({ color: 0xe2b8a2, roughness: 0.95 })), l = new THREE.TextureLoader(), t = l.load('/textures/laterite_diff.jpg'), n = l.load('/textures/laterite_nor.jpg');
    t.colorSpace = THREE.SRGBColorSpace; for (const q of [t, n]) { q.wrapS = q.wrapT = THREE.RepeatWrapping; q.anisotropy = 4; } m.map = t; m.normalMap = n; prepare(m); return m;
  }
  private roof: Std | null = null;
  private tiles(): Std {
    if (this.roof) return this.roof;
    const m = (this.roof = new THREE.MeshStandardMaterial({ color: 0xd08a68, roughness: 0.9 })), t = new THREE.TextureLoader().load('/textures/terracotta_diff.jpg'); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; m.map = t; prepare(m); return m;
  }
  private elev = (lat: number, lon: number): number => { const p = toLocal(lon, lat); return this.earth.hf.at(p.x, p.z); };

  private async place(d: Def, x: number, z: number): Promise<THREE.Group | null> {
    await this.earth.hf.ensure(x - 400, z - 400, x + 400, z + 400);
    let node: THREE.Object3D | undefined;
    if (d.src === 'monument') {
      this.monuments ??= import('../game/goaMonuments3D').then((m) => m.loadGoaMonuments3D(DEFS.filter((q) => q.src === 'monument').map((q) => ({ name: q.name, kind: '', lat: q.lat, lon: q.lon, x: 0, z: 0 })), this.elev)).then((c) => { this.wrap.add(c.group); this.tick.push((t, tod) => c.update(t, tod, 0, 0, 0)); return c; });
      node = (await this.monuments).group.children.find((c) => c.name === d.node);
    } else {
      this.heroes ??= import('../game/goaHeroPlaces3D').then((m) => m.loadGoaHeroPlaces3D(this.elev)).then((c) => { this.wrap.add(c.group); this.tick.push((t, tod) => c.update(t, tod, 0, 0, 0, true)); return c; });
      const c = await this.heroes; for (let i = 0; i < 8 && !node; i++) { c.update(0, 'noon', d.lat, d.lon, 17, true); node = c.group.children.find((q) => q.name === d.node); }
    }
    if (!node) throw new Error(`${d.name}: model missing`);
    const hf = this.earth.hf, home = node.parent!, out = new THREE.Group(), box = new THREE.Box3(), c = new THREE.Vector3(), z3 = new THREE.Vector3(); out.position.set(x, 0, z);
    // measure the pieces in the model's own axes
    home.remove(node); node.position.set(0, 0, 0); node.rotation.set(0, 0, 0); node.updateMatrixWorld(true);
    const pieces = new Map<THREE.Object3D, Piece>(); for (const o of node.children) { box.setFromObject(o); box.getCenter(c); box.getSize(z3); pieces.set(o, { x: c.x, z: c.z, w: z3.x, h: z3.y, d: z3.z }); }
    home.add(node);
    for (const p of d.parts) {
      const [X, Z] = p.at, k = p.scale ?? 1, a = p.head * (Math.PI / 180), [px, pz] = p.pivot ?? [0, 0], R = Math.max(5, d.keep * 0.45); let sum = 0, lo = 1e9;
      for (let i = 0; i < 12; i++) { const h = hf.at(X + Math.cos(i * 0.5236) * R, Z + Math.sin(i * 0.5236) * R); sum += h / 12; lo = Math.min(lo, h); }
      node.rotation.y = a; node.scale.setScalar(k);
      // the parent mirrors z, so the model lives in x east, z north
      node.position.set(X - (px * Math.cos(a) + pz * Math.sin(a)) * k, lerp(lo, sum, 0.7) - (p.sink ?? 0), -Z - (-px * Math.sin(a) + pz * Math.cos(a)) * k); this.wrap.updateMatrixWorld(true);
      const g = bake(node, new THREE.Vector3(x, 0, z), (o) => /beam|flag|palm/.test(o.name) || (!!p.pick && o.parent === node && !p.pick(pieces.get(o)!))); for (const m of [...g.children]) out.add(m);
    }
    if (d.houses) { for (const m of [...houses(d.houses, hf, x, z, this.stone(), this.tiles()).children]) out.add(m); }
    node.removeFromParent(); return out;
  }
  private async bridge(box: number[]): Promise<THREE.Group | null> {
    for (const b of BRIDGES) await this.earth.hf.ensure(b.box[0], b.box[1], b.box[2], b.box[3]);
    this.bridges ??= import('../game/goaLandmarks3D').then((m) => m.loadGoaLandmarks3D([], this.elev)).then((c) => { this.deck = c.sampleBridgeDeckHeight; this.tick.push((t, tod) => c.update(t, tod)); this.wrap.add((this.spans = c.scene.children[0])); return c; });
    await this.bridges;
    return this.cut(box);
  }
  /** Keep only what stands inside one of the two crossings. */
  private cut(box: number[]): THREE.Group {
    const src = this.spans!, origin = new THREE.Vector3((box[0] + box[2]) / 2, 0, (box[1] + box[3]) / 2);
    src.updateMatrixWorld(true);
    const im = new THREE.Matrix4(), v = new THREE.Vector3(), inside = (p: THREE.Vector3) => p.x > box[0] && p.x < box[2] && -p.z > box[1] && -p.z < box[3];
    const picked = new THREE.Group();
    for (const c of [...src.children]) {
      if (c.name === 'atal-setu-3d' || c.name === 'new-zuari-3d' || c.name.startsWith('bridge-') && c.name !== 'bridge-kerb-stripes' && c.name !== 'bridges-instanced-details') {
        const b = new THREE.Box3().setFromObject(c).getCenter(v); b.z = -b.z; const id = Number(c.name.slice(7)); if (inside(b) && (Number.isNaN(id) || BRIDGE_IDS.includes(id))) picked.add(c);
      } else if (c.name === 'bridges-instanced-details') for (const o of c.children) {
        const i = o as THREE.InstancedMesh; if (!i.isInstancedMesh || (i.material as THREE.ShaderMaterial).isShaderMaterial || (i.material as THREE.Material).transparent) continue;
        const keep: THREE.Matrix4[] = []; for (let k = 0; k < i.count; k++) { i.getMatrixAt(k, im); if (inside(v.setFromMatrixPosition(im))) keep.push(im.clone()); }
        const q = new THREE.InstancedMesh(i.geometry, i.material, keep.length); keep.forEach((m, k) => q.setMatrixAt(k, m)); picked.add(q);
      }
    }
    this.wrap.add(picked); picked.updateMatrixWorld(true); const g = bake(picked, origin, () => false); this.wrap.remove(picked); return g;
  }

  /** Deck height of the hand-built bridges, or null. */
  deckAt(x: number, z: number): number | null { if (!this.deck) return null; const p = toLonLat(x, z); return this.deck(p.lat, p.lon); }

  update(f: Frame): void {
    const p = f.cam.position; let next: Site | null = null, best = Infinity;
    for (const s of this.sites) { const d = Math.hypot(Math.max(0, Math.hypot(p.x - s.x, p.z - s.z) - s.r), f.agl); if (s.group) { s.group.visible = d < s.reach * 1.25; const off = d > 700; for (const m of s.group.children) if (m.name === 'far') m.visible = off; else if (m.name === 'near') m.visible = !off; } else if (s.state === 0 && d < s.reach && d < best) { best = d; next = s; } }
    if (Math.abs(f.time - this.at) > 0.5) { this.at = f.time; const n = U.uNight.value, tod = n > 0.6 ? 'night' : n > 0.15 ? 'sunset' : 'noon'; for (const t of this.tick) t(f.time, tod); balance(); }
    if (!next || this.busy) return;
    const s = next; this.busy = true; s.state = 1;
    s.load().then((g) => { s.state = 2; if (!g || this.dead) return; g.name = s.name; s.group = g; this.group.add(g); this.earth.city.version++; }).catch((e) => { s.state = 2; console.warn('Landmark', s.name, e); }).finally(() => { this.busy = false; });
  }
  dispose(): void {
    this.dead = true; prepared.clear(); this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); this.group.removeFromParent();
    for (const p of [this.monuments, this.heroes, this.bridges]) void p?.then((c) => c.dispose()).catch(() => {});
  }
}
