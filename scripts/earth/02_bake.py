"""Bake raw open data into the streaming tiles in public/earth.

    python 02_bake.py <raw_dir> <public/earth> [stage ...]

Stages: water, terrain, buildings, tiles, bridges, places
"""
import glob, gzip, json, math, os, pickle, sys, time
from collections import defaultdict
import numpy as np
import rasterio
from rasterio import features
from rasterio.transform import from_origin
from scipy import ndimage as ndi
import shapely
from shapely import STRtree
from shapely.geometry import LineString, Polygon, MultiPolygon, box
from shapely.ops import polygonize, unary_union, linemerge
from common import *

RAW, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
Z = 14                      # streaming tile level (about 2.36 km)
CELL, BLK = 30.0, 256       # height grid
x0, z0 = [float(v) for v in to_local(W, N)]
x1, z1 = [float(v) for v in to_local(E, S)]
GW = math.ceil((x1 - x0) / CELL / BLK) * BLK
GH = math.ceil((z1 - z0) / CELL / BLK) * BLK
def raw(n): return os.path.join(RAW, n)
def load(n): return json.load(open(raw(n + ".json"), encoding="utf-8"))["elements"]
def save(n, o): pickle.dump(o, open(raw(n + ".pkl"), "wb"))
def unsave(n): return pickle.load(open(raw(n + ".pkl"), "rb"))
def gz(path, b):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "wb").write(gzip.compress(b, 9, mtime=0))

def geom_line(g):
    a = np.array([(p["lon"], p["lat"]) for p in g if p]); x, z = to_local(a[:, 0], a[:, 1])
    return np.column_stack([x, z])
def osm_polys(els, keep):
    out = []
    for e in els:
        if not keep(e.get("tags", {})): continue
        try:
            if e["type"] == "way" and len(e.get("geometry", [])) > 3:
                p = Polygon(geom_line(e["geometry"]))
            elif e["type"] == "relation":
                rings = {"outer": [], "inner": []}
                for m in e["members"]:
                    if m["type"] == "way" and len(m.get("geometry", [])) > 1:
                        rings["inner" if m.get("role") == "inner" else "outer"].append(LineString(geom_line(m["geometry"])))
                p = unary_union(list(polygonize(unary_union(rings["outer"]))))
                if rings["inner"]: p = p.difference(unary_union(list(polygonize(unary_union(rings["inner"])))))
            else: continue
            p = shapely.make_valid(p)
            for q in getattr(p, "geoms", [p]):
                if q.geom_type == "Polygon" and q.area > 300: out.append((q, e.get("tags", {})))
        except Exception as ex: print("skip", e["type"], e["id"], ex)
    return out

