#!/usr/bin/env python3
"""Fetch real OpenStreetMap building footprints across 10 Goa regions via Overpass API.

Outputs:
  - public/data/goa-buildings-towns.json (< 850 KB target, hard cap < 950 KB)

Set OSM_CACHE_DIR to cache raw Overpass responses outside the repo when iterating.
"""
from collections import Counter
import gzip
import hashlib
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

OVERPASS_MIRRORS = [
    "https://overpass.openstreetmap.fr/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
USER_AGENT = "Goa3DGame/1.0 (OpenStreetMap Goa towns building builder)"

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")
OUT_PATH = os.path.join(DATA_DIR, "goa-buildings-towns.json")
PANAJI_PATH = os.path.join(DATA_DIR, "goa-buildings-panaji.json")
CACHE_DIR = os.environ.get("OSM_CACHE_DIR", "").strip()

GOA_BOUNDS = (14.88, 73.65, 15.80, 74.36)  # south, west, north, east
PANAJI_CORE = (15.4897, 73.8159, 15.5032, 73.8404)

TARGET_TOTAL_MIN = 2000
TARGET_TOTAL_MAX = 3000
MAX_TARGET_BYTES = 850_000
HARD_MAX_BYTES = 950_000
MAX_RING_VERTS = 10  # closed ring (last == first), <= 9 unique vertices

VALID_TYPES = {
    "villa",
    "cottage",
    "apartment",
    "commercial",
    "resort",
    "warehouse",
    "chapel",
    "temple",
}
VALID_ROOFS = {"hip", "gable", "flat", "shed", "spire"}

# Palette index 0..7 matching Goan town character:
# 0: Ochre / Mustard          4: Limewashed Ivory / Cream
# 1: Terracotta / Coral       5: Rose / Warm Peach
# 2: Indigo / Coastal Cobalt  6: Sand / Beige Concrete
# 3: Sage / Pistachio Mint    7: Slate / Industrial Grey-Blue
TOWN_SPECS = [
    {
        "id": "porvorim-betim",
        "label": "Porvorim & Betim",
        "lat": 15.520,
        "lon": 73.826,
        "bboxes": [{"box": (15.506, 73.812, 15.534, 73.840), "quota": 270}],
    },
    {
        "id": "mapusa",
        "label": "Mapusa",
        "lat": 15.593,
        "lon": 73.812,
        "bboxes": [{"box": (15.584, 73.802, 15.602, 73.822), "quota": 270}],
    },
    {
        "id": "calangute-baga",
        "label": "Calangute, Baga & Candolim",
        "lat": 15.537,
        "lon": 73.764,
        "bboxes": [{"box": (15.512, 73.752, 15.562, 73.776), "quota": 300}],
    },
    {
        "id": "anjuna-vagator",
        "label": "Anjuna, Vagator & Assagao",
        "lat": 15.587,
        "lon": 73.752,
        "bboxes": [{"box": (15.572, 73.736, 15.602, 73.768), "quota": 260}],
    },
    {
        "id": "miramar-dona-paula",
        "label": "Miramar & Dona Paula",
        "lat": 15.471,
        "lon": 73.814,
        "bboxes": [{"box": (15.452, 73.800, 15.489, 73.828), "quota": 270}],
    },
    {
        "id": "old-goa",
        "label": "Old Goa",
        "lat": 15.503,
        "lon": 73.913,
        "bboxes": [{"box": (15.496, 73.904, 15.510, 73.922), "quota": 240}],
    },
    {
        "id": "margao-colva",
        "label": "Margao & Colva",
        "lat": 15.274,
        "lon": 73.959,
        "bboxes": [
            {"box": (15.266, 73.946, 15.286, 73.972), "quota": 220},
            {"box": (15.274, 73.910, 15.286, 73.924), "quota": 90},
        ],
    },
    {
        "id": "vasco-dabolim",
        "label": "Vasco da Gama & Dabolim",
        "lat": 15.400,
        "lon": 73.814,
        "bboxes": [{"box": (15.388, 73.798, 15.412, 73.830), "quota": 280}],
    },
    {
        "id": "ponda",
        "label": "Ponda & Mangeshi",
        "lat": 15.406,
        "lon": 74.011,
        "bboxes": [
            {"box": (15.398, 73.998, 15.414, 74.024), "quota": 180},
            {"box": (15.442, 73.962, 15.454, 73.974), "quota": 90},
        ],
    },
    {
        "id": "palolem-canacona",
        "label": "Palolem & Canacona",
        "lat": 15.008,
        "lon": 74.030,
        "bboxes": [{"box": (14.996, 74.018, 15.020, 74.042), "quota": 240}],
    },
]

_MIRROR_CURSOR = 0


def stable_u01(key: str, salt: str = "") -> float:
    h = hashlib.md5(f"{key}:{salt}".encode("utf-8")).digest()
    return int.from_bytes(h[:4], "big") / 4294967295.0


def _http_get_bytes(url: str, data=None, timeout: int = 75):
    headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding", "").lower() == "gzip":
            raw = gzip.decompress(raw)
        return raw


def query_overpass(ql: str, label: str, timeout: int = 70):
    global _MIRROR_CURSOR
    payload = urllib.parse.urlencode({"data": ql}).encode("utf-8")
    n = len(OVERPASS_MIRRORS)
    start = _MIRROR_CURSOR
    _MIRROR_CURSOR = (_MIRROR_CURSOR + 1) % n
    last_err = None
    for offset in range(n):
        mirror = OVERPASS_MIRRORS[(start + offset) % n]
        for attempt in range(1, 3):
            try:
                print(f"[{label}] Querying {mirror} (attempt {attempt}) ...", flush=True)
                raw = _http_get_bytes(mirror, data=payload, timeout=timeout).decode("utf-8")
                obj = json.loads(raw)
                els = obj.get("elements", [])
                print(
                    f"[{label}] OK {mirror}: {len(els)} elements ({len(raw)/1024:.1f} KB raw)",
                    flush=True,
                )
                return els
            except Exception as exc:
                last_err = exc
                msg = str(exc)
                print(f"[{label}] WARN {mirror} attempt {attempt} failed: {msg}", flush=True)
                if any(tok in msg for tok in ("Network is unreachable", "504", "405", "403")):
                    break
                time.sleep(2 * attempt)
    raise RuntimeError(f"[{label}] All Overpass mirrors failed. Last error: {last_err}")


def fetch_osm_api_fallback(box, label: str):
    """Fallback to official OSM v0.6 map endpoint for small bboxes."""
    s, w, n, e = box
    url = f"https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}"
    print(f"[{label}] Fallback OSM API: {url}", flush=True)
    raw = _http_get_bytes(url, data=None, timeout=60)
    root = ET.fromstring(raw)
    nodes = {}
    for nd in root.findall("node"):
        nid = nd.attrib["id"]
        nodes[nid] = {"lat": float(nd.attrib["lat"]), "lon": float(nd.attrib["lon"])}
    ways_map = {}
    els = []
    for w_el in root.findall("way"):
        wid = int(w_el.attrib["id"])
        tags = {t.attrib["k"]: t.attrib["v"] for t in w_el.findall("tag")}
        nds = [nd.attrib["ref"] for nd in w_el.findall("nd")]
        geom = [nodes[r] for r in nds if r in nodes]
        ways_map[w_el.attrib["id"]] = geom
        if "building" in tags or tags.get("amenity") == "place_of_worship":
            if len(geom) >= 4:
                els.append({"type": "way", "id": wid, "tags": tags, "geometry": geom})
    for r_el in root.findall("relation"):
        rid = int(r_el.attrib["id"])
        tags = {t.attrib["k"]: t.attrib["v"] for t in r_el.findall("tag")}
        if "building" not in tags:
            continue
        members = []
        for m in r_el.findall("member"):
            if m.attrib.get("type") == "way":
                geom = ways_map.get(m.attrib["ref"], [])
                if geom:
                    members.append({"type": "way", "role": m.attrib.get("role", ""), "geometry": geom})
        if members:
            els.append({"type": "relation", "id": rid, "tags": tags, "members": members})
    print(f"[{label}] OK OSM API fallback: {len(els)} building elements", flush=True)
    return els


def fetch_subbox(town_id: str, sub_idx: int, box):
    label = f"{town_id}#{sub_idx}"
    cache_file = ""
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
        cache_file = os.path.join(CACHE_DIR, f"{town_id}_{sub_idx}.json")
        if os.path.exists(cache_file):
            with open(cache_file, "r", encoding="utf-8") as f:
                els = json.load(f)
            print(f"[{label}] CACHE HIT: {len(els)} elements", flush=True)
            return els

    s, w, n, e = box
    ql = (
        f'[out:json][timeout:55];('
        f'way["building"]({s},{w},{n},{e});'
        f'relation["building"]({s},{w},{n},{e});'
        f'way["amenity"="place_of_worship"]({s},{w},{n},{e});'
        f');out tags geom;'
    )
    try:
        els = query_overpass(ql, label, timeout=70)
    except RuntimeError:
        if (n - s) <= 0.04 and (e - w) <= 0.04:
            els = fetch_osm_api_fallback(box, label)
        else:
            raise

    if cache_file:
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(els, f, separators=(",", ":"))
    return els


def to_local_xy(ring_lonlat, ref_lat: float, ref_lon: float):
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(ref_lat))
    return [((p[0] - ref_lon) * m_lon, (p[1] - ref_lat) * m_lat) for p in ring_lonlat]


