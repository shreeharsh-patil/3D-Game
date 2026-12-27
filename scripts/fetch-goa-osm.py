#!/usr/bin/env python3
"""Fetch exact OpenStreetMap data for ALL of Goa (roads, bridges, rivers, landmarks) via Overpass API."""
import json
import math
import os
import struct
import time
import urllib.parse
import urllib.request

OVERPASS_URL = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"

# Match fetch-goa-dem.py exact projection & origin (Panaji Mandovi waterfront)
LAT_MIN = 14.87
LAT_MAX = 15.82
LON_MIN = 73.65
LON_MAX = 74.38
ORIGIN_LAT = 15.4989
ORIGIN_LON = 73.8278
M_PER_DEG_LAT = 110650.0
M_PER_DEG_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "data")
os.makedirs(OUT_DIR, exist_ok=True)


def to_world(lat: float, lon: float):
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = (ORIGIN_LAT - lat) * M_PER_DEG_LAT
    return x, z


def query_overpass(ql: str, label: str, retries: int = 3):
    data = urllib.parse.urlencode({"data": ql}).encode()
    for attempt in range(1, retries + 1):
        try:
            print(f"[{label}] Querying Overpass (attempt {attempt})...")
            req = urllib.request.Request(
                OVERPASS_URL,
                data=data,
                headers={"User-Agent": "Goa3DGame/1.0 (OpenStreetMap data builder)"},
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                raw = resp.read().decode("utf-8")
                obj = json.loads(raw)
                els = obj.get("elements", [])
                print(f"[{label}] Received {len(els)} elements ({len(raw)/1024:.1f} KB raw)")
                return els
        except Exception as e:
            print(f"[{label}] Attempt {attempt} failed: {e}")
            if attempt < retries:
                time.sleep(3 * attempt)
            else:
                raise


def rdp_simplify(pts, eps: float):
    """Iterative Ramer-Douglas-Peucker polyline simplification in world meters."""
    if len(pts) <= 2:
        return pts
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    eps2 = eps * eps
    while stack:
        i0, i1 = stack.pop()
        if i1 <= i0 + 1:
            continue
        x0, z0 = pts[i0]
        x1, z1 = pts[i1]
        dx = x1 - x0
        dz = z1 - z0
        seg2 = dx * dx + dz * dz
        max_d2 = -1.0
        idx = -1
        for i in range(i0 + 1, i1):
            px, pz = pts[i]
            if seg2 < 1e-6:
                d2 = (px - x0) ** 2 + (pz - z0) ** 2
            else:
                t = ((px - x0) * dx + (pz - z0) * dz) / seg2
                if t < 0.0:
                    t = 0.0
                elif t > 1.0:
                    t = 1.0
                cx = x0 + t * dx
                cz = z0 + t * dz
                d2 = (px - cx) ** 2 + (pz - cz) ** 2
            if d2 > max_d2:
                max_d2 = d2
                idx = i
        if max_d2 > eps2 and idx != -1:
            keep[idx] = True
            stack.append((i0, idx))
            stack.append((idx, i1))
    return [pts[i] for i in range(len(pts)) if keep[i]]


CLASS_MAP = {
    "motorway": 0,
    "motorway_link": 0,
    "trunk": 1,
    "trunk_link": 1,
    "primary": 2,
    "primary_link": 2,
    "secondary": 3,
    "secondary_link": 3,
    "tertiary": 4,
    "tertiary_link": 4,
    "unclassified": 5,
    "residential": 6,
    "living_street": 6,
}


def fetch_major_roads():
    ql = (
        f'[out:json][timeout:120];'
        f'way({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})'
        f'["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"];'
        f'out geom tags;'
    )
    els = query_overpass(ql, "major_roads")
    roads = []
    seen = set()
    for el in els:
        wid = el.get("id")
        if wid in seen or el.get("type") != "way":
            continue
        seen.add(wid)
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        tags = el.get("tags") or {}
        hw = tags.get("highway", "tertiary")
        cls = CLASS_MAP.get(hw, 4)
        pts = [to_world(p["lat"], p["lon"]) for p in geom]
        pts = rdp_simplify(pts, 4.5 if cls <= 2 else 7.0)
        if len(pts) < 2:
            continue
        # Flatten rounded world coordinates [x0, z0, x1, z1, ...]
        coords = []
        for x, z in pts:
            coords.append(round(x, 1))
            coords.append(round(z, 1))
        name = tags.get("name") or tags.get("ref") or ""
        ref = tags.get("ref") or ""
        bridge = 1 if tags.get("bridge") in ("yes", "viaduct", "cable_stayed", "arch") else 0
        roads.append({
            "c": cls,
            "b": bridge,
            "n": name[:48],
            "r": ref[:16],
            "p": coords,
        })

    out_path = os.path.join(OUT_DIR, "goa-roads-major.json")
    with open(out_path, "w") as f:
        json.dump(roads, f, separators=(",", ":"))
    print(f"Saved {len(roads)} major road ways -> {out_path} ({os.path.getsize(out_path)/1024:.1f} KB)")
    return roads


def fetch_minor_roads_binary():
    # Split Goa into 3 latitude bands so Overpass stays super responsive
    bands = [
        (14.87, 15.22, "south"),
        (15.22, 15.52, "central"),
        (15.52, 15.82, "north"),
    ]
    seen = set()
    segments = []
    for s_lat, n_lat, label in bands:
        ql = (
            f'[out:json][timeout:120];'
            f'way({s_lat},{LON_MIN},{n_lat},{LON_MAX})'
            f'["highway"~"^(unclassified|residential|living_street)$"];'
            f'out geom tags;'
        )
        els = query_overpass(ql, f"minor_roads_{label}")
        for el in els:
            wid = el.get("id")
            if wid in seen or el.get("type") != "way":
                continue
            seen.add(wid)
            geom = el.get("geometry") or []
            if len(geom) < 2:
                continue
            tags = el.get("tags") or {}
            hw = tags.get("highway", "residential")
            cls = CLASS_MAP.get(hw, 6)
            bridge = 1 if tags.get("bridge") in ("yes", "viaduct") else 0
            pts = [to_world(p["lat"], p["lon"]) for p in geom]
            pts = rdp_simplify(pts, 10.0)
            if len(pts) < 2:
                continue
            # Pack coords in 2-meter quantized int16 (range ±65,534 m covers all Goa easily!)
            packed = []
            for x, z in pts:
                ix = max(-32767, min(32767, int(round(x / 2.0))))
                iz = max(-32767, min(32767, int(round(z / 2.0))))
                if not packed or packed[-2] != ix or packed[-1] != iz:
                    packed.extend((ix, iz))
            if len(packed) >= 4:
                segments.append((cls, bridge, packed))

    # Binary layout:
    # uint32 count
    # for each way: uint8 cls, uint8 bridge, uint16 num_pts, int16[num_pts*2] (x/2, z/2)
    out_path = os.path.join(OUT_DIR, "goa-roads-minor.bin")
    with open(out_path, "wb") as f:
        f.write(struct.pack("<I", len(segments)))
        for cls, bridge, packed in segments:
            n_pts = len(packed) // 2
            f.write(struct.pack("<BBH", cls, bridge, n_pts))
            f.write(struct.pack(f"<{len(packed)}h", *packed))
    print(f"Saved {len(segments)} minor road ways -> {out_path} ({os.path.getsize(out_path)/1024:.1f} KB)")


def fetch_rivers_and_places():
    # Fetch major rivers for crisp water ribbons & bridge visual context
    ql_rivers = (
        f'[out:json][timeout:90];'
        f'way({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["waterway"="river"];'
        f'out geom tags;'
    )
    els = query_overpass(ql_rivers, "rivers")
    rivers = []
    for el in els:
        geom = el.get("geometry") or []
        if len(geom) < 3:
            continue
        pts = rdp_simplify([to_world(p["lat"], p["lon"]) for p in geom], 18.0)
        if len(pts) < 2:
            continue
        coords = []
        for x, z in pts:
            coords.append(round(x, 1))
            coords.append(round(z, 1))
        rivers.append({"n": (el.get("tags") or {}).get("name", "")[:40], "p": coords})

    river_path = os.path.join(OUT_DIR, "goa-rivers.json")
    with open(river_path, "w") as f:
        json.dump(rivers, f, separators=(",", ":"))
    print(f"Saved {len(rivers)} rivers -> {river_path} ({os.path.getsize(river_path)/1024:.1f} KB)")

    # Fetch towns, cities, beaches, forts, key places from OSM (real verified coordinates!)
    ql_places = (
        f'[out:json][timeout:90];('
        f'node({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["place"~"^(city|town)$"];'
        f'node({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["historic"="fort"]["name"];'
        f'node({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["natural"="beach"]["name"];'
        f'node({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["waterway"="waterfall"]["name"];'
        f');out body;'
    )
    els_p = query_overpass(ql_places, "places")
    places = []
    seen_names = set()
    for el in els_p:
        tags = el.get("tags") or {}
        name = tags.get("name:en") or tags.get("name")
        if not name or name.lower() in seen_names:
            continue
        seen_names.add(name.lower())
        kind = (
            "waterfall" if tags.get("waterway") == "waterfall"
            else "fort" if tags.get("historic") == "fort"
            else "beach" if tags.get("natural") == "beach"
            else tags.get("place", "town")
        )
        lat = el["lat"]
        lon = el["lon"]
        x, z = to_world(lat, lon)
        places.append({
            "name": name[:48],
            "kind": kind,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "x": round(x, 1),
            "z": round(z, 1),
        })

    places_path = os.path.join(OUT_DIR, "goa-places.json")
    with open(places_path, "w") as f:
        json.dump(places, f, separators=(",", ":"))
    print(f"Saved {len(places)} OSM places -> {places_path} ({os.path.getsize(places_path)/1024:.1f} KB)")


def main():
    fetch_major_roads()
    fetch_minor_roads_binary()
    fetch_rivers_and_places()
    print("ALL GOA OSM DATA BUILT!")


if __name__ == "__main__":
    main()
