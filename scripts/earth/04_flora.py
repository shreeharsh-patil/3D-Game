"""Flora baker, last step: packs the renders of 04_flora.mjs into public/earth/flora.
    python -I 04_flora.py <work dir> <models dir> <out dir>
trees.webp  colour (leaf tone divided out, so the shader sets it per tree) + coverage; light.webp  how much light reaches
each spot and from where; near.webp  foliage clumps, palm fronds and bark; flora.json  near-tree geometry and tables."""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage
W, M, OUT = sys.argv[1:4]
PX, PITCH = 256, 8
SP = [("mango", 2), ("raintree", 2), ("canopy", 2), ("emergent", 2), ("bush", 2), ("small", 2), ("palm", 1), ("palm2", 1)]
LEAF, WOOD = 0.18, np.array([.050, .072, .027])  # leaf mean in the texture; tree tone that bark is divided by


def dilate(img, a, lim=.02):
    """Carry colours past the edge so that filtering never picks up the background."""
    i = ndimage.distance_transform_edt(a <= lim, return_distances=False, return_indices=True)
    return img[tuple(i)]


def load(n):
    c = np.fromfile(f"{W}/{n}.c", np.float32).reshape(PX, PX, 5); v = np.fromfile(f"{W}/{n}.v", np.float32).reshape(PX, PX, 4)
    return c, v


enc = lambda x: np.clip(x, 0, 1) ** (1 / 2.2)


def tone(cells):
    """Divide out the species' mean leaf colour; keep its variation, softened, and some of its hue shifts."""
    s = np.zeros(3); n = 0
    for c, _ in cells:
        w = c[..., 3] * (1 - c[..., 4]); s += (c[..., :3] ** 2.2 * w[..., None]).sum((0, 1)); n += w.sum()
    return s / max(n, 1e-6)


def paint(c, mean):
    lin = c[..., :3] ** 2.2; w = c[..., 4:5]; q = np.clip(lin / mean, 1e-3, 8); l = q.mean(-1, keepdims=True)
    leaf = LEAF * l ** .85 * (q / l) ** .4; bark = np.minimum(lin * .4 + lin.mean(-1, keepdims=True) * .15, .11) / WOOD * LEAF
    return dilate(leaf * (1 - w) + bark * w, c[..., 3])