def signed_area_xy(xy):
    s = 0.0
    n = len(xy)
    for i in range(n):
        x0, y0 = xy[i]
        x1, y1 = xy[(i + 1) % n]
        s += x0 * y1 - x1 * y0
    return 0.5 * s


def ring_area_m2(ring_open):
    if len(ring_open) < 3:
        return 0.0
    ref_lat = sum(p[1] for p in ring_open) / len(ring_open)
    ref_lon = sum(p[0] for p in ring_open) / len(ring_open)
    return abs(signed_area_xy(to_local_xy(ring_open, ref_lat, ref_lon)))


def ring_centroid(ring_open):
    n = len(ring_open)
    if n == 0:
        return 0.0, 0.0
    ref_lat = sum(p[1] for p in ring_open) / n
    ref_lon = sum(p[0] for p in ring_open) / n
    xy = to_local_xy(ring_open, ref_lat, ref_lon)
    a2 = 0.0
    cx = 0.0
    cy = 0.0
    for i in range(n):
        x0, y0 = xy[i]
        x1, y1 = xy[(i + 1) % n]
        cross = x0 * y1 - x1 * y0
        a2 += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(a2) < 1e-6:
        return ref_lon, ref_lat
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(ref_lat))
    return ref_lon + (cx / (3.0 * a2)) / m_lon, ref_lat + (cy / (3.0 * a2)) / m_lat


def bbox_aspect_ratio(ring_open):
    n = len(ring_open)
    if n < 3:
        return 1.0, 0.0, 0.0
    ref_lat = sum(p[1] for p in ring_open) / n
    ref_lon = sum(p[0] for p in ring_open) / n
    xy = to_local_xy(ring_open, ref_lat, ref_lon)
    mx = sum(p[0] for p in xy) / n
    my = sum(p[1] for p in xy) / n
    cxx = sum((p[0] - mx) ** 2 for p in xy) / n
    cyy = sum((p[1] - my) ** 2 for p in xy) / n
    cxy = sum((p[0] - mx) * (p[1] - my) for p in xy) / n
    theta = 0.5 * math.atan2(2.0 * cxy, cxx - cyy)
    ct, st = math.cos(theta), math.sin(theta)
    us = [(p[0] - mx) * ct + (p[1] - my) * st for p in xy]
    vs = [-(p[0] - mx) * st + (p[1] - my) * ct for p in xy]
    length = max(us) - min(us)
    width = max(vs) - min(vs)
    short = max(0.5, min(length, width))
    long_side = max(length, width)
    return long_side / short, long_side, short


def perp_dist_xy(pt, a, b):
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    l2 = dx * dx + dy * dy
    if l2 < 1e-12:
        return math.hypot(pt[0] - a[0], pt[1] - a[1])
    t = max(0.0, min(1.0, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / l2))
    return math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy))


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _segs_intersect(a, b, c, d):
    o1 = _orient(a, b, c)
    o2 = _orient(a, b, d)
    o3 = _orient(c, d, a)
    o4 = _orient(c, d, b)
    return ((o1 > 0 and o2 < 0) or (o1 < 0 and o2 > 0)) and ((o3 > 0 and o4 < 0) or (o3 < 0 and o4 > 0))


def has_self_intersection(ring_open):
    n = len(ring_open)
    if n < 4:
        return False
    for i in range(n):
        a, b = ring_open[i], ring_open[(i + 1) % n]
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if _segs_intersect(a, b, ring_open[j], ring_open[(j + 1) % n]):
                return True
    return False


