#!/usr/bin/env python3
"""Fetch real Goa river/estuary water polygons, coastline & Panaji building footprints via Overpass.

Outputs:
  - public/data/goa-water-polys.json   (< 450 KB)
  - public/data/goa-buildings-panaji.json (< 350 KB)
"""
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request

OVERPASS_MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
USER_AGENT = "Goa3DGame/1.0 (OpenStreetMap Goa geospatial builder)"

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")
os.makedirs(DATA_DIR, exist_ok=True)

# Coordinate bounds per spec
WATER_BBOX = (14.88, 73.67, 15.80, 74.35)  # south, west, north, east
PANAJI_BBOX = (15.490, 73.816, 15.505, 73.840)

TARGET_RIVERS = [
    "Mandovi",
    "Zuari",
    "Chapora",
    "Mapusa",
    "Sal",
    "Cumbarjua",
    "Terekhol",
    "Baga",
]

# Typical estuarine half-widths (m) used only if a named river has no OSM water polygon
FALLBACK_RIVER_HALF_WIDTH_M = {
    "Mandovi": 180.0,
    "Zuari": 210.0,
    "Chapora": 110.0,
    "Mapusa": 70.0,
    "Sal": 75.0,
    "Cumbarjua": 60.0,
    "Terekhol": 110.0,
    "Baga": 38.0,
}

MAX_WATER_BYTES = 450_000
MAX_BUILDINGS_BYTES = 350_000


def load_goa_meta():
    with open(os.path.join(DATA_DIR, "goa-meta.json"), "r", encoding="utf-8") as f:
        return json.load(f)


def query_overpass(ql: str, label: str, timeout: int = 90):
    payload = urllib.parse.urlencode({"data": ql}).encode("utf-8")
    last_err = None
    for mirror in OVERPASS_MIRRORS:
        for attempt in range(1, 3):
            try:
                print(f"[{label}] Querying {mirror} (attempt {attempt}) ...")
                req = urllib.request.Request(
                    mirror,
                    data=payload,
                    headers={"User-Agent": USER_AGENT},
                )
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    raw = resp.read().decode("utf-8")
                    obj = json.loads(raw)
                    els = obj.get("elements", [])
                    print(
                        f"[{label}] OK {mirror}: {len(els)} elements ({len(raw)/1024:.1f} KB raw)"
                    )
                    return els, mirror
            except Exception as exc:
                last_err = exc
                print(f"[{label}] WARN {mirror} attempt {attempt} failed: {exc}")
                time.sleep(2 * attempt)
    raise RuntimeError(f"[{label}] All Overpass mirrors failed. Last error: {last_err}")


def to_local_m(lon: float, lat: float, origin_lon: float, origin_lat: float):
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(origin_lat))
    return (lon - origin_lon) * m_lon, (lat - origin_lat) * m_lat


def rdp_lonlat(pts, eps_m: float):
    """Iterative Ramer-Douglas-Peucker in local meter coordinates."""
    if len(pts) <= 2:
        return pts
    mid_lat = sum(p[1] for p in pts) / len(pts)
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(mid_lat))
    xy = [(p[0] * m_lon, p[1] * m_lat) for p in pts]

    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    eps2 = eps_m * eps_m
    while stack:
        i0, i1 = stack.pop()
        if i1 <= i0 + 1:
            continue
        x0, y0 = xy[i0]
        x1, y1 = xy[i1]
        dx = x1 - x0
        dy = y1 - y0
        seg2 = dx * dx + dy * dy
        max_d2 = -1.0
        idx = -1
        for i in range(i0 + 1, i1):
            px, py = xy[i]
            if seg2 < 1e-9:
                d2 = (px - x0) ** 2 + (py - y0) ** 2
            else:
                t = ((px - x0) * dx + (py - y0) * dy) / seg2
                t = 0.0 if t < 0.0 else (1.0 if t > 1.0 else t)
                cx = x0 + t * dx
                cy = y0 + t * dy
                d2 = (px - cx) ** 2 + (py - cy) ** 2
            if d2 > max_d2:
                max_d2 = d2
                idx = i
        if max_d2 > eps2 and idx != -1:
            keep[idx] = True
            stack.append((i0, idx))
            stack.append((idx, i1))
    return [pts[i] for i in range(len(pts)) if keep[i]]


