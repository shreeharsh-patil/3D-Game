import * as THREE from 'three';

/**
 * Cheap far version of a mesh: vertices are snapped to a grid and merged when they also share facing and paint,
 * and triangles that collapse are dropped. Good enough once a grid cell is about a pixel wide.
 */
export function simplify(g: THREE.BufferGeometry, cell: number): THREE.BufferGeometry {
  const names = Object.keys(g.attributes), p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color, ids = new Map<string, number>(), map = new Uint32Array(p.count), src: number[] = [];
  const q = (v: number) => Math.round(v / cell);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i)), face = ay >= ax && ay >= az ? (n.getY(i) > 0 ? 0 : 1) : ax >= az ? (n.getX(i) > 0 ? 2 : 3) : n.getZ(i) > 0 ? 4 : 5;
    const k = `${q(p.getX(i))},${q(p.getY(i))},${q(p.getZ(i))},${face},${c ? Math.round(c.getX(i) * 5) * 36 + Math.round(c.getY(i) * 5) * 6 + Math.round(c.getZ(i) * 5) : 0}`;
    let id = ids.get(k); if (id === undefined) { ids.set(k, (id = src.length)); src.push(i); } map[i] = id;
  }
  const cellOf = src.map((i) => `${q(p.getX(i))},${q(p.getY(i))},${q(p.getZ(i))}`), idx: number[] = [], seen = new Set<string>(), N = g.index ? g.index.count : p.count, at = (i: number) => map[g.index ? g.index.getX(i) : i];
  for (let i = 0; i + 2 < N; i += 3) {
    const a = at(i), b = at(i + 1), d = at(i + 2); if (cellOf[a] === cellOf[b] || cellOf[b] === cellOf[d] || cellOf[a] === cellOf[d]) continue;
    const k = a < b && a < d ? `${a},${b},${d}` : b < d ? `${b},${d},${a}` : `${d},${a},${b}`; if (seen.has(k)) continue; seen.add(k); idx.push(a, b, d);
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const s = g.attributes[name], arr = new Float32Array(src.length * s.itemSize);
    src.forEach((i, j) => { for (let k = 0; k < s.itemSize; k++) arr[j * s.itemSize + k] = name === 'position' ? q(s.getComponent(i, k)) * cell : s.getComponent(i, k); });
    out.setAttribute(name, new THREE.BufferAttribute(arr, s.itemSize));
  }
  out.setIndex(idx); return out;
}