def compute_obb_ring(ring_open):
    n = len(ring_open)
    if n < 3:
        return None
    ref_lat = sum(p[1] for p in ring_open) / n
    ref_lon = sum(p[0] for p in ring_open) / n
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(ref_lat))
    xy = [((p[0] - ref_lon) * m_lon, (p[1] - ref_lat) * m_lat) for p in ring_open]
    mx = sum(p[0] for p in xy) / n
    my = sum(p[1] for p in xy) / n
    cxx = sum((p[0] - mx) ** 2 for p in xy) / n
    cyy = sum((p[1] - my) ** 2 for p in xy) / n
    cxy = sum((p[0] - mx) * (p[1] - my) for p in xy) / n
    theta = 0.5 * math.atan2(2.0 * cxy, cxx - cyy)
    ct, st = math.cos(theta), math.sin(theta)
    us = [(p[0] - mx) * ct + (p[1] - my) * st for p in xy]
    vs = [-(p[0] - mx) * st + (p[1] - my) * ct for p in xy]
    umin, umax = min(us), max(us)
    vmin, vmax = min(vs), max(vs)
    if (umax - umin) < 2.5 or (vmax - vmin) < 2.5:
        return None
    out = []
    for u, v in ((umin, vmin), (umax, vmin), (umax, vmax), (umin, vmax)):
        x = mx + u * ct - v * st
        y = my + u * st + v * ct
        out.append([round(ref_lon + x / m_lon, 5), round(ref_lat + y / m_lat, 5)])
    return out if len({tuple(p) for p in out}) >= 4 else None


def simplify_closed_ring(pts_open, max_unique: int = 9, eps_m: float = 0.45):
    pts = []
    for lon, lat in pts_open:
        if not pts or abs(pts[-1][0] - lon) > 1e-7 or abs(pts[-1][1] - lat) > 1e-7:
            pts.append([lon, lat])
    if len(pts) >= 2 and abs(pts[0][0] - pts[-1][0]) < 1e-7 and abs(pts[0][1] - pts[-1][1]) < 1e-7:
        pts.pop()
    if len(pts) < 3:
        return None

    ref_lat = sum(p[1] for p in pts) / len(pts)
    ref_lon = sum(p[0] for p in pts) / len(pts)
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(ref_lat))

    def to_xy(p):
        return ((p[0] - ref_lon) * m_lon, (p[1] - ref_lat) * m_lat)

    changed = True
    while changed and len(pts) > 3:
        changed = False
        out = []
        n = len(pts)
        for i in range(n):
            if len(out) + (n - i - 1) >= 3 and perp_dist_xy(to_xy(pts[i]), to_xy(pts[(i - 1) % n]), to_xy(pts[(i + 1) % n])) < eps_m:
                changed = True
                continue
            out.append(pts[i])
        if len(out) >= 3:
            pts = out
        else:
            break

    while len(pts) > max_unique:
        n = len(pts)
        xy = [to_xy(p) for p in pts]
        min_area = 1e30
        min_i = -1
        for i in range(n):
            a, b, c = xy[(i - 1) % n], xy[i], xy[(i + 1) % n]
            area = 0.5 * abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
            if area < min_area:
                min_area, min_i = area, i
        if min_i < 0:
            break
        pts.pop(min_i)

    rounded = []
    for lon, lat in pts:
        rp = [round(lon, 5), round(lat, 5)]
        if not rounded or rounded[-1] != rp:
            rounded.append(rp)
    if len(rounded) >= 2 and rounded[0] == rounded[-1]:
        rounded.pop()
    if len(rounded) < 3:
        return None

    xy = to_local_xy(rounded, ref_lat, ref_lon)
    sa = signed_area_xy(xy)
    if abs(sa) < 12.0:
        return None
    if sa < 0:
        rounded.reverse()

    if has_self_intersection(rounded):
        obb = compute_obb_ring(pts_open)
        if obb is None:
            return None
        rounded = obb

    if len(rounded) > max_unique:
        rounded = rounded[:max_unique]
    closed = rounded + [list(rounded[0])]
    if len(closed) < 4 or len(closed) > MAX_RING_VERTS:
        return None
    return closed


def stitch_outer_ways(segments, tol_deg: float = 0.00012):
    unused = [list(s) for s in segments if len(s) >= 2]
    chains = []
    tol2 = tol_deg * tol_deg

    def d2(a, b):
        return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2

    while unused:
        chain = unused.pop(0)
        changed = True
        while changed:
            changed = False
            if len(chain) >= 4 and d2(chain[0], chain[-1]) <= tol2:
                break
            best_i, best_mode, best_d = -1, None, tol2
            for i, seg in enumerate(unused):
                for dist, mode in (
                    (d2(chain[-1], seg[0]), "append"),
                    (d2(chain[-1], seg[-1]), "append_rev"),
                    (d2(chain[0], seg[-1]), "prepend"),
                    (d2(chain[0], seg[0]), "prepend_rev"),
                ):
                    if dist <= best_d:
                        best_d, best_i, best_mode = dist, i, mode
            if best_i >= 0:
                seg = unused.pop(best_i)
                if best_mode == "append":
                    chain.extend(seg[1:])
                elif best_mode == "append_rev":
                    chain.extend(reversed(seg[:-1]))
                elif best_mode == "prepend":
                    chain = seg[:-1] + chain
                else:
                    chain = list(reversed(seg[1:])) + chain
                changed = True
        chains.append(chain)
    return chains


def extract_outer_ring(el):
    if el.get("type") == "way":
        geom = el.get("geometry") or []
        if len(geom) < 4:
            return None
        return [[pt["lon"], pt["lat"]] for pt in geom]
    if el.get("type") == "relation":
        outer_segs = []
        for m in el.get("members") or []:
            if m.get("type") == "way" and m.get("role", "outer") in ("outer", ""):
                geom = m.get("geometry") or []
                if len(geom) >= 2:
                    outer_segs.append([[pt["lon"], pt["lat"]] for pt in geom])
        if not outer_segs:
            return None
        best, best_area = None, 0.0
        for ch in stitch_outer_ways(outer_segs):
            if len(ch) >= 4 and math.hypot(ch[0][0] - ch[-1][0], ch[0][1] - ch[-1][1]) <= 0.0002:
                a = ring_area_m2(ch[:-1])
                if a > best_area:
                    best_area, best = a, ch
        return best
    return None


def inside_bbox(lat, lon, box):
    s, w, n, e = box
    return s <= lat <= n and w <= lon <= e


