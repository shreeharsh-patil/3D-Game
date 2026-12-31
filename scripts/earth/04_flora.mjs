// Flora baker, driver half: renders the scanned trees in a headless browser and writes raw pixels for 04_flora.py.
//   node 04_flora.mjs <models dir> <work dir> [url of a running dev server that serves the models at /__raw]
// Models: Poly Haven glTF (1k) in <models dir>/<id>/<id>.gltf, bark in <models dir>/tex/palm_tree_bark.jpg. Needs `playwright`.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const [models, work, given] = process.argv.slice(2), root = path.resolve(import.meta.dirname, '../..');
if (!work) { console.error('usage: node 04_flora.mjs <models dir> <work dir> [server url]'); process.exit(1); }
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)('playwright');
let server = null, url = given;
if (!url) {
  const { createServer } = await import('vite'), base = path.resolve(models);
  const raw = { name: 'raw-models', configureServer(s) { s.middlewares.use('/__raw', (q, r) => { const f = path.join(base, path.normalize(decodeURIComponent(q.url.split('?')[0]))); if (!f.startsWith(base) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); } fs.createReadStream(f).pipe(r); }); } };
  server = await createServer({ configFile: false, root, cacheDir: path.join(path.resolve(work), 'vite'), plugins: [raw], server: { port: 5193 } }); await server.listen(); url = server.resolvedUrls.local[0];
}
const LB = 'leaves|branches', JL = 'leaves|branches';
// half = half the cell's width, in tree heights
export const SPECIES = [
  { name: 'mango', half: 0.64, trunk: 'island_tree_01$', parts: [{ id: 'island_tree_01', sink: 0.05 }, { id: 'island_tree_01', sink: 0.05, mat: LB, ry: 2.2, s: 0.97 }, { id: 'island_tree_01', sink: 0.05, mat: LB, ry: 4.1, s: 0.93 }, { id: 'island_tree_01', sink: 0.05, mat: LB, ry: 5.3, s: 0.8, w: 1.2 }] },
  { name: 'raintree', half: 0.68, trunk: 'trunk', parts: [{ id: 'jacaranda_tree' }] },
  { name: 'canopy', half: 0.66, trunk: 'trunk', parts: [{ id: 'jacaranda_tree', w: 0.9 }, { id: 'jacaranda_tree', mat: JL, ry: 2.4, s: 0.94, w: 0.9 }, { id: 'jacaranda_tree', mat: JL, ry: 4.3, s: 0.84, w: 1 }] },
  { name: 'emergent', half: 0.62, trunk: 'trunk', parts: [{ id: 'tree_small_02', w: 1.05 }, { id: 'tree_small_02', mat: LB, ry: 2.1, s: 0.97, w: 1.05 }, { id: 'tree_small_02', mat: LB, ry: 4.2, s: 0.9, w: 1.1 }] },
  { name: 'bush', half: 0.68, trunk: 'searsia_lucida$', wide: 1.1, parts: [{ id: 'searsia_lucida', node: 'Cube070' }, { id: 'searsia_lucida', node: 'Cube071', ry: 2, s: 0.85, at: [0.2, 0, 0.1] }, { id: 'searsia_lucida', node: 'Cube068', ry: 4, s: 0.75, at: [-0.2, 0, -0.15] }, { id: 'searsia_lucida', node: 'Cube069', ry: 1, s: 0.6, at: [0, 0, 0.3] }] },
  { name: 'small', half: 0.68, trunk: 'island_tree_02$', parts: [{ id: 'island_tree_02', sink: 0.05 }, { id: 'island_tree_02', sink: 0.05, mat: LB, ry: 2.6, s: 0.92, w: 0.85 }] },
  { name: 'palm', half: 0.56, yaws: 1, parts: [{ palm: { seed: 7 } }] },
  { name: 'palm2', half: 0.56, yaws: 1, parts: [{ palm: { seed: 23, lean: 4.2, h: 14, fronds: 25 } }] },
];
const only = process.env.ONLY?.split(','), PITCHES = 8, PX = +(process.env.PX ?? 256), K = 3;
fs.mkdirSync(work, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); p.on('pageerror', (e) => console.log('[err]', e.message)); p.on('console', (m) => m.type() === 'error' && console.log('[page]', m.text().slice(0, 300)));
await p.goto(new URL('/scripts/earth/04_flora.html', url).href); await p.waitForFunction('window.ready', null, { timeout: 60000 });
const put = (n, r) => { fs.writeFileSync(path.join(work, n + '.c'), Buffer.from(r.c, 'base64')); fs.writeFileSync(path.join(work, n + '.v'), Buffer.from(r.v, 'base64')); };
const DIRS = Array.from({ length: 40 }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / 40, a = i * 2.39996, r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r]; }).filter((d) => d[1] > -0.35);
/** Visibility harmonics at a point inside a crown made of soft balls: rgb = mean(dir x vis), a = mean(vis). */
function visAt(q, C) {
  const o = [0, 0, 0, 0];
  for (const d of DIRS) { let t = 0; for (const c of C) { const v = [c[0] - q[0], c[1] - q[1], c[2] - q[2]], a = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; if (a <= 0.01) continue; const r2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2 - a * a, s = c[3] * 1.5; if (r2 < s * s) t += 0.55 * (1 - r2 / (s * s)); } const v = Math.exp(-t); o[0] += d[0] * v; o[1] += d[1] * v; o[2] += d[2] * v; o[3] += v; }
  return o.map((x) => x / DIRS.length);
}
const near = fs.existsSync(path.join(work, 'near.json')) ? JSON.parse(fs.readFileSync(path.join(work, 'near.json'), 'utf8')) : {};
for (const s of SPECIES) {
  if (only && !only.includes(s.name)) continue; const t0 = Date.now();
  const info = await p.evaluate((s) => window.open_(s), s); console.log(s.name, info.tris | 0, 'triangles', info.size.join(' '));
  if (!process.env.NEAR_ONLY) for (let y = 0; y < (s.yaws ?? 2); y++) for (let e = 0; e < PITCHES; e++) put(`${s.name}_${y}_${e}`, await p.evaluate((a) => window.cell(...a), [y * 1.9 + 0.3, (e / (PITCHES - 1)) * (Math.PI / 2), s.half, PX, K]));
  if (!s.trunk) near[s.name] = await p.evaluate(() => window.palmBones());
  else {
    const C = await p.evaluate((k) => window.clusters(k), s.name === 'bush' ? 150 : 300), top = [...C].filter((c) => c[4] > 0.5 / C.length).sort((a, b) => Math.hypot(b[0], b[2]) + b[1] - Math.hypot(a[0], a[2]) - a[1]);
    // clumps for the cards: of twelve cuts through the outer crown, the two that fill their frame best
    const tries = []; for (let j = 0; j < 12; j++) { const c = top[Math.floor((j / 12) * top.length * 0.55)], a = [c.slice(0, 3), Math.max(s.name === 'bush' ? 0.15 : 0.1, c[3] * 2.2), [c[0], Math.max(0.3, c[1] - 0.4), c[2]]], r = await p.evaluate((a) => window.clump(...a), [...a, 64, 1]), f = new Float32Array(new Uint8Array(Buffer.from(r.c, 'base64')).buffer); let n = 0; for (let i = 3; i < f.length; i += 5) n += f[i]; tries.push([n / 4096, a]); }
    tries.sort((a, b) => b[0] - a[0]); console.log('  clump fill', tries.map((t) => t[0].toFixed(2)).join(' '));
    for (const j of [0, 1]) put(`${s.name}_clump${j}`, await p.evaluate((a) => window.clump(...a), [...tries[j][1], PX, K]));
    const T = await p.evaluate((a) => window.trunk(...a), [s.name === 'bush' ? 260 : 620, s.trunk]);
    near[s.name] = { cards: C.map((c) => [...c.slice(0, 4), ...visAt(c, C)].map((x) => +x.toFixed(4))), trunk: T.map((t) => { const v = []; for (let i = 0; i < t.p.length; i += 3) v.push(...visAt([t.p[i], t.p[i + 1], t.p[i + 2]], C).map((x) => +x.toFixed(3))); return { p: t.p, i: t.i, v }; }) };
    console.log('  near:', C.length, 'clumps, trunk', T.map((t) => t.i.length / 3).join('+'), 'triangles');
  }
  console.log('  ', ((Date.now() - t0) / 1000).toFixed(1), 's');
}
for (const d of [0, 1]) { await p.evaluate((d) => window.openFrond(d), !!d); fs.writeFileSync(path.join(work, `frond${d}.rgba`), Buffer.from(await p.evaluate(() => window.flat(1.12, 0.42, 512, 128, 4)), 'base64')); }
fs.writeFileSync(path.join(work, 'near.json'), JSON.stringify(near)); await b.close(); await server?.close();