cols = sum(y for _, y in SP); A = np.zeros((PITCH * PX, cols * PX, 4), np.uint8); L = np.zeros((PITCH * PX // 2, cols * PX // 2, 4), np.uint8); x = 0; means = {}
cov = []; seen = {}; box = np.zeros((cols, PITCH, 4), int)
for name, yaws in SP:
    cells = [[load(f"{name}_{y}_{e}") for e in range(PITCH)] for y in range(yaws)]; means[name] = mean = tone([c for r in cells for c in r]); mean = np.maximum(mean, .004)
    peak = np.concatenate([v[..., 3][c[..., 3] > .5] for r in cells for c, v in r]); k0 = 1 / np.percentile(peak, 99)
    print(name, "mean leaf", mean.round(3), "visibility scale %.2f" % k0)
    for r in cells:
        for e, (c, v) in enumerate(r):
            rgb = paint(c, mean); a = c[..., 3]; A[e * PX:(e + 1) * PX, x * PX:(x + 1) * PX] = np.dstack([enc(rgb), a]) * 255 + .5
            d = dilate(v, a, .05) * k0; h = PX // 2; q = d.reshape(h, 2, h, 2, 4); w = np.repeat((a + .02).reshape(h, 2, h, 2, 1), 4, -1); d = (q * w).sum((1, 3)) / w.sum((1, 3))
            L[e * h:(e + 1) * h, x * h:(x + 1) * h] = np.clip(np.dstack([d[..., :3] * .5 + .5, d[..., 3]]), 0, 1) * 255 + .5
            # outline box of the tree in its cell (left, top, right, bottom), so that empty margins are never drawn
            m = ndimage.uniform_filter(a, 9) > .02; ys, xs = np.where(m.any(1))[0], np.where(m.any(0))[0]; box[x, e] = max(2, xs[0]), max(2, ys[0]), min(PX - 2, xs[-1] + 1), min(PX - 2, ys[-1] + 1)
            m = a; lv = []
            for k in range(6):
                target = (a > .5).mean(); s = np.sort(m.ravel())[::-1]; lv.append(float(s[min(len(s) - 1, int(target * len(s)))])); n = m.shape[0] // 2; m = m.reshape(n, 2, n, 2).mean((1, 3))
            cov.append(lv)
        x += 1
    # what a viewer sees of this species: openness and directional light of the visible leaves, and their brightness
    S = [(L[e * 128:e * 128 + 128, i * 128:i * 128 + 128] / 255., A[e * 256:e * 256 + 256:2, i * 256:i * 256 + 256:2] / 255.) for i in range(x - yaws, x) for e in range(1, 6)]
    m = [a[..., 3] > .5 for _, a in S]; o = np.concatenate([l[..., 3][k] for (l, _), k in zip(S, m)]); g = np.concatenate([np.linalg.norm(l[..., :3][k] * 2 - 1, axis=-1) for (l, _), k in zip(S, m)]); b = np.concatenate([(a[..., :3][k] ** 2.2).mean(-1) for (_, a), k in zip(S, m)])
    seen[name] = (np.percentile(o, np.linspace(0, 100, 33)), g.mean() / o.mean(), b.mean())
b = box / PX; print('cell area drawn: %.0f%%' % (100 * ((b[..., 2] - b[..., 0]) * (b[..., 3] - b[..., 1])).mean()))
thr = np.median(np.array(cov), 0); thr[0] = .5; print("alpha cut-off that keeps coverage, by mip:", thr.round(3))
os.makedirs(OUT, exist_ok=True)
Image.fromarray(A).save(f"{OUT}/trees.webp", quality=86, alpha_quality=90, method=6, exact=True)
Image.fromarray(L).save(f"{OUT}/light.webp", quality=84, alpha_quality=90, method=6, exact=True)

N = np.zeros((1024, 1024, 4), np.uint8); geo = json.load(open(f"{W}/near.json"))
for i, name in enumerate([s for s, _ in SP[:6]]):
    for j in range(2):
        c, v = load(f"{name}_clump{j}"); k = i * 2 + j; y0, x0 = k // 4 * PX, k % 4 * PX
        # leaf-level light (from above and a little from the front), as contrast around 1; the crown's own light is added at run time
        lit = np.clip(v[..., 3] * .5 + 1.7 * v[..., 1] + .9 * v[..., 2], .02, None); m = c[..., 3] > .5; lit = np.clip(lit / lit[m].mean(), .16, 1.9)
        rgb = paint(c, np.maximum(means[name], .004)); rgb = rgb * dilate(lit, c[..., 3], .05)[..., None] ** 1.1; rgb *= seen[name][2] / rgb[m].mean()
        yy, xx = np.mgrid[0:PX, 0:PX]; edge = np.clip((1 - np.hypot(xx - 127.5, yy - 127.5) / 127) * 40, 0, 1)
        N[y0:y0 + PX, x0:x0 + PX] = np.dstack([enc(rgb), c[..., 3] * edge]) * 255 + .5
for d in range(2):
    f = np.fromfile(f"{W}/frond{d}.rgba", np.uint8).reshape(512, 2048, 4)[::-1].astype(float) / 255; lin = f[..., :3] ** 2.2 * f[..., 3:]
    a = f[..., 3].reshape(128, 4, 512, 4).mean((1, 3)); lin = lin.reshape(128, 4, 512, 4, 3).mean((1, 3)) / np.maximum(a, 1e-4)[..., None]
    lin = dilate(lin / ([.105, .139, .040] if d == 0 else WOOD) * LEAF, a); N[768 + d * 128:896 + d * 128, :512] = np.dstack([enc(lin), a]) * 255 + .5
for i, f in enumerate(["tex/bark_brown_02.jpg", "tex/palm_tree_bark.jpg"]):
    b = (np.asarray(Image.open(f"{M}/{f}").convert("RGB").resize((256, 256), Image.LANCZOS)) / 255.) ** 2.2; b = b.mean(-1, keepdims=True) * np.array([1.12, 1, .86]) * .75 + b * .25
    b = b / b.mean() * [.105, .16][i]; N[768:, 512 + i * 256:768 + i * 256] = np.dstack([enc(b / WOOD * LEAF * .6), np.ones((256, 256))]) * 255 + .5
Image.fromarray(N).save(f"{OUT}/near.webp", quality=86, alpha_quality=90, method=6, exact=True)

q = lambda v, k: [round(x * k) for x in v]
out = {"cut": [round(float(t), 3) for t in thr], "box": box.reshape(-1).tolist(), "near": [], "palms": [geo[n] for n in ("palm", "palm2")]}
for name, _ in SP[:6]:
    g = geo[name]; C = np.array(g["cards"]); o = C[:, 7].copy(); table, ratio, _ = seen[name]
    # give the cards the same spread of light as the picture of the tree: rank for rank among the outer, visible ones
    rank = np.interp(o, np.sort(o), np.linspace(-60, 100, len(o))).clip(12, 100); new = np.interp(rank, np.linspace(0, 100, 33), table); ln = np.linalg.norm(C[:, 4:7], axis=1)
    k = ratio * o.mean() / ln.mean(); C[:, 4:7] *= (k * new / np.maximum(o, .02))[:, None]; C[:, 7] = new; g["cards"] = C.tolist()
    for t in g["trunk"]: t["v"] = [z * .6 for z in t["v"]]
    out["near"].append({"cards": [z for c in g["cards"] for z in q(c[:4], 1000) + q(c[4:], 255)], "trunk": [{"p": q(t["p"], 1000), "i": t["i"], "v": q(t["v"], 255)} for t in g["trunk"]]})
json.dump(out, open(f"{OUT}/flora.json", "w"), separators=(",", ":"))
for f in sorted(os.listdir(OUT)): print(f, round(os.path.getsize(f"{OUT}/{f}") / 1e6, 2), "MB")