def parse_height_m(tags):
    raw = (tags.get("height") or tags.get("building:height") or "").strip().lower().replace(",", ".")
    if not raw:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)\s*(ft|feet|'|m|meter|meters|metre|metres)?", raw)
    if not m:
        return None
    val = float(m.group(1))
    if (m.group(2) or "m") in ("ft", "feet", "'"):
        val *= 0.3048
    return max(3.2, min(42.0, val)) if 2.2 <= val <= 65.0 else None


def parse_levels(tags):
    raw = (tags.get("building:levels") or "").strip()
    m = re.search(r"(\d+(?:\.\d+)?)", raw) if raw else None
    if not m:
        return None
    val = float(m.group(1))
    return val if 0.5 <= val <= 16.0 else None


def clean_short_name(raw: str):
    if not raw:
        return ""
    s = re.sub(r"\s+", " ", raw).strip()
    if len(s) < 3 or s.isdigit() or re.fullmatch(r"[A-Za-z]-?\d+", s):
        return ""
    if s.lower() in {"building", "house", "home", "shop", "flat", "office", "residence", "bldg"}:
        return ""
    if len(s) > 42:
        s2 = re.sub(r"\s*\([^)]*\)", "", s).strip()
        s = s2 if 3 <= len(s2) <= 42 else s[:39].rstrip(" ,-/(") + "..."
    return s


def is_worship_name(name_low: str, kind: str) -> bool:
    if not name_low:
        return False
    if re.search(
        r"\b(view|road|rd|street|lane|residency|apartments?|apts?|heights|tower|towers|plaza|arcade|enclave|colony|hotel|inn|cafe|bar|restaurant|shop|store|pharmacy|clinic|hospital|school|college|bank|atm|hall|parking|complex|sadan|bhavan|niwas|villa|house|largo|square|circle|chowk)\b",
        name_low,
    ):
        return False
    if kind == "temple":
        return bool(
            re.search(
                r"\b(temple|mandir|devalaya|devasthan|devastan|sansthan|saunsthan|mangeshi|manguesh|shanta\s*durga|shantadurga|mahadev|hanuman|maruti|durga|saibaba|vithoba|dattatreya|kalika|kamakshi|mahalaxmi|sateri|bhagwati|rameshwar|naguesh|mahalsa|vetal)\b",
                name_low,
            )
        )
    return bool(
        re.search(
            r"\b(church|chapel|capela|cathedral|basilica|igreja|oratory|bom\s*jesus|se\s*cathedral|our\s*lady|nossa\s*senhora|sacred\s*heart|immaculate\s*conception)\b",
            name_low,
        )
    )


def classify_building(tags, area: float, aspect: float, town_id: str, sub_idx: int, osm_id: str, name: str):
    b = (tags.get("building") or "").strip().lower()
    amenity = (tags.get("amenity") or "").strip().lower()
    religion = (tags.get("religion") or "").strip().lower()
    tourism = (tags.get("tourism") or "").strip().lower()
    shop = (tags.get("shop") or "").strip().lower()
    office = (tags.get("office") or "").strip().lower()
    historic = (tags.get("historic") or "").strip().lower()
    heritage = (tags.get("heritage") or "").strip().lower()
    name_low = name.lower()
    levels = parse_levels(tags)
    raw_h = parse_height_m(tags)
    u = stable_u01(osm_id, "type")
    u2 = stable_u01(osm_id, "roof")
    u3 = stable_u01(osm_id, "col")

    is_colva = town_id == "margao-colva" and sub_idx == 1
    is_mangeshi = town_id == "ponda" and sub_idx == 1

    # 1. Explicit worship
    worship_tag = (
        amenity == "place_of_worship"
        or b in {"temple", "shrine", "church", "chapel", "cathedral", "basilica", "religious"}
    )
    is_muslim = religion == "muslim" or b == "mosque" or bool(re.search(r"\b(mosque|masjid|dargah)\b", name_low))
    if not is_muslim:
        if (
            b in {"temple", "shrine"}
            or (worship_tag and religion == "hindu")
            or (
                b not in {"apartments", "hotel", "resort", "commercial", "retail", "office", "warehouse", "industrial"}
                and is_worship_name(name_low, "temple")
            )
        ):
            h = raw_h if raw_h else (levels * 3.8 + 3.0 if levels else (15.5 if area >= 260 else 10.5 + 3.2 * u2))
            c = 4 if u3 < 0.45 else (0 if u3 < 0.78 else 1)
            return "temple", "spire", round(max(6.5, min(24.0, h)), 1), c, 100

        if (
            b in {"church", "chapel", "cathedral", "basilica"}
            or (worship_tag and religion == "christian")
            or (
                b not in {"apartments", "hotel", "resort", "commercial", "retail", "office", "warehouse", "industrial"}
                and is_worship_name(name_low, "chapel")
            )
        ):
            is_grand = area >= 420 or b in {"cathedral", "basilica"} or (raw_h is not None and raw_h >= 14.0)
            r = "spire" if is_grand else ("gable" if u2 < 0.85 else "spire")
            if raw_h:
                h = raw_h
            elif is_grand:
                h = 15.0 + 4.5 * u2
            elif levels:
                h = levels * 3.8 + 2.2
            else:
                h = 8.8 + 3.8 * u2
            c = 4 if u3 < 0.78 else (0 if u3 < 0.90 else 2)
            return "chapel", r, round(max(6.8, min(28.0, h)), 1), c, 100

    # 2. Hotels / Resorts
    if (
        b in {"hotel", "resort", "motel", "guest_house", "hostel", "chalet"}
        or tourism in {"hotel", "resort", "guest_house", "hostel", "chalet", "motel"}
        or (
            re.search(r"\b(resort|resorts|boutique\s+hotel|beach\s+club|retreat|suites|inn)\b", name_low)
            and b not in {"apartments", "warehouse", "industrial"}
        )
    ):
        t = "villa" if (tourism == "villa" and area < 240) else "resort"
        is_tall = (raw_h and raw_h >= 13.0) or (levels and levels >= 4)
        r = "flat" if (is_tall or (area >= 700 and u2 < 0.5)) else ("hip" if u2 < 0.8 else "gable")
        h = raw_h if raw_h else (levels * 3.25 + 0.8 if levels else (7.0 + 5.0 * u2 if area >= 220 else 5.2 + 2.8 * u2))
        c = 4 if u3 < 0.42 else (1 if u3 < 0.68 else (6 if u3 < 0.84 else 0))
        return t, r, round(max(4.4, min(24.0, h)), 1), c, 84

    # 3. Industrial / Warehouse / Port Godown
    if (
        b in {"industrial", "warehouse", "hangar", "factory", "manufacture", "shed", "barn", "farm_auxiliary", "garages"}
        or (
            town_id == "vasco-dabolim"
            and re.search(
                r"\b(port|godown|depot|warehouse|hangar|cargo|terminal|workshop|dock|shipyard|factory|works|plant|logistics|silo)\b",
                name_low,
            )
        )
    ):
        r = "shed" if u2 < 0.82 else "flat"
        h = raw_h if raw_h else (levels * 4.2 if levels else (6.0 + 3.4 * u2))
        c = 7 if u3 < 0.68 else (6 if u3 < 0.86 else 1)
        return "warehouse", r, round(max(4.2, min(14.0, h)), 1), c, 70

    # 4. Commercial / Retail / Office / Civic
    is_comm = (
        b in {
            "commercial", "retail", "office", "supermarket", "mall", "kiosk", "shop",
            "market", "marketplace", "bank", "restaurant", "cafe", "public", "civic",
            "government", "hospital", "clinic", "school", "college", "university",
            "train_station", "transportation", "stadium",
        }
        or bool(shop)
        or bool(office)
        or amenity in {
            "bank", "marketplace", "restaurant", "cafe", "cinema", "clinic", "hospital",
            "school", "college", "university", "bus_station", "townhall", "courthouse",
            "police", "post_office", "library", "fuel", "ferry_terminal", "arts_centre",
            "community_centre",
        }
        or bool(
            re.search(
                r"\b(university|college|school|community\s+centre|community\s+center|science\s+block|library|hospital|stadium|auditorium|museum|office|bank|market)\b",
                name_low,
            )
            and b not in {"apartments", "warehouse", "industrial"}
        )
    )
    if is_comm:
        if (
            town_id in ("calangute-baga", "anjuna-vagator", "palolem-canacona")
            and amenity in ("restaurant", "cafe", "bar")
            and area < 180
        ):
            t = "resort" if u < 0.50 else "cottage"
            r = "hip" if t == "resort" else "gable"
            h = raw_h if raw_h else (levels * 3.3 if levels else (4.6 + 2.2 * u2))
            c = [4, 1, 0, 2][int(u3 * 4) % 4]
            return t, r, round(max(3.8, min(9.5, h)), 1), c, 70

        if town_id == "old-goa" and (historic or heritage or "museum" in name_low or "convent" in name_low):
            h = raw_h if raw_h else (levels * 3.8 + 0.8 if levels else (8.8 + 3.2 * u2))
            c = 4 if u3 < 0.50 else (0 if u3 < 0.82 else 1)
            return "villa", "hip", round(max(6.2, min(15.0, h)), 1), c, 88

        if raw_h:
            h = raw_h
        elif levels:
            h = levels * 3.5 + 0.7
        elif b == "kiosk" or area < 55:
            h = 4.2 + 1.4 * u2
        elif area >= 480:
            h = 10.5 + 6.5 * u2
        else:
            h = 7.4 + 4.8 * u2
        r = "flat" if (h >= 9.0 or b in {"office", "supermarket", "mall", "hospital"} or u2 < 0.62) else ("hip" if u2 < 0.84 else "gable")
        if town_id in ("margao-colva", "mapusa", "vasco-dabolim", "porvorim-betim"):
            c = [6, 5, 0, 7, 1, 4][int(u3 * 6) % 6]
        else:
            c = [0, 1, 4, 6, 3, 5][int(u3 * 6) % 6]
        return "commercial", r, round(max(3.8, min(26.0, h)), 1), c, 74

    # 5. Apartments / Dormitory / Tall Residential
    if (
        b in {"apartments", "dormitory"}
        or (b in {"residential", "yes", ""} and ((levels is not None and levels >= 3) or (raw_h is not None and raw_h >= 10.5)))
        or (b == "residential" and area >= 360)
        or re.search(r"\b(apartments?|apts?|residency|enclave|heights|towers?|greens|meadows|chs)\b", name_low)
    ):
        if raw_h:
            h = raw_h
        elif levels:
            h = levels * 3.1 + 0.9
        elif town_id in ("miramar-dona-paula", "porvorim-betim", "margao-colva", "vasco-dabolim"):
            h = 12.2 + 8.8 * u2 if area >= 280 else 10.5 + 5.2 * u2
        else:
            h = 10.2 + 5.6 * u2
        r = "flat" if (h >= 11.2 or u2 < 0.82) else "hip"
        c = [6, 5, 4, 0, 3, 7][int(u3 * 6) % 6]
        return "apartment", r, round(max(9.0, min(32.0, h)), 1), c, 65

    # 6. Houses / Bungalows / Villas / Cottages
    if b in {"house", "detached", "bungalow", "villa", "semidetached_house", "terrace", "cabin", "hut", "static_caravan"}:
        if b in {"cabin", "hut"} or (area < 155 and (levels is None or levels <= 1.2)):
            h = raw_h if raw_h else (3.9 + 1.5 * u2)
            c = [4, 0, 1, 3, 5][int(u3 * 5) % 5]
            return "cottage", ("gable" if u2 < 0.68 else "hip"), round(max(3.5, min(6.2, h)), 1), c, 54
        if b == "villa" or area >= 175 or (levels is not None and levels >= 2) or town_id in ("anjuna-vagator", "old-goa"):
            h = raw_h if raw_h else (levels * 3.3 + 0.5 if levels else (5.8 + 2.6 * u2))
            c = [0, 1, 2, 3, 4, 5][int(u3 * 6) % 6]
            return "villa", ("hip" if u2 < 0.72 else "gable"), round(max(4.8, min(10.5, h)), 1), c, 56
        h = raw_h if raw_h else (4.0 + 1.7 * u2)
        c = [4, 0, 1, 3, 6][int(u3 * 5) % 5]
        return "cottage", ("gable" if u2 < 0.65 else "hip"), round(max(3.6, min(6.4, h)), 1), c, 52

    # 7. Balanced fallback for building=yes using area, aspect ratio, and Goan town zone
    priority = 30 + (22 if name else 0) + (18 if (raw_h or levels) else 0)

    if town_id == "old-goa":
        if area >= 145:
            t, r, h = "villa", ("hip" if u2 < 0.76 else "gable"), 6.2 + 2.6 * u2
        else:
            t, r, h = "cottage", ("gable" if u2 < 0.72 else "hip"), 4.1 + 1.6 * u2
        c = [0, 4, 1, 2, 5, 3][int(u3 * 6) % 6]

    elif town_id == "anjuna-vagator":
        if area >= 380 and u < 0.35:
            t, r, h = "resort", ("hip" if u2 < 0.75 else "flat"), 6.8 + 3.2 * u2
        elif area >= 145 or u < 0.50:
            t, r, h = "villa", ("hip" if u2 < 0.7 else "gable"), 5.8 + 2.6 * u2
        elif u < 0.88:
            t, r, h = "cottage", ("gable" if u2 < 0.68 else "hip"), 3.9 + 1.6 * u2
        else:
            t, r, h = "commercial", ("hip" if u2 < 0.5 else "flat"), 6.0 + 2.8 * u2
        c = [0, 1, 2, 3, 4, 5][int(u3 * 6) % 6]

    elif town_id == "calangute-baga":
        if area >= 440:
            t = "resort" if u < 0.50 else ("apartment" if u < 0.80 else "commercial")
            r = "flat" if (t == "apartment" or (t == "resort" and u2 < 0.35)) else "hip"
            h = (11.2 + 5.8 * u2) if t == "apartment" else (7.0 + 4.8 * u2)
        elif area >= 195:
            t = "resort" if u < 0.32 else ("villa" if u < 0.72 else "commercial")
            r = "hip" if t != "commercial" else ("flat" if u2 < 0.55 else "hip")
            h = 6.2 + 3.2 * u2
        else:
            t = "cottage" if u < 0.48 else ("villa" if u < 0.82 else "resort")
            r = "gable" if t == "cottage" else "hip"
            h = 4.0 + 1.6 * u2 if t == "cottage" else 5.6 + 2.2 * u2
        c = [4, 1, 0, 5, 6, 3, 2][int(u3 * 7) % 7]

    elif town_id == "palolem-canacona":
        if area >= 290:
            t = "resort" if u < 0.48 else ("commercial" if u < 0.78 else "villa")
            r = "hip" if t != "commercial" else "flat"
            h = 5.8 + 3.2 * u2
        elif area >= 140:
            t = "villa" if u < 0.42 else ("resort" if u < 0.66 else "cottage")
            r = "hip" if t != "cottage" else "gable"
            h = 5.2 + 2.4 * u2 if t != "cottage" else 4.2 + 1.5 * u2
        else:
            t = "cottage" if u < 0.72 else "villa"
            r = "gable" if u2 < 0.75 else "hip"
            h = 3.8 + 1.6 * u2
        c = [4, 0, 1, 3, 2, 5][int(u3 * 6) % 6]

    elif town_id == "vasco-dabolim":
        if (area >= 560 and aspect >= 1.5) or (area >= 900 and u < 0.65) or (aspect >= 2.5 and area >= 240):
            t, r, h = "warehouse", ("shed" if u2 < 0.82 else "flat"), 5.8 + 3.4 * u2
            c = 7 if u3 < 0.72 else 6
        elif area >= 280:
            t = "apartment" if u < 0.48 else ("commercial" if u < 0.78 else "warehouse")
            r = "shed" if t == "warehouse" else "flat"
            h = (11.5 + 8.5 * u2) if t == "apartment" else (8.4 + 4.8 * u2 if t == "commercial" else 6.4 + 2.6 * u2)
            c = [6, 7, 5, 4, 0][int(u3 * 5) % 5]
        elif area >= 150:
            t = "commercial" if u < 0.34 else ("apartment" if u < 0.60 else "villa")
            r = "hip" if t == "villa" else "flat"
            h = 10.2 + 4.2 * u2 if t == "apartment" else (6.5 + 3.0 * u2)
            c = [6, 7, 4, 1, 5][int(u3 * 5) % 5]
        else:
            t = "cottage" if u < 0.56 else ("commercial" if u < 0.80 else "villa")
            r = "gable" if t == "cottage" else ("hip" if t == "villa" else "flat")
            h = 4.2 + 1.6 * u2 if t == "cottage" else 5.8 + 2.2 * u2
            c = [6, 4, 7, 0, 5][int(u3 * 5) % 5]

    elif town_id == "margao-colva" and is_colva:
        if area >= 280:
            t = "resort" if u < 0.55 else "apartment"
            r = "hip" if t == "resort" else "flat"
            h = 6.8 + 3.8 * u2 if t == "resort" else 11.2 + 4.8 * u2
        elif area >= 145:
            t = "villa" if u < 0.50 else "resort"
            r = "hip"
            h = 5.8 + 2.6 * u2
        else:
            t = "cottage" if u < 0.66 else "villa"
            r = "gable" if t == "cottage" else "hip"
            h = 4.0 + 1.6 * u2
        c = [4, 1, 0, 3, 5, 2][int(u3 * 6) % 6]

    elif town_id in ("margao-colva", "mapusa"):
        if area >= 360:
            t = "commercial" if u < 0.48 else "apartment"
            r = "flat"
            h = (12.0 + 9.0 * u2) if t == "apartment" else (8.8 + 6.4 * u2)
        elif area >= 180 or aspect >= 1.75:
            t = "commercial" if (u < 0.52 or aspect >= 1.9) else ("apartment" if u < 0.78 else "villa")
            r = "hip" if t == "villa" else ("flat" if u2 < 0.78 else "hip")
            h = (10.5 + 5.0 * u2) if t == "apartment" else (7.6 + 4.2 * u2 if t == "commercial" else 6.6 + 2.4 * u2)
        else:
            t = "commercial" if u < 0.30 else ("villa" if u < 0.62 else "cottage")
            r = "gable" if t == "cottage" else ("hip" if t == "villa" else "flat")
            h = 4.2 + 1.6 * u2 if t == "cottage" else 6.4 + 2.6 * u2
        c = [0, 5, 6, 1, 4, 3, 7][int(u3 * 7) % 7]

    elif town_id in ("porvorim-betim", "miramar-dona-paula"):
        if area >= 340:
            t = "apartment" if u < 0.56 else ("commercial" if u < 0.78 else "resort")
            r = "flat" if t != "resort" else "hip"
            h = (12.5 + 9.5 * u2) if t == "apartment" else (8.5 + 5.0 * u2)
        elif area >= 155:
            t = "villa" if u < 0.52 else ("apartment" if u < 0.76 else "commercial")
            r = "hip" if t == "villa" else "flat"
            h = (10.8 + 4.8 * u2) if t == "apartment" else (6.4 + 2.8 * u2)
        else:
            t = "villa" if u < 0.42 else ("cottage" if u < 0.84 else "commercial")
            r = "gable" if t == "cottage" else ("hip" if t == "villa" else "flat")
            h = 4.2 + 1.6 * u2 if t == "cottage" else 6.0 + 2.2 * u2
        c = [0, 3, 4, 5, 6, 1, 2][int(u3 * 7) % 7]

    else:  # ponda
        if is_mangeshi:
            if area >= 240:
                t, r, h = "villa", "hip", 6.2 + 2.4 * u2
            else:
                t, r, h = ("cottage", "gable", 4.0 + 1.6 * u2) if u < 0.62 else ("villa", "hip", 5.8 + 2.0 * u2)
            c = [4, 0, 1, 3, 5][int(u3 * 5) % 5]
        else:
            if area >= 320:
                t = "apartment" if u < 0.46 else "commercial"
                r = "flat"
                h = (11.2 + 5.6 * u2) if t == "apartment" else (8.2 + 4.2 * u2)
            elif area >= 165:
                t = "commercial" if u < 0.36 else ("villa" if u < 0.78 else "apartment")
                r = "hip" if t == "villa" else "flat"
                h = 6.6 + 2.6 * u2 if t != "apartment" else 10.6 + 3.6 * u2
            else:
                t = "cottage" if u < 0.56 else "villa"
                r = "gable" if t == "cottage" else "hip"
                h = 4.1 + 1.6 * u2 if t == "cottage" else 5.8 + 2.0 * u2
            c = [0, 4, 5, 6, 3, 1][int(u3 * 6) % 6]

    if raw_h:
        h = raw_h
    elif levels:
        floor_h = 3.5 if t == "commercial" else (3.1 if t == "apartment" else 3.3)
        h = levels * floor_h + 0.6

    return t, r, round(max(3.5, min(32.0, h)), 1), c, priority


def select_representative(candidates, box, quota: int, town_id: str, sub_idx: int):
    """Select well-distributed buildings preserving landmarks, named sites, and balanced archetype mix."""
    if len(candidates) <= quota:
        return candidates

    is_heritage_belt = town_id == "old-goa" or (town_id == "ponda" and sub_idx == 1)
    cap_each = 18 if is_heritage_belt else 10

    temples = sorted(
        [c for c in candidates if c["t"] == "temple"],
        key=lambda c: (0 if c["_n"] else 1, -c["_area"]),
    )[:cap_each]
    chapels = sorted(
        [c for c in candidates if c["t"] == "chapel"],
        key=lambda c: (0 if c["_n"] else 1, -c["_area"]),
    )[:cap_each]
    kept = temples + chapels
    kept_ids = {c["_key"] for c in kept}

    # Keep notable named buildings (up to 22% of remaining quota), skipping excess worship duplicates
    remaining_quota = quota - len(kept)
    named_cap = int(remaining_quota * 0.22)
    named_pool = sorted(
        [c for c in candidates if c["_key"] not in kept_ids and c["_n"] and c["t"] not in ("temple", "chapel")],
        key=lambda c: (-c["_priority"], -c["_area"]),
    )
    for c in named_pool[:named_cap]:
        kept.append(c)
        kept_ids.add(c["_key"])

    # Stratified spatial grid across the sub-box, unbiased by archetype so street fabric stays authentic
    s, w, n, e = box
    nx, ny = 18, 18
    cells = {}
    for c in candidates:
        if c["_key"] in kept_ids or c["t"] in ("temple", "chapel"):
            continue
        gx = min(nx - 1, max(0, int((c["_lon"] - w) / max(1e-6, e - w) * nx)))
        gy = min(ny - 1, max(0, int((c["_lat"] - s) / max(1e-6, n - s) * ny)))
        cells.setdefault((gx, gy), []).append(c)

    for arr in cells.values():
        arr.sort(
            key=lambda c: (
                -stable_u01(c["_key"], "cell_mix") * (1.0 + 0.015 * min(c["_priority"], 80)),
            )
        )

    cell_keys = sorted(cells.keys())
    round_num = 0
    while len(kept) < quota:
        picked_any = False
        for k in sorted(cell_keys, key=lambda key: stable_u01(f"{key[0]},{key[1]}", f"r{round_num}")):
            arr = cells[k]
            if not arr:
                continue
            item = arr.pop(0)
            kept.append(item)
            kept_ids.add(item["_key"])
            picked_any = True
            if len(kept) >= quota:
                break
        if not picked_any:
            break
        round_num += 1

    return kept[:quota]


def validate_output(data, raw_bytes: int):
    errors = []
    if raw_bytes >= HARD_MAX_BYTES:
        errors.append(f"File size {raw_bytes} >= hard limit {HARD_MAX_BYTES}")
    if "meta" not in data or "towns" not in data:
        return ["Missing top-level meta/towns keys"]

    total = 0
    ps, pw, pn, pe = PANAJI_CORE
    gs, gw, gn, ge = GOA_BOUNDS

    for town in data["towns"]:
        tid = town.get("id")
        blds = town.get("buildings", [])
        if not blds:
            errors.append(f"Town {tid} has 0 buildings")
        for idx, b in enumerate(blds):
            total += 1
            ring = b.get("ring")
            if not isinstance(ring, list) or len(ring) < 4 or len(ring) > MAX_RING_VERTS:
                errors.append(f"{tid}[{idx}] invalid ring len")
                continue
            if ring[0] != ring[-1]:
                errors.append(f"{tid}[{idx}] ring not closed")
            for pt in ring:
                lon, lat = pt[0], pt[1]
                if not (gs <= lat <= gn and gw <= lon <= ge):
                    errors.append(f"{tid}[{idx}] coord outside Goa: {pt}")
            clon = sum(p[0] for p in ring[:-1]) / (len(ring) - 1)
            clat = sum(p[1] for p in ring[:-1]) / (len(ring) - 1)
            if ps <= clat <= pn and pw <= clon <= pe:
                errors.append(f"{tid}[{idx}] overlaps Panaji core: ({clat:.5f},{clon:.5f})")
            if ring_area_m2(ring[:-1]) < 10.0:
                errors.append(f"{tid}[{idx}] tiny degenerate ring area")
            if has_self_intersection(ring[:-1]):
                errors.append(f"{tid}[{idx}] self-intersecting ring")
            if b.get("t") not in VALID_TYPES:
                errors.append(f"{tid}[{idx}] invalid type {b.get('t')}")
            if b.get("r") not in VALID_ROOFS:
                errors.append(f"{tid}[{idx}] invalid roof {b.get('r')}")
            c = b.get("c")
            if not isinstance(c, int) or not (0 <= c <= 7):
                errors.append(f"{tid}[{idx}] invalid palette c={c}")
            h = b.get("h")
            if not isinstance(h, (int, float)) or not (3.0 <= h <= 45.0):
                errors.append(f"{tid}[{idx}] invalid height h={h}")

    if total != data["meta"].get("count"):
        errors.append(f"meta.count {data['meta'].get('count')} != actual {total}")
    return errors


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    global_seen_ids = set()
    global_centroids = set()
    if os.path.exists(PANAJI_PATH):
        with open(PANAJI_PATH, "r", encoding="utf-8") as f:
            panaji_n = len(json.load(f).get("buildings", []))
        print(f"Excluding Panaji core ({panaji_n} existing buildings).", flush=True)

    towns_out = []
    total_raw_fetched = 0

    for spec in TOWN_SPECS:
        tid = spec["id"]
        town_selected = []
        raw_count_town = 0

        for sub_idx, sb in enumerate(spec["bboxes"]):
            box = sb["box"]
            quota = sb["quota"]
            els = fetch_subbox(tid, sub_idx, box)
            raw_count_town += len(els)
            total_raw_fetched += len(els)

            candidates = []
            for el in els:
                osm_key = f"{el.get('type')}/{el.get('id')}"
                if osm_key in global_seen_ids:
                    continue
                tags = el.get("tags") or {}
                b_tag = (tags.get("building") or "").strip().lower()
                if b_tag in {"no", "ruins", "collapsed", "demolished", "roof", "bridge"}:
                    continue
                if tags.get("location") == "underground" or tags.get("layer") in ("-1", "-2"):
                    continue

                raw_ring = extract_outer_ring(el)
                if not raw_ring or len(raw_ring) < 4:
                    continue
                ring_open = raw_ring[:-1] if raw_ring[0] == raw_ring[-1] else raw_ring
                if len(ring_open) < 3:
                    continue
                area = ring_area_m2(ring_open)
                if area < 24.0 or area > 22000.0:
                    continue
                clon, clat = ring_centroid(ring_open)
                if not inside_bbox(clat, clon, GOA_BOUNDS) or not inside_bbox(clat, clon, box):
                    continue
                if inside_bbox(clat, clon, PANAJI_CORE):
                    continue
                ckey = (round(clon, 4), round(clat, 4))
                if ckey in global_centroids:
                    continue

                closed_ring = simplify_closed_ring(ring_open, max_unique=MAX_RING_VERTS - 1, eps_m=0.45)
                if not closed_ring:
                    continue
                final_area = ring_area_m2(closed_ring[:-1])
                if final_area < 20.0 or final_area > 22000.0:
                    continue

                aspect, _, short_side = bbox_aspect_ratio(closed_ring[:-1])
                name = clean_short_name(tags.get("name") or tags.get("name:en") or "")
                if short_side < 2.3 and not name and tags.get("amenity") != "place_of_worship":
                    continue

                t, r, h, c, priority = classify_building(
                    tags, final_area, aspect, tid, sub_idx, osm_key, name
                )

                rec = {
                    "ring": closed_ring,
                    "h": h,
                    "t": t,
                    "r": r,
                    "c": c,
                    "_key": osm_key,
                    "_ckey": ckey,
                    "_lon": clon,
                    "_lat": clat,
                    "_area": final_area,
                    "_priority": priority,
                    "_n": name,
                }
                if name:
                    rec["n"] = name
                candidates.append(rec)

            picked = select_representative(candidates, box, quota, tid, sub_idx)
            for item in picked:
                global_seen_ids.add(item["_key"])
                global_centroids.add(item["_ckey"])
                town_selected.append(item)

            if not CACHE_DIR:
                time.sleep(1.4)

        clean_buildings = []
        t_counts = Counter()
        for item in town_selected:
            out_b = {
                "ring": item["ring"],
                "h": item["h"],
                "t": item["t"],
                "r": item["r"],
                "c": item["c"],
            }
            if "n" in item:
                out_b["n"] = item["n"]
            clean_buildings.append(out_b)
            t_counts[item["t"]] += 1

        towns_out.append(
            {
                "id": tid,
                "label": spec["label"],
                "lat": spec["lat"],
                "lon": spec["lon"],
                "buildings": clean_buildings,
            }
        )
        print(
            f"  => {tid}: kept {len(clean_buildings)} / {raw_count_town} raw | {dict(sorted(t_counts.items()))}",
            flush=True,
        )

    result = {
        "meta": {
            "source": "OSM Overpass",
            "count": sum(len(t["buildings"]) for t in towns_out),
            "towns": [t["id"] for t in towns_out],
        },
        "towns": towns_out,
    }
    encoded = json.dumps(result, separators=(",", ":"), ensure_ascii=False).encode("utf-8")

    while len(encoded) > MAX_TARGET_BYTES:
        biggest = max(towns_out, key=lambda tw: len(tw["buildings"]))
        if len(biggest["buildings"]) <= 120:
            break
        blds = biggest["buildings"]
        drop_idx = next(
            (i for i in range(len(blds) - 1, -1, -1) if blds[i]["t"] not in ("temple", "chapel") and "n" not in blds[i]),
            len(blds) - 1,
        )
        blds.pop(drop_idx)
        result["meta"]["count"] = sum(len(tw["buildings"]) for tw in towns_out)
        encoded = json.dumps(result, separators=(",", ":"), ensure_ascii=False).encode("utf-8")

    errors = validate_output(result, len(encoded))
    if errors:
        print("VALIDATION FAILED:", flush=True)
        for err in errors[:30]:
            print("  -", err, flush=True)
        sys.exit(1)

    with open(OUT_PATH, "wb") as f:
        f.write(encoded)

    print("\n=== SUMMARY ===", flush=True)
    print(f"Output: {OUT_PATH}", flush=True)
    print(f"Size:   {len(encoded)} bytes ({len(encoded)/1024:.1f} KB)", flush=True)
    print(f"Total raw Overpass elements scanned: {total_raw_fetched}", flush=True)
    print(f"Total selected buildings: {result['meta']['count']} (target {TARGET_TOTAL_MIN}..{TARGET_TOTAL_MAX})", flush=True)
    arch_all = Counter()
    roof_all = Counter()
    named_total = 0
    for tw in towns_out:
        tc = Counter(b["t"] for b in tw["buildings"])
        rc = Counter(b["r"] for b in tw["buildings"])
        nm = sum(1 for b in tw["buildings"] if "n" in b)
        named_total += nm
        arch_all.update(tc)
        roof_all.update(rc)
        print(f"  {tw['id']:20s} n={len(tw['buildings']):3d} named={nm:2d} | {dict(sorted(tc.items()))}", flush=True)
    print(f"Archetypes total: {dict(sorted(arch_all.items()))}", flush=True)
    print(f"Roofs total:      {dict(sorted(roof_all.items()))}", flush=True)
    print(f"Named buildings:  {named_total}", flush=True)
    print("Validation: PASS", flush=True)


if __name__ == "__main__":
    main()