def ring_area_m2(ring):
    if len(ring) < 3:
        return 0.0
    mid_lat = sum(p[1] for p in ring) / len(ring)
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(mid_lat))
    s = 0.0
    n = len(ring)
    for i in range(n):
        x0, y0 = ring[i][0] * m_lon, ring[i][1] * m_lat
        x1, y1 = ring[(i + 1) % n][0] * m_lon, ring[(i + 1) % n][1] * m_lat
        s += x0 * y1 - x1 * y0
    return 0.5 * abs(s)


def round_ring(ring, ndigits: int = 5):
    out = []
    for lon, lat in ring:
        pt = [round(lon, ndigits), round(lat, ndigits)]
        if not out or out[-1] != pt:
            out.append(pt)
    if len(out) >= 2 and out[0] == out[-1]:
        out.pop()
    return out


def clamp_pt(pt, bbox):
    s, w, n, e = bbox
    return [max(w, min(e, pt[0])), max(s, min(n, pt[1]))]


def pt_to_seg_dist2_m(lon, lat, seg_pts_lonlat):
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(lat))
    px = lon * m_lon
    py = lat * m_lat
    best = 1e30
    for i in range(len(seg_pts_lonlat) - 1):
        x0 = seg_pts_lonlat[i][0] * m_lon
        y0 = seg_pts_lonlat[i][1] * m_lat
        x1 = seg_pts_lonlat[i + 1][0] * m_lon
        y1 = seg_pts_lonlat[i + 1][1] * m_lat
        dx = x1 - x0
        dy = y1 - y0
        l2 = dx * dx + dy * dy
        if l2 < 1e-9:
            d2 = (px - x0) ** 2 + (py - y0) ** 2
        else:
            t = ((px - x0) * dx + (py - y0) * dy) / l2
            t = 0.0 if t < 0.0 else (1.0 if t > 1.0 else t)
            d2 = (px - (x0 + t * dx)) ** 2 + (py - (y0 + t * dy)) ** 2
        if d2 < best:
            best = d2
    return best


def stitch_segments(segments, tol_deg: float = 0.00025):
    """Stitch unordered OSM way coordinate sequences into continuous polylines/rings."""
    unused = [list(s) for s in segments if len(s) >= 2]
    chains = []
    tol2 = tol_deg * tol_deg

    def dist2(a, b):
        dx = a[0] - b[0]
        dy = a[1] - b[1]
        return dx * dx + dy * dy

    while unused:
        chain = unused.pop(0)
        changed = True
        while changed:
            changed = False
            if dist2(chain[0], chain[-1]) <= tol2 and len(chain) >= 4:
                break
            best_idx = -1
            best_mode = None
            best_d = tol2
            for i, seg in enumerate(unused):
                d_end_start = dist2(chain[-1], seg[0])
                if d_end_start <= best_d:
                    best_d, best_idx, best_mode = d_end_start, i, "append"
                d_end_end = dist2(chain[-1], seg[-1])
                if d_end_end <= best_d:
                    best_d, best_idx, best_mode = d_end_end, i, "append_rev"
                d_start_end = dist2(chain[0], seg[-1])
                if d_start_end <= best_d:
                    best_d, best_idx, best_mode = d_start_end, i, "prepend"
                d_start_start = dist2(chain[0], seg[0])
                if d_start_start <= best_d:
                    best_d, best_idx, best_mode = d_start_start, i, "prepend_rev"
            if best_idx != -1:
                seg = unused.pop(best_idx)
                if best_mode == "append":
                    chain.extend(seg[1:])
                elif best_mode == "append_rev":
                    chain.extend(reversed(seg[:-1]))
                elif best_mode == "prepend":
                    chain = seg[:-1] + chain
                elif best_mode == "prepend_rev":
                    chain = list(reversed(seg[1:])) + chain
                changed = True
        chains.append(chain)
    return chains


def normalize_river_name(raw_name: str):
    if not raw_name:
        return ""
    low = raw_name.lower()
    if "galgibaga" in low:
        return "Galgibaga"
    for target in TARGET_RIVERS:
        if re.search(rf"\b{re.escape(target.lower())}\b", low):
            return target
    if re.search(r"\b(mahadayi|mhadai|mhadei|madei)\b", low):
        return "Mandovi"
    if re.search(r"\b(tiracol|terakhol)\b", low):
        return "Terekhol"
    if "ourem" in low:
        return "Ourem Creek"
    return raw_name.strip()[:36]