def water():
    els = load("osm_water")
    lakes = osm_polys(els, lambda t: t.get("natural") == "water" or t.get("waterway") == "riverbank")
    coast = [geom_line(e["geometry"]) for e in els if e.get("tags", {}).get("natural") == "coastline"]
    frame = box(x0 - 2000, z0 - 2000, x1 + 2000, z1 + 2000)
    lines = unary_union([LineString(c) for c in coast] + [frame.exterior])
    faces = [f for f in polygonize(lines) if frame.contains(f.representative_point())]
    tree = STRtree(faces); vote = defaultdict(int)
    # OSM coastline: water lies on the right of the direction of travel
    for c in coast:
        d = np.diff(c, axis=0); L = np.hypot(d[:, 0], d[:, 1]); ok = L > .5
        mid = (c[:-1] + c[1:])[ok] / 2; d = d[ok] / L[ok, None]
        right = np.column_stack([-d[:, 1], d[:, 0]]) * 2.0   # x east, z south
        for sgn in (1, -1):
            idx = tree.query(shapely.points(mid + sgn * right), predicate="within")
            for f, l in zip(idx[1], L[ok][idx[0]]): vote[int(f)] += sgn * l
    sea = [f for i, f in enumerate(faces) if vote.get(i, 0) > 0]
    print("sea faces", len(sea), "of", len(faces), "km2", round(sum(f.area for f in sea) / 1e6), "| lakes/rivers", len(lakes), round(sum(p.area for p, _ in lakes) / 1e6, 1))
    save("water", {"sea": sea, "lakes": lakes})
    from PIL import Image
    shapes = [(p, 1) for p in sea] + [(p, 1) for p, _ in lakes]
    st = STRtree([s[0] for s in shapes])
    os.makedirs(f"{OUT}/water", exist_ok=True)
    s12 = tile_size(12); (ax, bx), (ay, by) = zip(tile_of(x0, z0, 12), tile_of(x1, z1, 12))
    PX, PAD = 1024, 48; index = {}
    for tx in range(ax, bx + 1):
        for ty in range(ay, by + 1):
            ox, oz = tile_origin(tx, ty, 12); r = s12 / PX / 2; n = (PX + 2 * PAD) * 2
            bb = box(ox - PAD * 2 * r, oz - PAD * 2 * r, ox + s12 + PAD * 2 * r, oz + s12 + PAD * 2 * r)
            hit = [shapes[i] for i in st.query(bb, predicate="intersects")]
            if not hit: continue
            tr = rasterio.Affine(r, 0, ox - PAD * 2 * r, 0, r, oz - PAD * 2 * r)
            m = features.rasterize(hit, (n, n), transform=tr, dtype="u1")
            d = np.zeros((n, n), "f4") - 200 if not m.any() else (np.zeros((n, n), "f4") + 200 if m.all() else
                (ndi.distance_transform_edt(m) - ndi.distance_transform_edt(1 - m)).astype("f4") * r)
            d = d.reshape(n // 2, 2, n // 2, 2).mean((1, 3))[PAD:-PAD, PAD:-PAD]
            v = np.clip(np.round(128 + d), 0, 255).astype("u1")
            if v.min() == 255: index[f"{tx}_{ty}"] = 1; continue
            if v.max() == 0: continue
            index[f"{tx}_{ty}"] = 2; Image.fromarray(v).save(f"{OUT}/water/{tx}_{ty}.png", optimize=True)
    r = 40.0; w, h = int((x1 - x0) / r), int((z1 - z0) / r)
    m = features.rasterize(shapes, (h, w), transform=rasterio.Affine(r, 0, x0, 0, r, z0), dtype="u1")
    d = (ndi.distance_transform_edt(m) - ndi.distance_transform_edt(1 - m)) * r
    Image.fromarray(np.clip(128 + d / 8, 0, 255).astype("u1")).save(f"{OUT}/water/overview.png", optimize=True)
    json.dump({"tiles": index, "overview": [x0, z0, w * r, h * r]}, open(raw("water_index.json"), "w"))
    print("water tiles", len(index))

def seamask():
    from PIL import Image
    r = 80.0; w, h = int((x1 - x0) / 40) // 2, int((z1 - z0) / 40) // 2
    m = features.rasterize([(p, 1) for p in unsave("water")["sea"]], (h, w), transform=rasterio.Affine(r, 0, x0, 0, r, z0), dtype="f4")
    Image.fromarray(np.clip(ndi.gaussian_filter(m, 1.6) * 255, 0, 255).astype("u1")).save(f"{OUT}/water/sea.png", optimize=True)

def sample_grid(dataset_arr, inv, lon, lat):
    c, r = inv * (lon, lat); return ndi.map_coordinates(dataset_arr, [r - .5, c - .5], order=1, mode="nearest")

def terrain():
    with rasterio.open(raw("dem.tif")) as d: a = d.read(1); inv = ~d.transform
    a = np.where(np.isfinite(a) & (a > -100), a, 0)
    gx = x0 + (np.arange(GW + 1)) * CELL; gz_ = z0 + np.arange(GH + 1) * CELL
    lon, _ = to_lonlat(gx, 0); _, lat = to_lonlat(0, gz_)
    LO, LA = np.meshgrid(lon, lat); H = sample_grid(a, inv, LO, LA).astype("f4"); del LO, LA
    # Radar DSM sees tree tops: remove part of the mean canopy height to approximate bare earth
    can = np.zeros_like(H); T = rasterio.Affine(CELL, 0, x0 - CELL / 2, 0, CELL, z0 - CELL / 2)
    k = K / 6378137.0; e0, n0 = 6378137 * math.radians(LON0), 6378137 * M0
    from rasterio.enums import Resampling
    for f in glob.glob(raw("chm_*.tif")):
        with rasterio.open(f) as d:
            q = d.read(1, out_shape=(d.height // 32, d.width // 32), resampling=Resampling.average).astype("f4")
            if d.nodata is not None: q[q == d.nodata] = 0
            t = d.transform; rx = t.a * 32
        X = (gx / k + e0 - t.c) / rx - .5; Y = (t.f - (n0 - gz_ / k)) / rx - .5
        ix = np.where((X >= -.5) & (X < q.shape[1] - .5))[0]; iy = np.where((Y >= -.5) & (Y < q.shape[0] - .5))[0]
        if len(ix) and len(iy):
            yy, xx = np.meshgrid(Y[iy], X[ix], indexing="ij")
            can[np.ix_(iy, ix)] = ndi.map_coordinates(q, [yy, xx], order=1, mode="nearest")
    print("canopy mean", can.mean(), can.max())
    H = np.maximum(H - .6 * ndi.gaussian_filter(np.clip(can, 0, 40), 1), 0)
    H = ndi.gaussian_filter(H, .7)
    wt = unsave("water"); sea = features.rasterize([(p, 1) for p in wt["sea"]], H.shape, transform=T, dtype="u1") if wt["sea"] else np.zeros(H.shape, "u1")
    H = np.maximum(H, .8); tidal = 0
    lab = features.rasterize([(p, i + 1) for i, (p, _) in enumerate(wt["lakes"])], H.shape, transform=T, dtype="i4", all_touched=False)
    objs = ndi.find_objects(lab)
    for i, sl in enumerate(objs):
        if sl is None: continue
        m = lab[sl] == i + 1; h = float(np.percentile(H[sl][m], 25))
        big = wt["lakes"][i][0].area > 4e5; name = wt["lakes"][i][1].get("water", "")
        if h < 5 or (big and name == "river" and h < 9): h = 0; tidal += 1
        H[sl][m] = h
    H[sea > 0] = 0
    print("tidal polygons", tidal, "max elevation", H.max())
    q = np.clip(np.round(H * 8), 0, 32767).astype("<u2")     # 12.5 cm steps
    np.save(raw("height.npy"), q)
    def pack(b):
        d = b.astype("i4").copy(); d[:, 1:] -= b[:, :-1].astype("i4"); d[1:, 0] -= b[:-1, 0].astype("i4")
        z = ((d << 1) ^ (d >> 31)).astype("<u2"); return (z & 255).astype("u1").tobytes() + (z >> 8).astype("u1").tobytes()
    for by in range(GH // BLK):
        for bx in range(GW // BLK):
            b = q[by * BLK:(by + 1) * BLK, bx * BLK:(bx + 1) * BLK]
            if b.max() > 0: gz(f"{OUT}/height/{bx}_{by}.bin", pack(b))
    gz(f"{OUT}/height/base.bin", pack(q[:-1:8, :-1:8]))
    json.dump({"cell": CELL, "block": BLK, "w": GW, "h": GH, "x0": x0, "z0": z0, "scale": 8,
               "blocks": [f"{bx}_{by}" for by in range(GH // BLK) for bx in range(GW // BLK) if q[by * BLK:(by + 1) * BLK, bx * BLK:(bx + 1) * BLK].max() > 0]},
              open(raw("height_index.json"), "w"))

TYPE = dict(house=1, church=2, temple=3, mosque=4, industrial=5, apartments=6, commercial=7, civic=8, roof=9)
def btype(sub, cls):
    if cls in ("church", "chapel", "cathedral"): return 2
    if cls == "temple": return 3
    if cls == "mosque": return 4
    if sub == "industrial" or cls in ("warehouse", "hangar", "greenhouse", "storage_tank", "industrial"): return 5
    if cls in ("apartments", "dormitory"): return 6
    if sub == "commercial" or cls in ("hotel", "retail", "office"): return 7
    if sub in ("education", "medical", "civic", "transportation"): return 8
    if cls in ("roof", "shelter", "shed"): return 9
    return 1 if sub == "residential" else 0

def buildings():
    import duckdb
    from rasterio.warp import transform as warp
    t = duckdb.connect().execute(f"select wkb,height,num_floors,subtype,class,name,src from '{raw('ov_buildings.parquet')}'").fetchall()
    g = shapely.from_wkb([bytes(r[0]) for r in t])
    parts, src = shapely.get_parts(g, return_index=True)
    ring = shapely.get_exterior_ring(parts)
    xy, ri = shapely.get_coordinates(ring, return_index=True); X, Zc = to_local(xy[:, 0], xy[:, 1])
    poly = shapely.polygons(shapely.linearrings(np.column_stack([X, Zc]), indices=ri))
    area = shapely.area(poly); ok = area > 9; poly, src, area = poly[ok], src[ok], area[ok]
    poly = shapely.simplify(poly, .35); n = shapely.get_num_coordinates(poly) - 1
    big = n > 80; poly[big] = shapely.simplify(poly[big], 1.2)
    n = shapely.get_num_coordinates(poly) - 1; ok = (n >= 3) & (n < 256); poly, src, area = poly[ok], src[ok], area[ok]
    # Satellite detectors mistake moored ships and casino boats for buildings
    wt = unsave("water"); wp = wt["sea"] + [p for p, _ in wt["lakes"]]
    hit = STRtree(wp).query(shapely.centroid(poly), predicate="within"); afloat = np.zeros(len(poly), bool); edge = [p.boundary for p in wp]; [shapely.prepare(e) for e in edge]
    for i, j in zip(*hit): afloat[i] |= not shapely.dwithin(edge[j], poly[i], 4)
    poly, src, area = poly[~afloat], src[~afloat], area[~afloat]; print("removed afloat", int(afloat.sum()))
    c = shapely.point_on_surface(poly); cx, cz = shapely.get_x(c), shapely.get_y(c)
    print("footprints", len(poly), "median m2", np.median(area))
    # Heights: sample the 2.5D raster inside each footprint (centre + points pulled 45% towards it)
    pts, pi = shapely.get_coordinates(poly, return_index=True)
    sx = np.concatenate([cx, cx[pi] + (pts[:, 0] - cx[pi]) * .55]); sz = np.concatenate([cz, cz[pi] + (pts[:, 1] - cz[pi]) * .55])
    si = np.concatenate([np.arange(len(poly)), pi]); lo, la = to_lonlat(sx, sz)
    ux, uy = map(np.asarray, warp("EPSG:4326", "EPSG:32643", lo, la)); val = np.zeros(len(sx), "f4")
    for f in glob.glob(raw("bh_*.npz")):
        _, fx, fy, _ = os.path.basename(f)[:-4].split("_"); fx, fy = int(fx), int(fy)
        m = np.where((ux >= fx) & (ux < fx + 12500) & (uy <= fy) & (uy > fy - 12500))[0]
        if not len(m): continue
        h = np.load(f)["h"]; val[m] = np.maximum(val[m], h[np.clip(((fy - uy[m]) / 2).astype(int), 0, 6249), np.clip(((ux[m] - fx) / 2).astype(int), 0, 6249)] / 4)
    order = np.lexsort((val, si)); si_s, v_s = si[order], val[order]
    end = np.searchsorted(si_s, np.arange(len(poly)), side="right"); start = np.searchsorted(si_s, np.arange(len(poly)))
    p75 = v_s[np.clip((start + (end - start) * .75).astype(int), 0, len(v_s) - 1)]
    H = p75.copy(); kind = np.zeros(len(poly), "u1"); names = {}; known = []
    for i, s in enumerate(src):
        r = t[s]; kind[i] = btype(r[3], r[4])
        if r[1]: H[i] = r[1]
        elif r[2]: known.append((r[2] * 3.1, p75[i])); H[i] = r[2] * 3.1 + .6
        if r[5]: names[i] = r[5]
    kn = np.array(known); print("known floors vs raster: n", len(kn), "median true", np.median(kn[:, 0]), "median raster", np.median(kn[:, 1]), "MAE", np.abs(kn[:, 0] - kn[:, 1]).mean())
    print("no raster height:", (p75 < 1).mean(), "quantiles", np.quantile(p75, [.1, .5, .9, .99, 1]))
    # The raster reads tall buildings low; line fitted on the buildings with a known floor count
    raster = np.ones(len(poly), bool)
    for i, s_ in enumerate(src): raster[i] = not (t[s_][1] or t[s_][2])
    H = np.where(raster, H + .2 * np.maximum(0, H - 4), H)
    miss = H < 2.6; H[miss] = np.where(area[miss] < 25, 2.6, 3.4)
    # Places of worship mapped as points: mark the building they stand in
    tree = STRtree(poly); marked = 0
    for e in load("osm_pois"):
        tg = e.get("tags", {})
        if tg.get("amenity") != "place_of_worship": continue
        q = e if "lat" in e else e.get("center")
        if not q: continue
        k = {"christian": 2, "hindu": 3, "jain": 3, "muslim": 4}.get(tg.get("religion"))
        if not k: continue
        px, pz = to_local(q["lon"], q["lat"]); i = tree.query_nearest(shapely.points(px, pz), max_distance=18)
        if len(i):
            i = max(i, key=lambda j: area[j])
            if area[i] > 25: kind[i] = k; marked += 1
    print("worship buildings marked", marked, "kinds", np.bincount(kind))
    save("buildings", dict(poly=poly, h=np.clip(H, 2.4, 90), kind=kind, area=area, cx=cx, cz=cz, names=names))

ROAD = dict(motorway=(0, 11), trunk=(0, 10), primary=(1, 8.5), secondary=(2, 7), tertiary=(3, 6), motorway_link=(3, 6), trunk_link=(3, 6),
            primary_link=(3, 5.5), secondary_link=(3, 5.5), tertiary_link=(3, 5), unclassified=(4, 4.6), residential=(4, 4.4), living_street=(4, 4), pedestrian=(5, 4), service=(5, 3.4))
def roads():
    out = []
    for e in load("osm_roads"):
        tg = e["tags"]; c, w = ROAD[tg["highway"]]
        try: w = min(24., float(tg["width"].split()[0]))
        except Exception:
            try: w = max(w, min(6, int(tg["lanes"])) * 3.3)
            except Exception: pass
        p = geom_line(e["geometry"])
        if len(p) < 2: continue
        br = tg.get("bridge", "no") not in ("no",); tn = tg.get("tunnel", "no") not in ("no", "culvert") 
        out.append(dict(p=p, c=c, w=w, br=br, tn=tn, one=tg.get("oneway") == "yes", layer=tg.get("layer", ""), n=tg.get("name:en") or tg.get("name") or "", ref=tg.get("ref", ""), id=e["id"]))
    return out

MAGIC = 0x474F4131
_g = {}
def _init():
    _g["b"] = unsave("buildings"); _g["w"] = unsave("water"); _g["r"] = roads()
    _g["rl"] = [LineString(r["p"]) for r in _g["r"]]; _g["rt"] = STRtree(_g["rl"])
    _g["bt"] = STRtree(_g["b"]["poly"]); _g["wp"] = _g["w"]["sea"] + [p for p, _ in _g["w"]["lakes"]]; _g["wt"] = STRtree(_g["wp"])
    _g["bx"], _g["by"] = tile_of(_g["b"]["cx"], _g["b"]["cz"], Z)
    _g["rail"] = [LineString(geom_line(e["geometry"])) for e in load("osm_rail")]; _g["rat"] = STRtree(_g["rail"])
    _g["chm"] = {}

def quadkey(x, y, z): return "".join(str(((x >> i) & 1) | (((y >> i) & 1) << 1)) for i in range(z - 1, -1, -1))
def one_tile(t):
    tx, ty = t; ox, oz = tile_origin(tx, ty, Z); s = tile_size(Z); bb = box(ox, oz, ox + s, oz + s); g = _g; b = g["b"]
    # buildings, grouped by z15 quadrant
    ids = np.where((g["bx"] == tx) & (g["by"] == ty))[0]
    qd = (b["cx"][ids] >= ox + s / 2).astype(int) + 2 * (b["cz"][ids] >= oz + s / 2).astype(int)
    ids = ids[np.argsort(qd, kind="stable")]; qn = np.bincount(qd, minlength=4)
    cnt, hh, kk, first, delta = [], [], [], [], []
    for i in ids:
        c = shapely.get_coordinates(b["poly"][i])[:-1]
        a = np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])
        if a < 0: c = c[::-1]
        v = np.round((c - (ox, oz)) * 10).astype("i4"); cnt.append(len(v)); first.append(v[0]); delta.append(np.diff(v, axis=0))
        hh.append(round(float(b["h"][i]) * 2.5)); kk.append(b["kind"][i])
    B = np.array(first, "<i2").reshape(-1, 2); D = (np.concatenate(delta) if delta else np.zeros((0, 2))).astype("<i2")
    # trees: highest canopy pixel per 9 m cell, never on a building, road, rail or water
    q = quadkey(tx >> (Z - 10), ty >> (Z - 10), 10); tree_h = np.zeros((256, 256), "u1"); tree_p = np.zeros((256, 256), "u1"); f = raw(f"chm_{q}.tif")
    if os.path.exists(f):
        d = g["chm"].get(q) or g["chm"].setdefault(q, rasterio.open(f)); n = d.width >> (Z - 10); col, row = (tx % (1 << (Z - 10))) * n, (ty % (1 << (Z - 10))) * n
        c = d.read(1, window=((row, row + n), (col, col + n)), out_shape=(2048, 2048)).astype("f4")
        if d.nodata is not None: c[c == d.nodata] = 0
        c = ndi.uniform_filter(c, 3); r = s / 2048; tr = rasterio.Affine(r, 0, ox, 0, r, oz)
        shp = [b["poly"][i].buffer(2.2) for i in g["bt"].query(bb.buffer(5))]
        shp += [g["rl"][i].buffer(g["r"][i]["w"] / 2 + 1.6) for i in g["rt"].query(bb.buffer(10)) if not g["r"][i]["tn"]]
        shp += [g["rail"][i].buffer(6) for i in g["rat"].query(bb.buffer(10))] + [g["wp"][i] for i in g["wt"].query(bb)]
        shp = [x for x in shp if not x.is_empty]
        if shp: c[features.rasterize(shp, c.shape, transform=tr, dtype="u1", all_touched=False) > 0] = 0
        c[c < 2.8] = 0
        cells = c.reshape(256, 8, 256, 8).transpose(0, 2, 1, 3).reshape(256, 256, 64); k = cells.argmax(-1); v = cells.max(-1)
        py, px = k >> 3, k & 7; Y = np.arange(256)[:, None] * 8 + py; X = np.arange(256)[None] * 8 + px
        for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):   # thin out neighbours that share a crown
            a = (slice(0, 256 - dy), slice(max(0, -dx), 256 - max(0, dx))); o = (slice(dy, 256), slice(max(0, dx), 256 + min(0, dx)))
            near = np.hypot(X[a] - X[o], Y[a] - Y[o]) * r < 5.0; lo = v[a] < v[o]
            v[a] = np.where(near & lo, 0, v[a]); v[o] = np.where(near & ~lo, 0, v[o])
        tree_h = np.clip(np.round(v), 0, 60).astype("u1"); tree_p = np.where(tree_h > 0, (py >> 1) * 4 + (px >> 1), 0).astype("u1")
    # roads
    rh, rp, names, nid = [], [], [], {}
    for i in sorted(g["rt"].query(bb, predicate="intersects")):
        R_ = g["r"][i]; cl = shapely.intersection(g["rl"][i], bb).simplify(.4)
        for l in getattr(cl, "geoms", [cl]):
            if l.geom_type != "LineString" or l.length < 1: continue
            p = np.round((shapely.get_coordinates(l) - (ox, oz)) * 10).astype("<i2")
            if len(p) > 65000: continue
            nm = R_["n"] or R_["ref"]; j = nid.setdefault(nm, len(nid)) if nm else 65535
            rh.append((len(p), R_["c"] | (8 if R_["br"] else 0) | (16 if R_["tn"] else 0) | (32 if R_["one"] else 0), round(R_["w"] * 10), j)); rp.append(p)
    js = json.dumps(list(nid), ensure_ascii=False, separators=(",", ":")).encode()
    nt = int((tree_h > 0).sum()); 
    if not len(ids) and not nt and not rh: return None
    head = np.array([MAGIC, len(ids), len(D), *qn, nt, len(rh), sum(map(len, rp)), len(js)], "<u4").tobytes()
    pl = lambda a: a.astype("<i2")[:, 0].tobytes() + a.astype("<i2")[:, 1].tobytes() if len(a) else b""
    body = head + pl(B) + pl(D) + (pl(np.concatenate(rp)) if rp else b"") \
        + np.array([r[0] for r in rh], "<u2").tobytes() + np.array([r[2] for r in rh], "<u2").tobytes() + np.array([r[3] for r in rh], "<u2").tobytes() \
        + np.array([r[1] for r in rh], "u1").tobytes() + np.array(cnt, "u1").tobytes() + np.array(np.clip(hh, 0, 255), "u1").tobytes() + np.array(kk, "u1").tobytes() \
        + (tree_h.tobytes() + tree_p.tobytes() if nt else b"") + js
    p = f"{OUT}/tiles/{tx}_{ty}.bin"; gz(p, body); [d.close() for d in g["chm"].values()]; g["chm"].clear()
    return f"{tx}_{ty}", len(ids), nt, len(rh), os.path.getsize(p)

def tiles():
    from concurrent.futures import ProcessPoolExecutor
    (ax, bx), (ay, by) = zip(tile_of(x0 + 1, z0 + 1, Z), tile_of(x1 - 1, z1 - 1, Z)); idx = {}; tot = np.zeros(4)
    jobs = [(x, y) for x in range(ax, bx + 1) for y in range(ay, by + 1)]; t0 = time.time()
    with ProcessPoolExecutor(5, initializer=_init) as ex:
        for n, r in enumerate(ex.map(one_tile, jobs, chunksize=8)):
            if r: idx[r[0]] = r[1]; tot += r[1:]
            if n % 200 == 0: print(n, "/", len(jobs), tot.astype(int), round(time.time() - t0), "s", flush=True)
    print("tiles", len(idx), "buildings", int(tot[0]), "trees", int(tot[1]), "road pieces", int(tot[2]), "MB", round(tot[3] / 1e6, 1))
    json.dump(sorted(idx), open(raw("tile_index.json"), "w")); json.dump({"buildings": int(tot[0]), "trees": int(tot[1])}, open(raw("stats.json"), "w"))

def bridges():
    out = []
    for r in roads():
        if r["br"] and LineString(r["p"]).length > 12:
            lo, la = to_lonlat(r["p"][:, 0], r["p"][:, 1])
            out.append(dict(p=np.round(r["p"], 1).ravel().tolist(), w=r["w"], c=r["c"], n=r["n"], l=int(r["layer"]) if r["layer"].lstrip("-").isdigit() else 1, id=r["id"]))
    for e in load("osm_rail"):
        if e["tags"].get("bridge", "no") != "no":
            p = geom_line(e["geometry"])
            if LineString(p).length > 12: out.append(dict(p=np.round(p, 1).ravel().tolist(), w=5.5, c=9, n=e["tags"].get("name", ""), l=1, id=e["id"]))
    rail = [np.round(geom_line(e["geometry"]), 1).ravel().tolist() for e in load("osm_rail") if e["tags"].get("tunnel", "no") == "no" and e["tags"].get("bridge", "no") == "no"]
    json.dump({"bridges": out, "rail": rail}, open(f"{OUT}/structures.json", "w"), separators=(",", ":")); print("bridges", len(out), "rail", len(rail))

def index():
    J = lambda n: json.load(open(raw(n + ".json")))
    ti = J("tile_index"); st = J("stats")
    json.dump({"height": J("height_index"), "water": J("water_index"), "tiles": ti, "stats": st}, open(f"{OUT}/index.json", "w"), separators=(",", ":")); print("index", len(ti), st)

for f in sys.argv[3:] or ["water", "seamask", "terrain", "buildings", "tiles", "bridges", "index"]:
    if __name__ == "__main__":
        t = time.time(); globals()[f](); print("==", f, round(time.time() - t), "s", flush=True)