def load_reference_rivers(meta):
    """Load existing OSM river centerlines in (lon, lat) from public/data/goa-rivers.json."""
    orig = meta["origin"]
    o_lat = orig["lat"]
    o_lon = orig["lon"]
    m_lat = orig["mPerDegLat"]
    m_lon = orig["mPerDegLon"]
    with open(os.path.join(DATA_DIR, "goa-rivers.json"), "r", encoding="utf-8") as f:
        rivers = json.load(f)
    refs = []
    for r in rivers:
        p = r.get("p") or []
        if len(p) < 4:
            continue
        pts = []
        for i in range(0, len(p), 2):
            lon = o_lon + p[i] / m_lon
            lat = o_lat - p[i + 1] / m_lat
            pts.append([lon, lat])
        norm = normalize_river_name(r.get("n", ""))
        refs.append({"name": norm, "raw": r.get("n", ""), "pts": pts})
    return refs


def buffer_polyline_to_ring(pts, half_width_m: float):
    """Build a clean closed polygon ring around a centerline polyline."""
    if len(pts) < 2:
        return []
    mid_lat = sum(p[1] for p in pts) / len(pts)
    m_lat = 110650.0
    m_lon = 111320.0 * math.cos(math.radians(mid_lat))
    xy = [(p[0] * m_lon, p[1] * m_lat) for p in pts]
    left = []
    right = []
    n = len(xy)
    for i in range(n):
        if i == 0:
            dx, dy = xy[1][0] - xy[0][0], xy[1][1] - xy[0][1]
        elif i == n - 1:
            dx, dy = xy[-1][0] - xy[-2][0], xy[-1][1] - xy[-2][1]
        else:
            dx = xy[i + 1][0] - xy[i - 1][0]
            dy = xy[i + 1][1] - xy[i - 1][1]
        length = math.hypot(dx, dy)
        if length < 1e-6:
            continue
        nx, ny = -dy / length, dx / length
        left.append(((xy[i][0] + nx * half_width_m) / m_lon, (xy[i][1] + ny * half_width_m) / m_lat))
        right.append(((xy[i][0] - nx * half_width_m) / m_lon, (xy[i][1] - ny * half_width_m) / m_lat))
    return left + list(reversed(right))


def is_in_or_near_bbox(ring, bbox, pad: float = 0.01):
    s, w, n, e = bbox
    for lon, lat in ring:
        if (w - pad) <= lon <= (e + pad) and (s - pad) <= lat <= (n + pad):
            return True
    return False


def fetch_relation_outer_rings(rel_id: int, tol_deg: float = 0.0005):
    """Fetch complete multipolygon outer rings from OSM API v0.6 when Overpass drops members."""
    url = f"https://api.openstreetmap.org/api/0.6/relation/{rel_id}/full.json"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    els = data.get("elements", [])
    rel = next((e for e in els if e.get("type") == "relation" and e.get("id") == rel_id), None)
    if not rel:
        return []
    nodes = {e["id"]: [e["lon"], e["lat"]] for e in els if e.get("type") == "node"}
    ways = {e["id"]: e for e in els if e.get("type") == "way"}
    outer_segs = []
    for m in rel.get("members") or []:
        if m.get("type") == "way" and m.get("role") in ("outer", ""):
            way = ways.get(m.get("ref"))
            if not way:
                continue
            pts = [nodes[nid] for nid in way.get("nodes", []) if nid in nodes]
            if len(pts) >= 2:
                outer_segs.append(pts)
    return [ch for ch in stitch_segments(outer_segs, tol_deg=tol_deg) if len(ch) >= 4]


# Verified major Goa estuarine river multipolygons (supplemented by Overpass discovery)
KNOWN_ESTUARY_RELATIONS = {
    8326483: "Mandovi",     # Panaji waterfront / Atal Setu / Reis Magos / Old Goa
    4630348: "Zuari",       # New Zuari Bridge / Cortalim / Agassaim
    13659274: "Cumbarjua",  # Cumbarjua Canal linking Mandovi & Zuari
    13659414: "Mapusa",     # Mapusa River estuary
    19108048: "Mandovi",    # Chorao / Divar channel joining Mandovi
}


def fetch_water_polys(meta):
    s, w, n, e = WATER_BBOX
    refs = load_reference_rivers(meta)

    ql = (
        f"[out:json][timeout:90];("
        f'way({s},{w},{n},{e})["natural"="water"]["water"~"river|canal|lagoon|basin|oxbow|reservoir"];'
        f'relation({s},{w},{n},{e})["natural"="water"]["water"~"river|canal|lagoon|basin|oxbow|reservoir"];'
        f'way({s},{w},{n},{e})["waterway"="riverbank"];'
        f'relation({s},{w},{n},{e})["waterway"="riverbank"];'
        f'way({s},{w},{n},{e})["natural"="water"]["name"~"Mandovi|Zuari|Chapora|Mapusa|Sal|Cumbarjua|Terekhol|Baga|Ourem",i];'
        f'relation({s},{w},{n},{e})["natural"="water"]["name"~"Mandovi|Zuari|Chapora|Mapusa|Sal|Cumbarjua|Terekhol|Baga|Ourem",i];'
        f'way({s},{w},{n},{e})["natural"="coastline"];'
        f");out geom tags;"
    )
    els, mirror_used = query_overpass(ql, "water_and_coast", timeout=90)

    raw_polygons = []
    coast_segs = []
    seen_rel_ids = set()

    for el in els:
        tags = el.get("tags") or {}
        if tags.get("natural") == "coastline" and el.get("type") == "way":
            geom = el.get("geometry") or []
            if len(geom) >= 2:
                coast_segs.append([[p["lon"], p["lat"]] for p in geom])
            continue

        raw_name = tags.get("name:en") or tags.get("name") or ""
        water_tag = tags.get("water") or ""
        is_river = (
            tags.get("waterway") == "riverbank"
            or water_tag in ("river", "canal", "oxbow")
            or any(re.search(rf"\b{re.escape(t.lower())}\b", raw_name.lower()) for t in TARGET_RIVERS)
        )
        kind = "river" if is_river else "water"

        rings = []
        override_name = ""
        if el.get("type") == "way":
            geom = el.get("geometry") or []
            if len(geom) >= 4:
                rings.append([[p["lon"], p["lat"]] for p in geom])
        elif el.get("type") == "relation":
            rid = el.get("id")
            seen_rel_ids.add(rid)
            override_name = KNOWN_ESTUARY_RELATIONS.get(rid, "")
            if override_name:
                kind = "river"
            outer_segs = []
            for m in el.get("members") or []:
                if m.get("type") == "way" and m.get("role") in ("outer", ""):
                    geom = m.get("geometry") or []
                    if len(geom) >= 2:
                        outer_segs.append([[p["lon"], p["lat"]] for p in geom])
            if outer_segs:
                for ch in stitch_segments(outer_segs, tol_deg=0.0005):
                    if len(ch) >= 4:
                        rings.append(ch)
            else:
                # maps.mail.ru drops members for `out geom tags` on relations; pull real geometry from OSM 0.6
                try:
                    rings = fetch_relation_outer_rings(rid, tol_deg=0.0006)
                    if rings:
                        print(f"  [rel {rid}] OSM 0.6 fetched {len(rings)} outer ring(s), max {max(len(r) for r in rings)} pts")
                except Exception as exc:
                    print(f"  [rel {rid}] WARN OSM 0.6 fetch failed: {exc}")

        for ring in rings:
            if not is_in_or_near_bbox(ring, WATER_BBOX, pad=0.02):
                continue
            area = ring_area_m2(ring)
            if area < 4_500:  # skip tiny drainage ditches/puddles
                continue
            name = override_name or normalize_river_name(raw_name)
            if not name and refs:
                # Match unnamed river polygon to nearest named river centerline
                step = max(1, len(ring) // 18)
                samples = ring[::step]
                best_name = ""
                best_d2 = 380.0 * 380.0  # within 380 m of a centerline
                for ref in refs:
                    if not ref["name"]:
                        continue
                    for lon, lat in samples:
                        d2 = pt_to_seg_dist2_m(lon, lat, ref["pts"])
                        if d2 < best_d2:
                            best_d2 = d2
                            best_name = ref["name"]
                if best_name:
                    name = best_name
            raw_polygons.append({
                "n": name or ("Goa River" if kind == "river" else "Goa Water"),
                "kind": kind,
                "area": area,
                "ring": ring,
            })

    # Ensure known iconic estuary relations are fetched even if Overpass timed out or missed them
    for rid, rname in KNOWN_ESTUARY_RELATIONS.items():
        if rid in seen_rel_ids:
            continue
        try:
            rel_rings = fetch_relation_outer_rings(rid, tol_deg=0.0006)
            for ring in rel_rings:
                area = ring_area_m2(ring)
                if area >= 4_500:
                    raw_polygons.append({"n": rname, "kind": "river", "area": area, "ring": ring})
            print(f"  [known rel {rid} -> {rname}] fetched {len(rel_rings)} outer ring(s)")
        except Exception as exc:
            print(f"  [known rel {rid}] WARN failed: {exc}")

    # Simplify rings; keep tight budget (< 450 KB)
    raw_polygons.sort(key=lambda x: x["area"], reverse=True)
    polygons = []
    for p in raw_polygons:
        eps = 22.0 if p["area"] > 2_000_000 else (16.0 if p["area"] > 200_000 else 12.0)
        clamped = [clamp_pt(pt, WATER_BBOX) for pt in p["ring"]]
        simp = rdp_lonlat(clamped, eps)
        rnd = round_ring(simp, 5)
        if len(rnd) >= 4 and ring_area_m2(rnd) >= 4_000:
            polygons.append({
                "n": p["n"],
                "kind": p["kind"],
                "ring": rnd,
            })

    # Also ensure every named target river has at least one estuary/river polygon
    # (uses OSM river centerlines from goa-rivers.json if polygon was missing in OSM).
    present_names = {p["n"] for p in polygons}
    fallback_added = []
    for target in TARGET_RIVERS:
        if target in present_names:
            continue
        matching = [r for r in refs if r["name"] == target]
        if not matching:
            continue
        hw = FALLBACK_RIVER_HALF_WIDTH_M.get(target, 60.0)
        # Merge or buffer the longest matching centerline ways in bbox
        matching.sort(key=lambda r: len(r["pts"]), reverse=True)
        for r in matching[:3]:
            simp_cl = rdp_lonlat([clamp_pt(pt, WATER_BBOX) for pt in r["pts"]], 35.0)
            if len(simp_cl) < 2:
                continue
            buf = buffer_polyline_to_ring(simp_cl, hw)
            buf = [clamp_pt(pt, WATER_BBOX) for pt in buf]
            rnd = round_ring(rdp_lonlat(buf, 18.0), 5)
            if len(rnd) >= 4 and ring_area_m2(rnd) >= 8_000:
                polygons.append({"n": target, "kind": "river", "ring": rnd})
                fallback_added.append(target)

    # Stitch & simplify Goa's real western coastline (south-to-north or north-to-south continuous band)
    coast_chains = stitch_segments(coast_segs, tol_deg=0.001)
    # Keep chains lying inside Goa's mainland coastline longitude strip
    coastal_band = []
    if coast_chains:
        # Filter out small offshore islands, pick the longest mainland chain(s)
        main_chains = [
            c for c in coast_chains
            if len(c) >= 10 and max(p[1] for p in c) - min(p[1] for p in c) > 0.08
        ]
        if not main_chains:
            main_chains = [max(coast_chains, key=len)]
        # Stitch/order north-to-south across mainland coast points
        all_pts = []
        for c in main_chains:
            # Filter points slightly inside lat range for clean coastal ribbon
            c_in = [p for p in c if (s - 0.02) <= p[1] <= (n + 0.02) and (w - 0.02) <= p[0] <= (e + 0.02)]
            if len(c_in) >= 2:
                # Orient each segment north->south (descending lat)
                if c_in[0][1] < c_in[-1][1]:
                    c_in = list(reversed(c_in))
                all_pts.append(c_in)
        # Order chunks north-to-south by first point's lat
        all_pts.sort(key=lambda ch: ch[0][1], reverse=True)
        merged = []
        for ch in all_pts:
            # Avoid duplicate overlaps where chunks touch
            for pt in ch:
                c_pt = clamp_pt(pt, WATER_BBOX)
                if not merged or abs(c_pt[1] - merged[-1][1]) > 0.00015 or abs(c_pt[0] - merged[-1][0]) > 0.00015:
                    merged.append(c_pt)
        simp_coast = rdp_lonlat(merged, 65.0)
        coastal_band = [[round(pt[0], 5), round(pt[1], 5)] for pt in simp_coast]

    out = {"polygons": polygons, "coastalBand": coastal_band}
    out_path = os.path.join(DATA_DIR, "goa-water-polys.json")

    def serialize(obj):
        return json.dumps(obj, separators=(",", ":"))

    payload = serialize(out)
    # Tighten simplification progressively only if over size cap
    eps_bump = 24.0
    while len(payload.encode("utf-8")) >= MAX_WATER_BYTES and eps_bump <= 120.0:
        shrunk = []
        for p in out["polygons"]:
            sr = round_ring(rdp_lonlat(p["ring"], eps_bump), 5)
            if len(sr) >= 4:
                shrunk.append({"n": p["n"], "kind": p["kind"], "ring": sr})
        out["polygons"] = shrunk
        if len(out["coastalBand"]) > 80:
            out["coastalBand"] = [
                [round(pt[0], 5), round(pt[1], 5)]
                for pt in rdp_lonlat(out["coastalBand"], eps_bump * 1.6)
            ]
        payload = serialize(out)
        eps_bump += 16.0

    with open(out_path, "w", encoding="utf-8") as f:
        f.write(payload)

    nbytes = os.path.getsize(out_path)
    counts = {}
    for p in out["polygons"]:
        counts[p["n"]] = counts.get(p["n"], 0) + 1
    lats = [pt[1] for p in out["polygons"] for pt in p["ring"]] + [pt[1] for pt in out["coastalBand"]]
    lons = [pt[0] for p in out["polygons"] for pt in p["ring"]] + [pt[0] for pt in out["coastalBand"]]
    print(
        f"Saved {len(out['polygons'])} water polygons + {len(out['coastalBand'])} coastalBand pts "
        f"-> {out_path} ({nbytes/1024:.1f} KB, mirror={mirror_used})"
    )
    print(f"  lat range: {min(lats):.5f}..{max(lats):.5f} | lon range: {min(lons):.5f}..{max(lons):.5f}")
    print(f"  fallback centerlines buffered: {sorted(set(fallback_added))}")
    print(f"  top river/water counts: {sorted(counts.items(), key=lambda kv: -kv[1])[:20]}")
    assert nbytes < MAX_WATER_BYTES, f"goa-water-polys.json too large: {nbytes}"
    assert min(lats) >= WATER_BBOX[0] - 1e-5 and max(lats) <= WATER_BBOX[2] + 1e-5
    assert min(lons) >= WATER_BBOX[1] - 1e-5 and max(lons) <= WATER_BBOX[3] + 1e-5


def parse_height(tags):
    raw_h = tags.get("height") or tags.get("building:height")
    if raw_h:
        m = re.search(r"(\d+(?:\.\d+)?)", str(raw_h))
        if m:
            h = float(m.group(1))
            if "ft" in str(raw_h).lower():
                h *= 0.3048
            if 2.5 <= h <= 85.0:
                return round(h, 1)
    raw_lvl = tags.get("building:levels")
    if raw_lvl:
        m = re.search(r"(\d+(?:\.\d+)?)", str(raw_lvl))
        if m:
            lvls = float(m.group(1))
            if 1.0 <= lvls <= 24.0:
                return round(lvls * 3.4 + 0.6, 1)
    btype = (tags.get("building") or "").lower()
    if btype in ("church", "cathedral"):
        return 14.5
    if btype == "chapel":
        return 9.2
    if btype in ("apartments", "hotel"):
        return 13.5
    if btype in ("commercial", "office", "public", "government", "civic", "hospital"):
        return 11.5
    if btype in ("school", "college", "university"):
        return 10.2
    if btype in ("retail", "shop"):
        return 7.8
    if btype in ("shed", "garage", "kiosk", "hut", "roof", "garages", "toilets"):
        return 4.0
    if btype in ("house", "residential", "villa", "detached", "semidetached_house"):
        return 7.2
    return 8.5


def is_heritage_building(tags, centroid_lon: float, centroid_lat: float, h: float):
    btype = (tags.get("building") or "").lower()
    name = (tags.get("name") or "").lower()
    if tags.get("heritage") or tags.get("historic"):
        return True
    if btype in ("church", "cathedral", "chapel", "heritage"):
        return True
    if any(
        kw in name
        for kw in (
            "church",
            "chapel",
            "fontainhas",
            "palacio",
            "secretariat",
            "adil shah",
            "heritage",
            "casa ",
            "pousada",
            "inn",
            "heritage",
            "panjim inn",
            "mary immaculate",
            "conceicao",
            "conception",
            "st. sebastian",
            "sao tome",
            "mandovi hotel",
        )
    ):
        return True
    # Fontainhas / São Tomé / Mala Latin Quarter heritage district
    if 15.4935 <= centroid_lat <= 15.5008 and 73.8288 <= centroid_lon <= 73.8362 and h <= 12.5:
        return True
    return False


def choose_roof(tags, heritage: bool, h: float):
    rshape = (tags.get("roof:shape") or "").lower()
    if rshape in ("gabled", "hipped", "pyramidal", "half-hipped", "mansard"):
        return "tile"
    if rshape in ("flat", "skillion"):
        return "flat"
    btype = (tags.get("building") or "").lower()
    if heritage or btype in ("house", "residential", "villa", "church", "chapel", "cathedral"):
        return "tile"
    return "tile" if h <= 11.0 else "flat"


def fetch_panaji_buildings():
    s, w, n, e = PANAJI_BBOX
    ql = (
        f"[out:json][timeout:60];("
        f'way({s},{w},{n},{e})["building"];'
        f'relation({s},{w},{n},{e})["building"];'
        f");out geom tags;"
    )
    els, mirror_used = query_overpass(ql, "panaji_buildings", timeout=60)

    buildings = []
    seen = set()
    for el in els:
        key = (el.get("type"), el.get("id"))
        if key in seen:
            continue
        seen.add(key)
        tags = el.get("tags") or {}
        rings = []
        if el.get("type") == "way":
            geom = el.get("geometry") or []
            if len(geom) >= 4:
                rings.append([[p["lon"], p["lat"]] for p in geom])
        elif el.get("type") == "relation":
            outer_segs = []
            for m in el.get("members") or []:
                if m.get("type") == "way" and m.get("role") in ("outer", ""):
                    geom = m.get("geometry") or []
                    if len(geom) >= 2:
                        outer_segs.append([[p["lon"], p["lat"]] for p in geom])
            for ch in stitch_segments(outer_segs, tol_deg=0.0001):
                if len(ch) >= 4:
                    rings.append(ch)

        for ring in rings:
            area = ring_area_m2(ring)
            if area < 18.0:  # drop tiny kiosks/artifacts
                continue
            simp = rdp_lonlat(ring, 0.45)
            rnd = round_ring(simp, 6)
            if len(rnd) < 3:
                continue
            clon = sum(p[0] for p in rnd) / len(rnd)
            clat = sum(p[1] for p in rnd) / len(rnd)
            if not (w <= clon <= e and s <= clat <= n):
                continue
            h = parse_height(tags)
            heritage = is_heritage_building(tags, clon, clat, h)
            roof = choose_roof(tags, heritage, h)
            name = (tags.get("name:en") or tags.get("name") or "").strip()[:48]
            buildings.append({
                "ring": rnd,
                "h": h,
                "n": name,
                "heritage": heritage,
                "roof": roof,
            })

    out_path = os.path.join(DATA_DIR, "goa-buildings-panaji.json")
    payload = json.dumps({"buildings": buildings}, separators=(",", ":"))

    if len(payload.encode("utf-8")) >= MAX_BUILDINGS_BYTES:
        # Gently simplify if over budget
        for b in buildings:
            sr = round_ring(rdp_lonlat(b["ring"], 1.1), 6)
            if len(sr) >= 3:
                b["ring"] = sr
        payload = json.dumps({"buildings": buildings}, separators=(",", ":"))

    with open(out_path, "w", encoding="utf-8") as f:
        f.write(payload)

    nbytes = os.path.getsize(out_path)
    named = sum(1 for b in buildings if b["n"])
    heritage_n = sum(1 for b in buildings if b["heritage"])
    tile_n = sum(1 for b in buildings if b["roof"] == "tile")
    print(
        f"Saved {len(buildings)} real OSM Panaji buildings -> {out_path} "
        f"({nbytes/1024:.1f} KB, mirror={mirror_used})"
    )
    print(f"  named={named}, heritage={heritage_n}, tile_roof={tile_n}, flat_roof={len(buildings)-tile_n}")
    assert nbytes < MAX_BUILDINGS_BYTES, f"goa-buildings-panaji.json too large: {nbytes}"


def main():
    meta = load_goa_meta()
    fetch_water_polys(meta)
    fetch_panaji_buildings()
    print("DONE building Goa water polygons & Panaji buildings!")


if __name__ == "__main__":
    main()
