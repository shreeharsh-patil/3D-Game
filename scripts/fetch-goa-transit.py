#!/usr/bin/env python3
"""Fetch and build Goa's real public transport network JSON via Overpass API + local road graph.

Outputs:
  - public/data/goa-transit.json (< 650 KB)

Top-level schema:
  {
    "meta": { ... },
    "railLines": [ ... ],
    "services": [ ... ],
    "stations": [ ... ],
    "ferryTerminals": [ ... ],
    "ferryRoutes": [ ... ],
    "busStops": [ ... ],
    "busRoutes": [ ... ],
    "airports": [ ... ],
    "flightRoutes": [ ... ]
  }

Coordinate order for all polyline arrays (`coords`, `segments`): `[lon, lat]`.
Every coordinate is strictly verified inside Goa bounds: lat 14.88..15.80, lon 73.65..74.36.
"""
import heapq
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
from typing import Dict, List, Optional, Tuple

OVERPASS_MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
USER_AGENT = "Goa3DGame/1.0 (OpenStreetMap Goa transit data builder)"

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")
OUT_PATH = os.path.join(DATA_DIR, "goa-transit.json")

# Strict verification bounds per spec
LAT_MIN = 14.88
LAT_MAX = 15.80
LON_MIN = 73.65
LON_MAX = 74.36

MAX_FILE_BYTES = 650 * 1024  # 650 KB hard cap

# Fallback reference coords (verified against OSM / goa-places.json / goa-heritage.json)
# Used only if a named Overpass node is temporarily absent or missing tags.
FALLBACK_STOP_COORDS: Dict[str, Tuple[float, float]] = {
    "Panaji KTC Bus Stand": (15.49542, 73.83670),
    "Mapusa KTC Bus Stand": (15.58911, 73.81007),
    "Margao KTC Bus Stand": (15.28781, 73.95612),
    "Vasco KTC Bus Stand": (15.40016, 73.82089),
    "Ponda KTC Bus Stand": (15.40646, 73.99741),
    "Calangute Bus Stand": (15.54604, 73.75860),
    "Baga Beach Bus Stop": (15.56260, 73.74890),
    "Anjuna Beach": (15.58530, 73.74150),
    "Vagator": (15.59850, 73.74410),
    "Candolim": (15.51788, 73.76290),
    "Miramar Beach": (15.47654, 73.80663),
    "Dona Paula": (15.45710, 73.80330),
    "Porvorim": (15.53470, 73.82390),
    "Old Goa": (15.50233, 73.91174),
    "Karmali Station": (15.49045, 73.92455),
    "Dabolim Airport (GOI)": (15.38059, 73.83266),
    "Mopa Airport (GOX)": (15.73076, 73.86960),
    "Pernem KTC Bus Stand": (15.71635, 73.79898),
    "Bicholim KTC Bus Stand": (15.58843, 73.94978),
    "Valpoi KTC Bus Stand": (15.53288, 74.14150),
    "Canacona (Chaudi) KTC": (15.00846, 74.04406),
    "Palolem": (15.01110, 74.03640),
    "Colva": (15.27629, 73.91457),
    "Benaulim": (15.26014, 73.92757),
    "Cansaulim": (15.32678, 73.89603),
    "Curchorem Bus Stand": (15.26121, 74.10661),
    "Sanquelim KTC Bus Stand": (15.56118, 74.00996),
    "Quepem": (15.21425, 74.07078),
    "Sanguem Bus Stand": (15.22801, 74.15174),
    "Cuncolim Bus Stand": (15.18236, 73.99725),
    "Assonora Bus Stand": (15.61885, 73.90128),
    "Honda Bus Stand": (15.54605, 74.05210),
    "Marcela Bus Stand": (15.51588, 73.96140),
    "Kulem": (15.33416, 74.24459),
}


def query_overpass(ql: str, label: str, timeout: int = 60) -> List[dict]:
    payload = urllib.parse.urlencode({"data": ql}).encode("utf-8")
    last_err: Optional[Exception] = None
    # Two passes across all mirrors so transient 504s recover cleanly
    for cycle in range(1, 3):
        for url in OVERPASS_MIRRORS:
            try:
                print(f"[{label}] Querying {url} (pass {cycle}) ...")
                req = urllib.request.Request(url, data=payload, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    raw = resp.read().decode("utf-8")
                    obj = json.loads(raw)
                    els = obj.get("elements", [])
                    print(f"[{label}] OK {url}: {len(els)} elements ({len(raw)/1024:.1f} KB raw)")
                    return els
            except Exception as exc:
                last_err = exc
                print(f"[{label}] WARN {url}: {exc}")
                time.sleep(1.5 * cycle)
    raise RuntimeError(f"[{label}] All Overpass mirrors failed: {last_err}")


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def path_length_m(coords_lonlat: List[List[float]]) -> float:
    total = 0.0
    for i in range(1, len(coords_lonlat)):
        total += haversine_m(
            coords_lonlat[i - 1][1],
            coords_lonlat[i - 1][0],
            coords_lonlat[i][1],
            coords_lonlat[i][0],
        )
    return total


def in_bounds(lat: float, lon: float) -> bool:
    return LAT_MIN <= lat <= LAT_MAX and LON_MIN <= lon <= LON_MAX


def clamp_bounds(lat: float, lon: float) -> Tuple[float, float]:
    return (
        max(LAT_MIN, min(LAT_MAX, lat)),
        max(LON_MIN, min(LON_MAX, lon)),
    )


def round_coord(lon: float, lat: float) -> List[float]:
    return [round(lon, 5), round(lat, 5)]


def rdp_lonlat(pts: List[List[float]], eps_m: float) -> List[List[float]]:
    """Iterative Ramer-Douglas-Peucker simplification in local meter coords."""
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
            if seg2 < 1e-6:
                d2 = (px - x0) ** 2 + (py - y0) ** 2
            else:
                t = ((px - x0) * dx + (py - y0) * dy) / seg2
                t = 0.0 if t < 0.0 else 1.0 if t > 1.0 else t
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


def is_clean_latin_name(name: str) -> bool:
    if not name or len(name.strip()) < 3:
        return False
    s = name.strip()
    # Reject Cyrillic or other non-Latin tourist edits (e.g. Russian bus stands on OSM)
    for ch in s:
        if ord(ch) > 0x024F and ch not in "–—·’'&()/-.,":
            return False
    # Require at least 2 ASCII letters
    return len(re.findall(r"[A-Za-z]", s)) >= 2


# ---------------------------------------------------------------------------
# 1. RAIL NETWORK (KR + SWR tracks, stations, tunnels, express/local services)
# ---------------------------------------------------------------------------

def build_rail_network() -> Tuple[List[dict], List[dict], List[dict]]:
    stn_els = query_overpass(
        f'[out:json][timeout:45];('
        f'nwr({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["railway"="station"];'
        f'nwr({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["railway"="halt"];'
        f');out center tags;',
        "rail_stations",
    )
    rail_els = query_overpass(
        f'[out:json][timeout:60];'
        f'way({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["railway"="rail"];'
        f'out geom tags;',
        "rail_tracks",
    )

    # Curated canonical metadata for Goa railway stations (keeps clean English names & codes)
    # OSM code -> (display_name, operator, lineIds, kind, major)
    CANONICAL_STATIONS = {
        "PERN": ("Pernem", "KR", ["kr-main"], "station", True),
        "THVM": ("Thivim", "KR", ["kr-main"], "station", True),
        "KRMI": ("Karmali", "KR", ["kr-main"], "station", True),
        "VEN": ("Verna", "KR", ["kr-main"], "station", False),
        "SRVX": ("Suravali", "KR", ["kr-main"], "halt", False),
        "MJO": ("Majorda Junction", "KR / SWR", ["kr-main", "swr-vasco-castlerock"], "junction", True),
        "MAO": ("Madgaon Junction", "KR / SWR", ["kr-main", "swr-vasco-castlerock"], "junction", True),
        "BLLI": ("Balli", "KR", ["kr-main"], "station", False),
        "CNO": ("Canacona", "KR", ["kr-main"], "station", True),
        "LOL": ("Loliem", "KR", ["kr-main"], "station", False),
        "VSG": ("Vasco da Gama", "SWR", ["swr-vasco-castlerock"], "terminus", True),
        "DBM": ("Dabolim", "SWR", ["swr-vasco-castlerock"], "station", True),
        "SKVL": ("Sankaval", "SWR", ["swr-vasco-castlerock"], "station", False),
        "CSM": ("Cansaulim", "SWR", ["swr-vasco-castlerock"], "station", False),
        "SJDA": ("Sanjuje-da-Areyal", "SWR", ["swr-vasco-castlerock"], "station", False),
        "CNR": ("Chandor Goa", "SWR", ["swr-vasco-castlerock"], "station", False),
        "SVM": ("Sanvordem Curchorem", "SWR", ["swr-vasco-castlerock"], "station", True),
        "KM": ("Kalay", "SWR", ["swr-vasco-castlerock"], "station", False),
        "QLM": ("Kulem", "SWR", ["swr-vasco-castlerock"], "station", True),
        "LIM": ("Sonaulim", "SWR", ["swr-vasco-castlerock"], "station", False),
        "DDS": ("Dudhsagar", "SWR", ["swr-vasco-castlerock"], "station", True),
        "CRZ": ("Caranzol", "SWR", ["swr-vasco-castlerock"], "station", False),
        "CLR": ("Castle Rock", "SWR", ["swr-vasco-castlerock"], "station", True),
    }

    stations_by_code: Dict[str, dict] = {}
    for el in stn_els:
        t = el.get("tags") or {}
        code = (t.get("ref") or "").strip().upper()
        if code not in CANONICAL_STATIONS:
            continue
        lat = el.get("lat") if el.get("lat") is not None else (el.get("center") or {}).get("lat")
        lon = el.get("lon") if el.get("lon") is not None else (el.get("center") or {}).get("lon")
        if lat is None or lon is None or not in_bounds(lat, lon):
            continue
        # Prefer node or way with station tag over duplicate halts
        if code in stations_by_code and el["type"] == "way":
            continue
        disp, op, line_ids, kind, major = CANONICAL_STATIONS[code]
        stations_by_code[code] = {
            "id": f"st-{code.lower()}",
            "code": code,
            "name": disp,
            "operator": op,
            "lineIds": line_ids,
            "kind": kind,
            "major": major,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "osm": f"{el['type']}/{el['id']}",
        }

    # Build main-track graph from OSM railway=rail ways (exclude sidings/yards/spurs/crossovers)
    main_ways = []
    tunnels = []
    seen_tunnels = set()
    for el in rail_els:
        if el.get("type") != "way":
            continue
        t = el.get("tags") or {}
        svc = (t.get("service") or "").lower()
        if svc in ("siding", "yard", "spur", "crossover"):
            continue
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        pts = [
            (p["lat"], p["lon"])
            for p in geom
            if in_bounds(p["lat"], p["lon"])
        ]
        if len(pts) < 2:
            continue
        main_ways.append((el, pts))
        if t.get("tunnel") == "yes" and t.get("name"):
            tname = t["name"].strip()
            if tname not in seen_tunnels:
                seen_tunnels.add(tname)
                coords = rdp_lonlat([round_coord(lon, lat) for lat, lon in pts], 18.0)
                tunnels.append({
                    "name": tname,
                    "coords": [round_coord(c[0], c[1]) for c in coords],
                    "osm": f"way/{el['id']}",
                })

    # Snap graph nodes with 22m cell merging so split ways & parallel tracks join cleanly
    node_lat: List[float] = []
    node_lon: List[float] = []
    adj: List[List[Tuple[int, float]]] = []
    cell_deg = 0.00025  # ~27 m
    grid: Dict[Tuple[int, int], List[int]] = {}

    def get_rail_node(lat: float, lon: float) -> int:
        cx = int(math.floor(lon / cell_deg))
        cy = int(math.floor(lat / cell_deg))
        best = -1
        best_d = 24.0
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for nid in grid.get((cx + dx, cy + dy), ()):
                    d = haversine_m(lat, lon, node_lat[nid], node_lon[nid])
                    if d < best_d:
                        best_d = d
                        best = nid
        if best != -1:
            return best
        nid = len(node_lat)
        node_lat.append(lat)
        node_lon.append(lon)
        adj.append([])
        grid.setdefault((cx, cy), []).append(nid)
        return nid

    for _el, pts in main_ways:
        prev = -1
        for lat, lon in pts:
            nid = get_rail_node(lat, lon)
            if prev != -1 and prev != nid:
                d = max(1.0, haversine_m(node_lat[prev], node_lon[prev], node_lat[nid], node_lon[nid]))
                adj[prev].append((nid, d))
                adj[nid].append((prev, d))
            prev = nid

    # If tiny OSM gaps exist (e.g. station buildings/turnouts), find connected components and bridge <= 250 m
    comp_id = [-1] * len(node_lat)
    comps: List[List[int]] = []
    for i in range(len(node_lat)):
        if comp_id[i] != -1 or not adj[i]:
            continue
        cid = len(comps)
        stack = [i]
        comp_id[i] = cid
        members = []
        while stack:
            u = stack.pop()
            members.append(u)
            for v, _ in adj[u]:
                if comp_id[v] == -1:
                    comp_id[v] = cid
                    stack.append(v)
        comps.append(members)

    # Sort largest first and bridge endpoints of small disconnected gaps (< 350 m)
    comps_sorted = sorted(range(len(comps)), key=lambda c: -len(comps[c]))
    if len(comps_sorted) > 1:
        main_cid = comps_sorted[0]
        main_set = set(comps[main_cid])
        # Iteratively attach any component within 350m to the growing main component
        remaining = comps_sorted[1:]
        progress = True
        while progress and remaining:
            progress = False
            still = []
            for cid in remaining:
                best_pair = None
                best_d = 350.0
                for u in comps[cid]:
                    for v in main_set:
                        # Fast bbox prefilter
                        if abs(node_lat[u] - node_lat[v]) > 0.004 or abs(node_lon[u] - node_lon[v]) > 0.004:
                            continue
                        d = haversine_m(node_lat[u], node_lon[u], node_lat[v], node_lon[v])
                        if d < best_d:
                            best_d = d
                            best_pair = (u, v)
                if best_pair is not None:
                    u, v = best_pair
                    adj[u].append((v, best_d))
                    adj[v].append((u, best_d))
                    main_set.update(comps[cid])
                    progress = True
                else:
                    still.append(cid)
            remaining = still

    def nearest_rail_node(lat: float, lon: float) -> int:
        best = -1
        best_d = 1e18
        for i in range(len(node_lat)):
            if not adj[i]:
                continue
            d = haversine_m(lat, lon, node_lat[i], node_lon[i])
            if d < best_d:
                best_d = d
                best = i
        return best

    def rail_shortest_path(start: int, goal: int) -> List[List[float]]:
        if start == goal or start < 0 or goal < 0:
            return []
        dist = {start: 0.0}
        prev = {}
        pq = [(0.0, start)]
        seen = set()
        while pq:
            d0, u = heapq.heappop(pq)
            if u == goal:
                out = []
                cur = u
                while cur in prev:
                    out.append(round_coord(node_lon[cur], node_lat[cur]))
                    cur = prev[cur]
                out.append(round_coord(node_lon[start], node_lat[start]))
                out.reverse()
                return out
            if u in seen:
                continue
            seen.add(u)
            for v, w in adj[u]:
                if v in seen:
                    continue
                nd = d0 + w
                if nd < dist.get(v, 1e18):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        return []

    def rail_path_through(nodes: List[int], eps_m: float = 35.0) -> List[List[float]]:
        merged: List[List[float]] = []
        for i in range(len(nodes) - 1):
            seg = rail_shortest_path(nodes[i], nodes[i + 1])
            if not seg:
                raise RuntimeError(f"Disconnected rail segment between node {nodes[i]} and {nodes[i+1]}")
            if merged:
                merged.extend(seg[1:])
            else:
                merged.extend(seg)
        return [round_coord(p[0], p[1]) for p in rdp_lonlat(merged, eps_m)]

    # Find extreme northmost and southmost rail nodes in Goa (KR entry/exit borders!)
    connected_nodes = [i for i in range(len(node_lat)) if adj[i]]
    kr_north_node = max(connected_nodes, key=lambda i: node_lat[i])
    kr_south_node = min(connected_nodes, key=lambda i: node_lat[i])

    def stn_node(code: str) -> int:
        s = stations_by_code[code]
        return nearest_rail_node(s["lat"], s["lon"])

    kr_station_order = ["PERN", "THVM", "KRMI", "VEN", "MJO", "SRVX", "MAO", "BLLI", "CNO", "LOL"]
    swr_station_order = ["VSG", "DBM", "SKVL", "CSM", "MJO", "SRVX", "MAO", "SJDA", "CNR", "SVM", "KM", "QLM", "LIM", "DDS", "CRZ", "CLR"]

    kr_nodes = [kr_north_node] + [stn_node(c) for c in kr_station_order if c in stations_by_code] + [kr_south_node]
    swr_nodes = [stn_node(c) for c in swr_station_order if c in stations_by_code]

    # Route KR full Goa mainline & SWR Vasco-Madgaon-Kulem-Dudhsagar-Castle Rock line
    kr_full = rail_path_through(kr_nodes, eps_m=32.0)
    swr_full = rail_path_through(swr_nodes, eps_m=28.0)

    # Slice exact continuous paths for individual rail services
    def service_path(codes: List[str], from_north: bool = False, to_south: bool = False, eps_m: float = 40.0) -> List[List[float]]:
        nodes = []
        if from_north:
            nodes.append(kr_north_node)
        for c in codes:
            if c in stations_by_code:
                nodes.append(stn_node(c))
        if to_south:
            nodes.append(kr_south_node)
        return rail_path_through(nodes, eps_m=eps_m)

    kr_len_km = round(path_length_m(kr_full) / 1000.0, 2)
    swr_len_km = round(path_length_m(swr_full) / 1000.0, 2)

    rail_services = [
        {
            "id": "svc-vande-bharat",
            "lineId": "kr-main",
            "code": "22229/22230",
            "name": "Vande Bharat Express (Madgaon↔Mumbai)",
            "shortName": "Vande Bharat",
            "operator": "KRCL / CR",
            "type": "vande_bharat",
            "color": "#0284c7",
            "accentColor": "#f97316",
            "stopIds": ["st-thvm", "st-mao"],
            "stops": ["Thivim", "Madgaon Junction"],
            "origin": "Mumbai CSMT",
            "destination": "Madgaon Junction",
            "coords": service_path(["PERN", "THVM", "MAO"], from_north=True, eps_m=45.0),
            "maxSpeedKmh": 120,
            "avgSpeedKmh": 86,
            "headwayMin": 1440,
            "cars": 8,
            "direction": "bidirectional",
        },
        {
            "id": "svc-mandovi-exp",
            "lineId": "kr-main",
            "code": "10103/10104",
            "name": "Mandovi Express (Madgaon↔Mumbai)",
            "shortName": "Mandovi Express",
            "operator": "KRCL / CR",
            "type": "express",
            "color": "#dc2626",
            "accentColor": "#fef08a",
            "stopIds": ["st-pern", "st-thvm", "st-krmi", "st-mao"],
            "stops": ["Pernem", "Thivim", "Karmali", "Madgaon Junction"],
            "origin": "Mumbai CSMT",
            "destination": "Madgaon Junction",
            "coords": service_path(["PERN", "THVM", "KRMI", "MAO"], from_north=True, eps_m=45.0),
            "maxSpeedKmh": 110,
            "avgSpeedKmh": 64,
            "headwayMin": 1440,
            "cars": 14,
            "direction": "bidirectional",
        },
        {
            "id": "svc-konkan-kanya",
            "lineId": "kr-main",
            "code": "20111/20112",
            "name": "Konkan Kanya SF Express (Madgaon↔Mumbai)",
            "shortName": "Konkan Kanya",
            "operator": "KRCL / CR",
            "type": "superfast",
            "color": "#7c3aed",
            "accentColor": "#e9d5ff",
            "stopIds": ["st-pern", "st-thvm", "st-krmi", "st-mao"],
            "stops": ["Pernem", "Thivim", "Karmali", "Madgaon Junction"],
            "origin": "Mumbai CSMT",
            "destination": "Madgaon Junction",
            "coords": service_path(["PERN", "THVM", "KRMI", "MAO"], from_north=True, eps_m=45.0),
            "maxSpeedKmh": 110,
            "avgSpeedKmh": 72,
            "headwayMin": 1440,
            "cars": 14,
            "direction": "bidirectional",
        },
        {
            "id": "svc-jan-shatabdi",
            "lineId": "kr-main",
            "code": "12051/12052",
            "name": "Jan Shatabdi Express (Vistadome)",
            "shortName": "Jan Shatabdi",
            "operator": "KRCL / CR",
            "type": "shatabdi",
            "color": "#1d4ed8",
            "accentColor": "#bae6fd",
            "stopIds": ["st-thvm", "st-mao"],
            "stops": ["Thivim", "Madgaon Junction"],
            "origin": "Mumbai CSMT",
            "destination": "Madgaon Junction",
            "coords": service_path(["PERN", "THVM", "MAO"], from_north=True, eps_m=45.0),
            "maxSpeedKmh": 110,
            "avgSpeedKmh": 76,
            "headwayMin": 1440,
            "cars": 10,
            "direction": "bidirectional",
        },
        {
            "id": "svc-mao-mangaluru-memu",
            "lineId": "kr-main",
            "code": "10107/10108",
            "name": "Madgaon–Mangaluru MEMU",
            "shortName": "MAO–MAQ MEMU",
            "operator": "KRCL",
            "type": "memu",
            "color": "#0d9488",
            "accentColor": "#ccfbf1",
            "stopIds": ["st-mao", "st-blli", "st-cno", "st-lol"],
            "stops": ["Madgaon Junction", "Balli", "Canacona", "Loliem"],
            "origin": "Madgaon Junction",
            "destination": "Mangaluru Central",
            "coords": service_path(["MAO", "BLLI", "CNO", "LOL"], to_south=True, eps_m=45.0),
            "maxSpeedKmh": 95,
            "avgSpeedKmh": 58,
            "headwayMin": 720,
            "cars": 8,
            "direction": "bidirectional",
        },
        {
            "id": "svc-goa-express",
            "lineId": "swr-vasco-castlerock",
            "code": "12779/12780",
            "name": "Goa Express (Vasco↔New Delhi)",
            "shortName": "Goa Express",
            "operator": "SWR / NR",
            "type": "superfast",
            "color": "#b45309",
            "accentColor": "#fde68a",
            "stopIds": ["st-vsg", "st-mao", "st-svm", "st-qlm", "st-clr"],
            "stops": ["Vasco da Gama", "Madgaon Junction", "Sanvordem Curchorem", "Kulem", "Castle Rock"],
            "origin": "Vasco da Gama",
            "destination": "Hazrat Nizamuddin (Delhi)",
            "coords": service_path(["VSG", "MAO", "SVM", "QLM", "CLR"], eps_m=38.0),
            "maxSpeedKmh": 100,
            "avgSpeedKmh": 54,
            "headwayMin": 1440,
            "cars": 14,
            "direction": "bidirectional",
        },
        {
            "id": "svc-kulem-vasco-pass",
            "lineId": "swr-vasco-castlerock",
            "code": "56961/56962",
            "name": "Kulem–Vasco da Gama Passenger",
            "shortName": "Kulem–Vasco DEMU",
            "operator": "SWR",
            "type": "passenger",
            "color": "#16a34a",
            "accentColor": "#dcfce7",
            "stopIds": ["st-qlm", "st-km", "st-svm", "st-cnr", "st-sjda", "st-mao", "st-srvx", "st-mjo", "st-csm", "st-skvl", "st-dbm", "st-vsg"],
            "stops": ["Kulem", "Kalay", "Sanvordem Curchorem", "Chandor Goa", "Sanjuje-da-Areyal", "Madgaon Junction", "Suravali", "Majorda Junction", "Cansaulim", "Sankaval", "Dabolim", "Vasco da Gama"],
            "origin": "Kulem",
            "destination": "Vasco da Gama",
            "coords": service_path(["QLM", "KM", "SVM", "CNR", "SJDA", "MAO", "SRVX", "MJO", "CSM", "SKVL", "DBM", "VSG"], eps_m=38.0),
            "maxSpeedKmh": 75,
            "avgSpeedKmh": 34,
            "headwayMin": 240,
            "cars": 6,
            "direction": "bidirectional",
        },
        {
            "id": "svc-dudhsagar-shuttle",
            "lineId": "swr-vasco-castlerock",
            "code": "SWR-DDS",
            "name": "Dudhsagar Ghat Rail Shuttle",
            "shortName": "Dudhsagar Shuttle",
            "operator": "SWR",
            "type": "shuttle",
            "color": "#0891b2",
            "accentColor": "#cffafe",
            "stopIds": ["st-qlm", "st-lim", "st-dds", "st-crz", "st-clr"],
            "stops": ["Kulem", "Sonaulim", "Dudhsagar", "Caranzol", "Castle Rock"],
            "origin": "Kulem",
            "destination": "Castle Rock",
            "coords": service_path(["QLM", "LIM", "DDS", "CRZ", "CLR"], eps_m=22.0),
            "maxSpeedKmh": 45,
            "avgSpeedKmh": 25,
            "headwayMin": 180,
            "cars": 4,
            "direction": "bidirectional",
        },
    ]

    for s in rail_services:
        s["lengthKm"] = round(path_length_m(s["coords"]) / 1000.0, 2)

    rail_lines = [
        {
            "id": "kr-main",
            "n": "Konkan Railway",
            "name": "Konkan Railway Main Line (Goa)",
            "shortName": "Konkan Railway",
            "operator": "KRCL",
            "code": "KR",
            "color": "#1d63b8",
            "gauge": "1676 mm Broad Gauge",
            "electrified": True,
            "stationIds": [f"st-{c.lower()}" for c in kr_station_order if c in stations_by_code],
            "serviceIds": [s["id"] for s in rail_services if s["lineId"] == "kr-main"],
            "coords": kr_full,
            "tunnels": tunnels,
            "lengthKm": kr_len_km,
        },
        {
            "id": "swr-vasco-castlerock",
            "n": "SWR Ghat Line",
            "name": "South Western Railway (Vasco–Madgaon–Kulem–Dudhsagar–Castle Rock)",
            "shortName": "SWR Ghat Line",
            "operator": "SWR",
            "code": "SWR",
            "color": "#c95b12",
            "gauge": "1676 mm Broad Gauge",
            "electrified": True,
            "stationIds": [f"st-{c.lower()}" for c in swr_station_order if c in stations_by_code],
            "serviceIds": [s["id"] for s in rail_services if s["lineId"] == "swr-vasco-castlerock"],
            "coords": swr_full,
            "lengthKm": swr_len_km,
        },
    ]

    # Sort stations north-to-south for neat display
    stations = sorted(stations_by_code.values(), key=lambda x: (-x["lat"], x["lon"]))
    return rail_lines, rail_services, stations


# ---------------------------------------------------------------------------
# 2. KTC BUS NETWORK (OSM stands/stops + A* road-graph snapped corridors)
# ---------------------------------------------------------------------------

def build_road_graph_from_local():
    """Exact Python port of src/game/goaData.ts buildRoadGraph() + A* routing."""
    with open(os.path.join(DATA_DIR, "goa-meta.json"), "r", encoding="utf-8") as f:
        meta = json.load(f)
    with open(os.path.join(DATA_DIR, "goa-roads-major.json"), "r", encoding="utf-8") as f:
        roads = json.load(f)

    orig_lat = meta["origin"]["lat"]
    orig_lon = meta["origin"]["lon"]
    m_lat = meta["origin"]["mPerDegLat"]
    m_lon = meta["origin"]["mPerDegLon"]

    cell_size = 36
    grid: Dict[int, List[int]] = {}
    nx: List[float] = []
    nz: List[float] = []
    adj: List[List[Tuple[int, float, float, str, int]]] = []

    def hash_cell(cx: int, cz: int) -> int:
        return (cx + 32768) * 65536 + (cz + 32768)

    def get_or_create_node(x: float, z: float) -> int:
        cx = math.floor(x / cell_size)
        cz = math.floor(z / cell_size)
        best_id = -1
        best_d2 = 34 * 34
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                lst = grid.get(hash_cell(cx + dx, cz + dz))
                if not lst:
                    continue
                for nid in lst:
                    d2 = (nx[nid] - x) ** 2 + (nz[nid] - z) ** 2
                    if d2 < best_d2:
                        best_d2 = d2
                        best_id = nid
        if best_id != -1:
            return best_id
        nid = len(nx)
        nx.append(x)
        nz.append(z)
        adj.append([])
        grid.setdefault(hash_cell(cx, cz), []).append(nid)
        return nid

    for rd in roads:
        pts = rd["p"]
        cls = rd["c"]
        wf = 0.85 if cls == 0 else 0.92 if cls == 1 else 1.0 if cls == 2 else 1.15 if cls == 3 else 1.3
        name = rd.get("n") or rd.get("r") or ""
        bridge = 1 if rd.get("b") == 1 else 0
        prev = -1
        for j in range(0, len(pts), 2):
            nid = get_or_create_node(pts[j], pts[j + 1])
            if prev != -1 and prev != nid:
                d = math.hypot(nx[nid] - nx[prev], nz[nid] - nz[prev])
                w = max(d * wf, 1.0)
                adj[prev].append((nid, w, d, name, bridge))
                adj[nid].append((prev, w, d, name, bridge))
            prev = nid

    # Restrict snapping to the largest connected component so stops never snap to isolated road stubs
    comp_id = [-1] * len(nx)
    comp_sizes: Dict[int, int] = {}
    for i in range(len(nx)):
        if comp_id[i] != -1 or not adj[i]:
            continue
        stack = [i]
        comp_id[i] = i
        cnt = 0
        while stack:
            u = stack.pop()
            cnt += 1
            for v, *_ in adj[u]:
                if comp_id[v] == -1:
                    comp_id[v] = i
                    stack.append(v)
        comp_sizes[i] = cnt
    main_comp = max(comp_sizes, key=lambda c: comp_sizes[c])

    def world_to_lonlat(x: float, z: float) -> List[float]:
        lon = orig_lon + x / m_lon
        lat = orig_lat - z / m_lat
        lat, lon = clamp_bounds(lat, lon)
        return round_coord(lon, lat)

    def find_nearest(lat: float, lon: float) -> int:
        x = (lon - orig_lon) * m_lon
        z = (orig_lat - lat) * m_lat
        cx = math.floor(x / cell_size)
        cz = math.floor(z / cell_size)
        best = -1
        best_d2 = 1e18
        for radius in range(0, 151):
            if best != -1 and radius * cell_size > math.sqrt(best_d2) + cell_size:
                break
            for dx in range(-radius, radius + 1):
                for dz in range(-radius, radius + 1):
                    if radius > 0 and abs(dx) != radius and abs(dz) != radius:
                        continue
                    bkt = grid.get(hash_cell(cx + dx, cz + dz))
                    if not bkt:
                        continue
                    for nid in bkt:
                        if comp_id[nid] != main_comp:
                            continue
                        d2 = (nx[nid] - x) ** 2 + (nz[nid] - z) ** 2
                        if d2 < best_d2:
                            best_d2 = d2
                            best = nid
        return best

    def astar(start: int, goal: int) -> Tuple[List[List[float]], float, List[str]]:
        if start == goal or start < 0 or goal < 0:
            return [], 0.0, []
        gx = nx[goal]
        gz = nz[goal]
        g_score = {start: 0.0}
        came: Dict[int, int] = {}
        came_info: Dict[int, Tuple[float, str, int]] = {}
        pq = [(math.hypot(gx - nx[start], gz - nz[start]) * 0.85, start)]
        closed = set()
        while pq:
            _, cur = heapq.heappop(pq)
            if cur == goal:
                pts: List[List[float]] = []
                bridges = []
                seen_br = set()
                total_d = 0.0
                u = cur
                while u in came:
                    d, rname, br = came_info[u]
                    total_d += d
                    if br == 1 and rname and rname not in seen_br:
                        seen_br.add(rname)
                        bridges.append(rname)
                    pts.append(world_to_lonlat(nx[u], nz[u]))
                    u = came[u]
                pts.append(world_to_lonlat(nx[start], nz[start]))
                pts.reverse()
                bridges.reverse()
                return pts, total_d, bridges
            if cur in closed:
                continue
            closed.add(cur)
            base_g = g_score[cur]
            for nxt, w, d, rname, br in adj[cur]:
                if nxt in closed:
                    continue
                tentative = base_g + w
                if tentative < g_score.get(nxt, 1e18):
                    g_score[nxt] = tentative
                    came[nxt] = cur
                    came_info[nxt] = (d, rname, br)
                    h = math.hypot(gx - nx[nxt], gz - nz[nxt]) * 0.85
                    heapq.heappush(pq, (tentative + h, nxt))
        raise RuntimeError(f"A* road route not found between {start} and {goal}")

    return find_nearest, astar, len(nx), sum(len(a) for a in adj) // 2


def build_bus_network() -> Tuple[List[dict], List[dict], dict]:
    bus_stn_els = query_overpass(
        f'[out:json][timeout:45];nwr({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["amenity"="bus_station"];out center tags;',
        "bus_stations",
    )
    bus_stop_els = query_overpass(
        f'[out:json][timeout:45];node({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["highway"="bus_stop"];out body;',
        "bus_stops",
    )

    # Index OSM bus_stations by clean name
    osm_stations: List[dict] = []
    for el in bus_stn_els:
        t = el.get("tags") or {}
        name = (t.get("name:en") or t.get("name") or "").strip()
        if not is_clean_latin_name(name):
            continue
        lat = el.get("lat") if el.get("lat") is not None else (el.get("center") or {}).get("lat")
        lon = el.get("lon") if el.get("lon") is not None else (el.get("center") or {}).get("lon")
        if lat is None or lon is None or not in_bounds(lat, lon):
            continue
        osm_stations.append({
            "name": name,
            "lat": lat,
            "lon": lon,
            "osm": f"{el['type']}/{el['id']}",
        })

    def match_osm_station(keywords: List[str], fallback_name: str, is_stand: bool = True) -> dict:
        for kw in keywords:
            for st in osm_stations:
                if kw.lower() in st["name"].lower():
                    return {
                        "lat": round(st["lat"], 5),
                        "lon": round(st["lon"], 5),
                        "osm": st["osm"],
                        "source": "osm_bus_station",
                        "kind": "ktc_stand" if is_stand else "hub_stop",
                    }
        # Also search clean named OSM bus_stops
        for kw in keywords:
            for el in bus_stop_els:
                t = el.get("tags") or {}
                nm = (t.get("name:en") or t.get("name") or "").strip()
                if is_clean_latin_name(nm) and kw.lower() in nm.lower() and in_bounds(el["lat"], el["lon"]):
                    if not nm.lower().startswith(("to ", "r: to ", "y: to ", "bus to ")):
                        return {
                            "lat": round(el["lat"], 5),
                            "lon": round(el["lon"], 5),
                            "osm": f"node/{el['id']}",
                            "source": "osm_bus_stop",
                            "kind": "ktc_stand" if is_stand else "hub_stop",
                        }
        lat, lon = FALLBACK_STOP_COORDS[fallback_name]
        return {
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "osm": None,
            "source": "goa_places_verified",
            "kind": "ktc_stand" if is_stand else "hub_stop",
        }

    # Guaranteed key KTC stands & required Goa hubs
    MAJOR_HUB_SPECS = [
        ("bs-panaji-ktc", "Panaji KTC Bus Stand", ["panjim ktc", "panaji ktc"], True),
        ("bs-mapusa-ktc", "Mapusa KTC Bus Stand", ["mapusa ktc"], True),
        ("bs-margao-ktc", "Margao KTC Bus Stand", ["margao ktc"], True),
        ("bs-vasco-ktc", "Vasco KTC Bus Stand", ["vasco ktc"], True),
        ("bs-ponda-ktc", "Ponda KTC Bus Stand", ["ponda bus station"], True),
        ("bs-calangute", "Calangute Bus Stand", ["calangute bus stand"], True),
        ("bs-baga", "Baga Beach Bus Stop", ["baga beach bus stop"], False),
        ("bs-anjuna", "Anjuna Beach", ["anjuna beach"], False),
        ("bs-vagator", "Vagator", ["vagator beach road"], False),
        ("bs-candolim", "Candolim", ["candolim"], False),
        ("bs-miramar", "Miramar Beach", ["miramar beach"], False),
        ("bs-dona-paula", "Dona Paula", ["dona paula"], False),
        ("bs-porvorim", "Porvorim", ["porvorim copel", "porvorim old bazaar"], False),
        ("bs-old-goa", "Old Goa", ["old goa - piedade", "old goa"], False),
        ("bs-karmali", "Karmali Station", ["karmali"], False),
        ("bs-goi", "Dabolim Airport (GOI)", ["dabolim airport"], False),
        ("bs-gox", "Mopa Airport (GOX)", ["gox mopa airport", "mopa airport - city shuttle"], True),
        ("bs-pernem-ktc", "Pernem KTC Bus Stand", ["pernem ktc"], True),
        ("bs-bicholim-ktc", "Bicholim KTC Bus Stand", ["bicholim bus stand"], True),
        ("bs-valpoi-ktc", "Valpoi KTC Bus Stand", ["ktc valpoi"], True),
        ("bs-canacona-ktc", "Canacona (Chaudi) KTC", ["canacona"], True),
        ("bs-palolem", "Palolem", ["palolem"], False),
        ("bs-colva", "Colva", ["colva beach", "colva"], False),
        ("bs-benaulim", "Benaulim", ["benaulim"], False),
        ("bs-cansaulim", "Cansaulim", ["cansaulim"], False),
        ("bs-curchorem-ktc", "Curchorem Bus Stand", ["curchorem bus stand"], True),
        ("bs-sanquelim-ktc", "Sanquelim KTC Bus Stand", ["sankhali ktc"], True),
        ("bs-quepem", "Quepem", ["quepem"], False),
        ("bs-sanguem", "Sanguem Bus Stand", ["sanguem bus stand"], True),
        ("bs-cuncolim", "Cuncolim Bus Stand", ["cuncolim"], True),
        ("bs-assonora", "Assonora Bus Stand", ["assonora bus stand"], True),
        ("bs-honda", "Honda Bus Stand", ["honda bus stand"], True),
        ("bs-marcela", "Marcela Bus Stand", ["marcela bus stand"], False),
        ("bs-kulem", "Kulem", ["kulem"], False),
    ]

    bus_stops: List[dict] = []
    stops_by_id: Dict[str, dict] = {}
    for sid, label, kws, is_stand in MAJOR_HUB_SPECS:
        info = match_osm_station(kws, label, is_stand=is_stand)
        rec = {
            "id": sid,
            "name": label,
            "kind": info["kind"],
            "major": True,
            "lat": info["lat"],
            "lon": info["lon"],
            "osm": info["osm"],
            "source": info["source"],
        }
        bus_stops.append(rec)
        stops_by_id[sid] = rec

    # Add clean remaining OSM bus_stations not already within 400m
    def too_close(lat: float, lon: float, min_m: float = 350.0) -> bool:
        for s in bus_stops:
            if haversine_m(lat, lon, s["lat"], s["lon"]) < min_m:
                return True
        return False

    for st in osm_stations:
        if too_close(st["lat"], st["lon"], 350.0):
            continue
        slug = re.sub(r"[^a-z0-9]+", "-", st["name"].lower()).strip("-")[:28]
        sid = f"bs-{slug}"
        if sid in stops_by_id:
            continue
        rec = {
            "id": sid,
            "name": st["name"][:48],
            "kind": "bus_station",
            "major": False,
            "lat": round(st["lat"], 5),
            "lon": round(st["lon"], 5),
            "osm": st["osm"],
            "source": "osm_bus_station",
        }
        bus_stops.append(rec)
        stops_by_id[sid] = rec

    # Fill up to ~124 clean named OSM highway=bus_stop nodes (preferring shelter/operator/distinct names)
    TARGET_STOPS = 124
    candidates = []
    for el in bus_stop_els:
        t = el.get("tags") or {}
        name = (t.get("name:en") or t.get("name") or "").strip()
        if not is_clean_latin_name(name):
            continue
        low = name.lower()
        if low in ("bus stop", "bus stand", "stop", "ktc") or low.startswith(("r: to ", "y: to ", "g: to ", "b: to ", "o: to ")):
            continue
        lat, lon = el.get("lat"), el.get("lon")
        if lat is None or lon is None or not in_bounds(lat, lon):
            continue
        score = 0
        if t.get("shelter") == "yes":
            score += 3
        if t.get("bench") == "yes":
            score += 1
        if t.get("operator"):
            score += 3
        if t.get("public_transport"):
            score += 2
        if not low.startswith("to "):
            score += 2
        if len(name) >= 6:
            score += 1
        candidates.append((score, el["id"], name[:48], lat, lon))

    candidates.sort(key=lambda x: (-x[0], x[2]))
    seen_names = {s["name"].lower() for s in bus_stops}
    for _score, oid, name, lat, lon in candidates:
        if len(bus_stops) >= TARGET_STOPS:
            break
        if name.lower() in seen_names or too_close(lat, lon, 450.0):
            continue
        seen_names.add(name.lower())
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:28]
        sid = f"bs-{slug}"
        if sid in stops_by_id:
            sid = f"bs-{oid}"
        rec = {
            "id": sid,
            "name": name,
            "kind": "bus_stop",
            "major": False,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "osm": f"node/{oid}",
            "source": "osm_bus_stop",
        }
        bus_stops.append(rec)
        stops_by_id[sid] = rec

    # Build Python A* road graph from public/data/goa-roads-major.json
    find_nearest, astar, g_nodes, g_edges = build_road_graph_from_local()
    print(f"[road_graph] Loaded {g_nodes} nodes, {g_edges} edges from goa-roads-major.json")

    def route_between_stops(stop_ids: List[str], eps_m: float = 20.0) -> Tuple[List[List[float]], float, List[str]]:
        full_pts: List[List[float]] = []
        total_m = 0.0
        bridges: List[str] = []
        seen_br = set()
        for i in range(len(stop_ids) - 1):
            a = stops_by_id[stop_ids[i]]
            b = stops_by_id[stop_ids[i + 1]]
            na = find_nearest(a["lat"], a["lon"])
            nb = find_nearest(b["lat"], b["lon"])
            seg, seg_m, seg_br = astar(na, nb)
            if not seg:
                raise RuntimeError(f"Empty road route {a['name']} -> {b['name']}")
            total_m += seg_m
            for bn in seg_br:
                if bn not in seen_br:
                    seen_br.add(bn)
                    bridges.append(bn)
            if full_pts:
                full_pts.extend(seg[1:])
            else:
                full_pts.extend(seg)
        simplified = [round_coord(p[0], p[1]) for p in rdp_lonlat(full_pts, eps_m)]
        return simplified, round(total_m / 1000.0, 2), bridges

    # 14 authentic KTC Bus Corridors (EV Airport + Express + Coastal + Heritage + Hinterland)
    ROUTE_SPECS = [
        ("bus-ev-1", "EV-1", "Panaji – Mopa Airport (GOX)", "ev_airport", "#10b981", 48, 30,
         ["bs-panaji-ktc", "bs-mapusa-ktc", "bs-gox"]),
        ("bus-ktc-101", "KTC-101", "Panaji – Margao Express", "express", "#dc2626", 46, 15,
         ["bs-panaji-ktc", "bs-margao-ktc"]),
        ("bus-ktc-102", "KTC-102", "Panaji – Mapusa Express", "express", "#e11d48", 42, 10,
         ["bs-panaji-ktc", "bs-mapusa-ktc"]),
        ("bus-ktc-103", "KTC-103", "Panaji – Vasco da Gama", "express", "#ea580c", 44, 15,
         ["bs-panaji-ktc", "bs-vasco-ktc"]),
        ("bus-ktc-104", "KTC-104", "Panaji – Calangute – Baga", "coastal", "#0284c7", 34, 20,
         ["bs-panaji-ktc", "bs-porvorim", "bs-candolim", "bs-calangute", "bs-baga"]),
        ("bus-ktc-105", "KTC-105", "Panaji – Ponda Express", "express", "#b91c1c", 40, 20,
         ["bs-panaji-ktc", "bs-old-goa", "bs-ponda-ktc"]),
        ("bus-ktc-106", "KTC-106", "Margao – Palolem – Canacona", "express", "#d97706", 42, 30,
         ["bs-margao-ktc", "bs-cuncolim", "bs-canacona-ktc", "bs-palolem"]),
        ("bus-ktc-107", "KTC-107", "Margao – Colva – Vasco", "coastal", "#0d9488", 36, 30,
         ["bs-margao-ktc", "bs-colva", "bs-cansaulim", "bs-goi", "bs-vasco-ktc"]),
        ("bus-ktc-108", "KTC-108", "Panaji – Miramar – Dona Paula", "ev_city", "#2563eb", 28, 15,
         ["bs-panaji-ktc", "bs-miramar", "bs-dona-paula"]),
        ("bus-ktc-109", "KTC-109", "Mapusa – Anjuna – Vagator", "coastal", "#7c3aed", 30, 25,
         ["bs-mapusa-ktc", "bs-anjuna", "bs-vagator"]),
        ("bus-ktc-110", "KTC-110", "Panaji – Old Goa – Karmali", "heritage", "#be123c", 34, 20,
         ["bs-panaji-ktc", "bs-old-goa", "bs-karmali"]),
        ("bus-ktc-111", "KTC-111", "Panaji – Dabolim Airport (GOI)", "ev_airport", "#059669", 46, 30,
         ["bs-panaji-ktc", "bs-goi"]),
        ("bus-ktc-112", "KTC-112", "Margao – Curchorem – Kulem", "hinterland", "#9a3412", 38, 40,
         ["bs-margao-ktc", "bs-quepem", "bs-curchorem-ktc", "bs-sanguem", "bs-kulem"]),
        ("bus-ktc-113", "KTC-113", "Mapusa – Bicholim – Valpoi", "hinterland", "#4f46e5", 38, 30,
         ["bs-mapusa-ktc", "bs-assonora", "bs-bicholim-ktc", "bs-sanquelim-ktc", "bs-honda", "bs-valpoi-ktc"]),
    ]

    bus_routes: List[dict] = []
    for rid, code, name, svc_type, color, avg_kmh, headway, sids in ROUTE_SPECS:
        coords, dist_km, bridges = route_between_stops(sids, eps_m=22.0)
        bus_routes.append({
            "id": rid,
            "code": code,
            "name": name,
            "operator": "KTCL",
            "serviceType": svc_type,
            "color": color,
            "stopIds": sids,
            "stops": [stops_by_id[s]["name"] for s in sids],
            "bridges": bridges,
            "coords": coords,
            "lengthKm": dist_km,
            "avgSpeedKmh": avg_kmh,
            "headwayMin": headway,
        })
        print(f"  [bus] {code:7s} {name:34s} {len(coords):3d} pts  {dist_km:4.1f} km  bridges={bridges[:3]}")

    graph_stats = {"nodes": g_nodes, "edges": g_edges}
    return bus_stops, bus_routes, graph_stats


# ---------------------------------------------------------------------------
# 3. GOA RIVER NAVIGATION DEPARTMENT FERRIES
# ---------------------------------------------------------------------------

def build_ferry_network() -> Tuple[List[dict], List[dict]]:
    term_els = query_overpass(
        f'[out:json][timeout:45];node({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["amenity"="ferry_terminal"];out body;',
        "ferry_terminals",
    )
    way_els = query_overpass(
        f'[out:json][timeout:45];way({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["route"="ferry"];out geom tags;',
        "ferry_ways",
    )

    ways_by_id = {e["id"]: e for e in way_els if e.get("type") == "way"}
    terms_by_id = {e["id"]: e for e in term_els if e.get("type") == "node"}

    # Verified heritage coords from public/data/goa-heritage.json
    with open(os.path.join(DATA_DIR, "goa-heritage.json"), "r", encoding="utf-8") as f:
        heritage = json.load(f)
    heritage_by_name = {h["name"]: h for h in heritage}

    # Explicit metadata for Goa RND ferry routes + 2 historic crossings replaced by road bridges
    # (id, name, river, from_name, to_name, osm_way_id_or_None, vessels, hours, headway, vehicle, status, fallback_coords)
    FERRY_SPECS = [
        ("fr-panaji-betim", "Panaji ↔ Betim", "Mandovi", "Panaji Ferry Terminal", "Betim Ferry Terminal", 318664607, 2, "06:00–22:00", 12, True, "active",
         [[heritage_by_name["Panaji Ferry Terminal"]["lon"], heritage_by_name["Panaji Ferry Terminal"]["lat"]],
          [heritage_by_name["Betim Ferry Terminal"]["lon"], heritage_by_name["Betim Ferry Terminal"]["lat"]]]),
        ("fr-ribandar-chorao", "Ribandar ↔ Chorao", "Mandovi", "Ribandar Ferry Terminal", "Chorao Ferry Terminal", 71402401, 4, "06:00–02:00", 10, True, "active", None),
        ("fr-oldgoa-divar", "Old Goa ↔ Divar (Piedade)", "Mandovi", "Old Goa Ferry Terminal", "Piedade (Divar) Ferry Terminal", 157075870, 2, "06:00–02:15", 15, True, "active", None),
        ("fr-stpedro-divar", "St. Pedro ↔ Divar", "Mandovi", "St. Pedro (Bainguinim)", "Divar Jetty", None, 1, "06:30–00:45", 20, True, "active",
         [[terms_by_id[7195250669]["lon"], terms_by_id[7195250669]["lat"]] if 7195250669 in terms_by_id else [73.87759, 15.50058],
          [terms_by_id[1693125847]["lon"], terms_by_id[1693125847]["lat"]] if 1693125847 in terms_by_id else [73.87860, 15.50517]]),
        ("fr-pomburpa-chorao", "Pomburpa ↔ Chorao", "Mapusa", "Pomburpa Ferry Terminal", "Chorao North Ferry Terminal", 179764632, 1, "06:00–00:10", 20, True, "active", None),
        ("fr-naroa-divar", "Naroa ↔ Divar", "Mandovi", "Naroa Ferry Terminal", "Divar (Naroa) Terminal", 251408180, 1, "06:00–24:00", 20, True, "active", None),
        ("fr-naroa-vanxim", "Naroa (Amboi) ↔ Vanxim", "Mandovi", "Vanxim Ferry Terminal", "Amboi (Naroa) Terminal", 251409319, 2, "06:00–23:35", 18, True, "active", None),
        ("fr-estevam-tonca", "St. Estevam (Tonca) ↔ Sarmanas", "Cumbarjua", "Tonca (St. Estevam) Ferry", "Sarmanas Ferry", 428449431, 2, "05:50–22:00", 18, True, "active", None),
        ("fr-cumbarjua-gandaulim", "Cumbarjua ↔ Gandaulim", "Cumbarjua", "Gandaulim Ferry Terminal", "Cumbarjua Ferry Terminal", 251220263, 1, "06:00–23:30", 15, True, "active", None),
        ("fr-tolto-dhauji", "Tolto ↔ Dhauji", "Mandovi", "Dhauji Ferry Terminal", "Tolto (Divar) Terminal", 429234341, 1, "05:50–23:15", 20, True, "active", None),
        ("fr-volvoi-surla", "Volvoi ↔ Surla", "Mandovi", "Volvoi Ferry Terminal", "Surla Ferry Terminal", 545806314, 1, "05:45–23:30", 25, True, "active", None),
        ("fr-maina-volvoi", "Maina ↔ Volvoi", "Mandovi", "Maina Ferry Terminal", "Volvoi Ferry Terminal", 545806317, 1, "05:45–23:30", 25, True, "active", None),
        ("fr-querim-tiracol", "Querim ↔ Tiracol", "Terekhol", "Querim Jetty", "Tiracol Jetty", 199521895, 1, "06:00–22:15", 25, True, "active", None),
        ("fr-camurlim-tuem", "Camurlim ↔ Tuem", "Chapora", "Camurlim Ferry Terminal", "Tuem Ferry Terminal", 1183383961, 1, "06:40–21:00", 25, True, "active", None),
        ("fr-cortalim-madkai", "Cortalim ↔ Madkai", "Zuari", "Cortalim Fisheries Wharf", "Madkai Ferry Terminal", 978895947, 2, "06:00–21:10", 20, True, "active", None),
        ("fr-rassaim-adpai", "Rassaim ↔ Adpai", "Zuari", "Rassaim Ferry Terminal", "Adpai Ferry Terminal", 1412455393, 1, "06:15–21:00", 20, True, "active", None),
        ("fr-rassaim-durbhat", "Rassaim ↔ Durbhat", "Zuari", "Durbhat Ferry Terminal", "Rassaim Ferry Terminal", 1412455395, 2, "06:15–20:30", 20, True, "active", None),
        ("fr-rachol-shiroda", "Rachol ↔ Shiroda", "Zuari", "Shiroda Ferry Terminal", "Rachol Ferry Terminal", 1412449538, 2, "06:15–21:15", 20, True, "active", None),
        # Historic crossings alongside iconic bridges (exact OSM bank / Old Ferry Point coords)
        ("fr-siolim-chopdem", "Siolim ↔ Chopdem", "Chapora", "Siolim Old Ferry Point", "Chopdem Bank", None, 0, "Replaced by Siolim Bridge", 0, False, "historic_bridge",
         [[73.76427, 15.63199], [73.76340, 15.63620]]),
        ("fr-aldona-corjuem", "Aldona ↔ Corjuem", "Mapusa", "Aldona Bank (Corjuem Bridge)", "Corjuem Bank", None, 0, "Replaced by Corjuem Bridge", 0, False, "historic_bridge",
         [[73.87595, 15.59351], [73.87812, 15.59312]]),
    ]

    terminals_out: List[dict] = []
    seen_term_coords: List[Tuple[str, float, float]] = []

    def get_or_add_terminal(name: str, lon: float, lat: float, river: str, osm_ref: Optional[str]) -> str:
        for tid, tlat, tlon in seen_term_coords:
            if haversine_m(lat, lon, tlat, tlon) < 90.0:
                return tid
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:26]
        tid = f"ft-{slug}"
        existing_ids = {t["id"] for t in terminals_out}
        if tid in existing_ids:
            tid = f"{tid}-{len(terminals_out)}"
        terminals_out.append({
            "id": tid,
            "name": name,
            "river": river,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "osm": osm_ref,
        })
        seen_term_coords.append((tid, lat, lon))
        return tid

    def nearest_osm_term_ref(lat: float, lon: float) -> Optional[str]:
        best_ref = None
        best_d = 120.0
        for nid, el in terms_by_id.items():
            d = haversine_m(lat, lon, el["lat"], el["lon"])
            if d < best_d:
                best_d = d
                best_ref = f"node/{nid}"
        return best_ref

    ferry_routes: List[dict] = []
    for fid, name, river, fn, tn, way_id, vessels, hours, headway, veh, status, fallback in FERRY_SPECS:
        coords: List[List[float]] = []
        osm_ref = None
        if way_id and way_id in ways_by_id:
            geom = ways_by_id[way_id].get("geometry") or []
            coords = [round_coord(p["lon"], p["lat"]) for p in geom if in_bounds(p["lat"], p["lon"])]
            osm_ref = f"way/{way_id}"
        if len(coords) < 2 and fallback:
            coords = [round_coord(p[0], p[1]) for p in fallback]
        if len(coords) < 2:
            print(f"  WARN skipping ferry {name}: missing geometry")
            continue
        p0, p1 = coords[0], coords[-1]
        from_id = get_or_add_terminal(fn, p0[0], p0[1], river, nearest_osm_term_ref(p0[1], p0[0]))
        to_id = get_or_add_terminal(tn, p1[0], p1[1], river, nearest_osm_term_ref(p1[1], p1[0]))
        length_m = round(path_length_m(coords))
        ferry_routes.append({
            "id": fid,
            "name": name,
            "operator": "Goa River Navigation Dept",
            "river": river,
            "fromTerminalId": from_id,
            "toTerminalId": to_id,
            "coords": coords,
            "lengthM": length_m,
            "vessels": vessels,
            "hours": hours,
            "headwayMin": headway,
            "vehicleFerry": veh,
            "status": status,
            "color": "#0891b2" if status == "active" else "#64748b",
            "osm": osm_ref,
        })

    return terminals_out, ferry_routes


# ---------------------------------------------------------------------------
# 4. GOA AIRPORTS & COASTAL ARRIVAL/DEPARTURE FLIGHT CORRIDORS
# ---------------------------------------------------------------------------

def build_aviation_network() -> Tuple[List[dict], List[dict]]:
    els = query_overpass(
        f'[out:json][timeout:45];('
        f'way({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["aeroway"="runway"];'
        f'nwr({LAT_MIN},{LON_MIN},{LAT_MAX},{LON_MAX})["aeroway"="aerodrome"];'
        f');out geom tags;',
        "airports",
    )

    # Extract exact main runway centerlines for GOI & GOX
    gox_rwy = [[73.84396, 15.74575], [73.87763, 15.74307]]  # 10/28 west->east
    goi_rwy = [[73.81610, 15.37762], [73.84840, 15.38387]]  # 08/26 west->east
    goi_pts: List[Tuple[float, float]] = []
    for el in els:
        t = el.get("tags") or {}
        if el.get("type") == "way" and t.get("aeroway") == "runway":
            geom = el.get("geometry") or []
            if not geom:
                continue
            lat_avg = sum(p["lat"] for p in geom) / len(geom)
            if lat_avg > 15.65 and t.get("ref") == "10/28":
                gox_rwy = sorted([[p["lon"], p["lat"]] for p in [geom[0], geom[-1]]], key=lambda x: x[0])
            elif 15.36 < lat_avg < 15.40 and t.get("ref") == "08/26":
                for p in geom:
                    goi_pts.append((p["lon"], p["lat"]))
            elif 15.36 < lat_avg < 15.40 and len(geom) == 2 and el["id"] == 1577405582:
                for p in geom:
                    goi_pts.append((p["lon"], p["lat"]))
    if len(goi_pts) >= 2:
        goi_pts.sort(key=lambda x: x[0])
        goi_rwy = [[goi_pts[0][0], goi_pts[0][1]], [goi_pts[-1][0], goi_pts[-1][1]]]

    def mid_coord(rwy):
        return (rwy[0][0] + rwy[1][0]) / 2.0, (rwy[0][1] + rwy[1][1]) / 2.0

    gox_lon, gox_lat = mid_coord(gox_rwy)
    goi_lon, goi_lat = mid_coord(goi_rwy)

    airports = [
        {
            "id": "ap-gox",
            "iata": "GOX",
            "icao": "VOGA",
            "name": "Manohar International Airport (Mopa)",
            "lat": round(gox_lat, 5),
            "lon": round(gox_lon, 5),
            "elevationM": 169,
            "runway": {
                "ref": "10/28",
                "lengthM": round(path_length_m(gox_rwy)),
                "coords": [round_coord(*gox_rwy[0]), round_coord(*gox_rwy[1])],
            },
            "osm": "way/952223958",
        },
        {
            "id": "ap-goi",
            "iata": "GOI",
            "icao": "VOGO",
            "name": "Dabolim Airport (Goa International)",
            "lat": round(goi_lat, 5),
            "lon": round(goi_lon, 5),
            "elevationM": 56,
            "runway": {
                "ref": "08/26",
                "lengthM": round(path_length_m(goi_rwy)),
                "coords": [round_coord(*goi_rwy[0]), round_coord(*goi_rwy[1])],
            },
            "osm": "way/91549529",
        },
    ]

    def bezier_corridor(p0, p1, p2, p3, alt_start: float, alt_end: float, n: int = 12):
        waypoints = []
        coords = []
        for i in range(n + 1):
            t = i / n
            mt = 1.0 - t
            lon = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
            lat = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
            lat, lon = clamp_bounds(lat, lon)
            alt = round(alt_start + (alt_end - alt_start) * (t ** 0.85))
            c = round_coord(lon, lat)
            coords.append(c)
            waypoints.append({"lon": c[0], "lat": c[1], "altM": alt})
        return coords, waypoints

    # All endpoints strictly inside Goa bounds (lat 14.88..15.80, lon 73.65..74.36)
    flight_specs = [
        ("fl-gox-bom", "6E-GOX-BOM", "Mopa (GOX) ↔ Mumbai (BOM)", "ap-gox", "GOX", "BOM", "Mumbai", "#a855f7",
         gox_rwy[0], (73.770, 15.752), (73.700, 15.772), (73.660, 15.795), 169, 3200),
        ("fl-gox-del", "AI-GOX-DEL", "Mopa (GOX) ↔ New Delhi (DEL)", "ap-gox", "GOX", "DEL", "New Delhi", "#c026d3",
         gox_rwy[1], (73.940, 15.738), (74.020, 15.762), (74.110, 15.795), 169, 3600),
        ("fl-gox-blr", "6E-GOX-BLR", "Mopa (GOX) ↔ Bengaluru (BLR)", "ap-gox", "GOX", "BLR", "Bengaluru", "#9333ea",
         gox_rwy[1], (73.960, 15.735), (74.140, 15.650), (74.345, 15.540), 169, 4100),
        ("fl-gox-hyd", "QP-GOX-HYD", "Mopa (GOX) ↔ Hyderabad (HYD)", "ap-gox", "GOX", "HYD", "Hyderabad", "#7e22ce",
         gox_rwy[1], (73.965, 15.742), (74.170, 15.748), (74.345, 15.710), 169, 3900),
        ("fl-goi-bom", "6E-GOI-BOM", "Dabolim (GOI) ↔ Mumbai (BOM)", "ap-goi", "GOI", "BOM", "Mumbai", "#ec4899",
         goi_rwy[0], (73.740, 15.365), (73.675, 15.490), (73.660, 15.785), 56, 3800),
        ("fl-goi-blr", "AI-GOI-BLR", "Dabolim (GOI) ↔ Bengaluru (BLR)", "ap-goi", "GOI", "BLR", "Bengaluru", "#db2777",
         goi_rwy[1], (73.950, 15.400), (74.160, 15.290), (74.345, 15.160), 56, 4200),
        ("fl-goi-del", "UK-GOI-DEL", "Dabolim (GOI) ↔ New Delhi (DEL)", "ap-goi", "GOI", "DEL", "New Delhi", "#be185d",
         goi_rwy[1], (73.940, 15.402), (74.100, 15.580), (74.260, 15.795), 56, 4500),
        ("fl-goi-hyd", "6E-GOI-HYD", "Dabolim (GOI) ↔ Hyderabad (HYD)", "ap-goi", "GOI", "HYD", "Hyderabad", "#e11d48",
         goi_rwy[1], (73.960, 15.405), (74.160, 15.465), (74.345, 15.525), 56, 4000),
    ]

    flight_routes: List[dict] = []
    for fid, code, name, ap_id, iata, peer, city, color, p0, p1, p2, p3, a0, a1 in flight_specs:
        coords, waypoints = bezier_corridor(p0, p1, p2, p3, a0, a1, n=12)
        flight_routes.append({
            "id": fid,
            "code": code,
            "name": name,
            "airportId": ap_id,
            "airportIata": iata,
            "peerIata": peer,
            "peerCity": city,
            "direction": "bidirectional",
            "kind": "commercial",
            "color": color,
            "cruiseAltM": a1,
            "lengthKm": round(path_length_m(coords) / 1000.0, 2),
            "waypoints": waypoints,
            "coords": coords,
        })

    return airports, flight_routes


# ---------------------------------------------------------------------------
# VALIDATION & OUTPUT
# ---------------------------------------------------------------------------

def validate_bounds(data: dict) -> int:
    checked = 0
    bad = []

    def check_pt(label: str, lon: float, lat: float):
        nonlocal checked
        checked += 1
        if not in_bounds(lat, lon):
            bad.append((label, lat, lon))

    for rl in data["railLines"]:
        for lon, lat in rl["coords"]:
            check_pt(f"railLine:{rl['id']}", lon, lat)
        for tn in rl.get("tunnels", []):
            for lon, lat in tn["coords"]:
                check_pt(f"tunnel:{tn['name']}", lon, lat)

    for sv in data["services"]:
        for lon, lat in sv["coords"]:
            check_pt(f"service:{sv['id']}", lon, lat)

    for st in data["stations"]:
        check_pt(f"station:{st['code']}", st["lon"], st["lat"])

    for ft in data["ferryTerminals"]:
        check_pt(f"ferryTerminal:{ft['id']}", ft["lon"], ft["lat"])

    for fr in data["ferryRoutes"]:
        for lon, lat in fr["coords"]:
            check_pt(f"ferryRoute:{fr['id']}", lon, lat)

    for bs in data["busStops"]:
        check_pt(f"busStop:{bs['id']}", bs["lon"], bs["lat"])

    for br in data["busRoutes"]:
        for lon, lat in br["coords"]:
            check_pt(f"busRoute:{br['id']}", lon, lat)

    for ap in data["airports"]:
        check_pt(f"airport:{ap['iata']}", ap["lon"], ap["lat"])
        for lon, lat in ap["runway"]["coords"]:
            check_pt(f"runway:{ap['iata']}", lon, lat)

    for fl in data["flightRoutes"]:
        for lon, lat in fl["coords"]:
            check_pt(f"flightRoute:{fl['id']}", lon, lat)

    if bad:
        raise ValueError(f"Out-of-bounds coordinates detected ({len(bad)}): {bad[:5]}")
    return checked


def main():
    print("=== Building Goa real public transport dataset ===")
    rail_lines, rail_services, stations = build_rail_network()
    bus_stops, bus_routes, road_graph_stats = build_bus_network()
    ferry_terminals, ferry_routes = build_ferry_network()
    airports, flight_routes = build_aviation_network()

    counts = {
        "railLines": len(rail_lines),
        "services": len(rail_services),
        "stations": len(stations),
        "tunnels": sum(len(rl.get("tunnels", [])) for rl in rail_lines),
        "ferryTerminals": len(ferry_terminals),
        "ferryRoutes": len(ferry_routes),
        "ferryRoutesActive": sum(1 for f in ferry_routes if f["status"] == "active"),
        "busStops": len(bus_stops),
        "busStopsMajor": sum(1 for b in bus_stops if b["major"]),
        "busRoutes": len(bus_routes),
        "airports": len(airports),
        "flightRoutes": len(flight_routes),
    }

    payload = {
        "meta": {
            "name": "Goa Real Public Transport Network",
            "version": "1.0.0",
            "bounds": {
                "latMin": LAT_MIN,
                "latMax": LAT_MAX,
                "lonMin": LON_MIN,
                "lonMax": LON_MAX,
            },
            "coordOrder": "[lon, lat]",
            "sources": [
                "OpenStreetMap Overpass API (maps.mail.ru / overpass-api.de / overpass.kumi.systems)",
                "public/data/goa-roads-major.json (A* road graph snapping for KTC buses)",
                "public/data/goa-heritage.json (verified ferry terminals)",
                "Goa River Navigation Department (rnd.goa.gov.in)",
                "Kadamba Transport Corporation Ltd (ktclgoa.com)",
                "Konkan Railway (KRCL) & South Western Railway (SWR)",
            ],
            "roadGraph": road_graph_stats,
            "counts": counts,
            "schema": {
                "railLines": "id, n, name, shortName, operator, code, color, gauge, electrified, stationIds, serviceIds, coords[[lon,lat]], tunnels?, lengthKm",
                "services": "id, lineId, code, name, shortName, operator, type, color, accentColor, stopIds, stops, origin, destination, coords[[lon,lat]], lengthKm, maxSpeedKmh, avgSpeedKmh, headwayMin, cars, direction",
                "stations": "id, code, name, operator, lineIds, kind, major, lat, lon, osm",
                "ferryTerminals": "id, name, river, lat, lon, osm",
                "ferryRoutes": "id, name, operator, river, fromTerminalId, toTerminalId, coords[[lon,lat]], lengthM, vessels, hours, headwayMin, vehicleFerry, status, color, osm",
                "busStops": "id, name, kind, major, lat, lon, osm, source",
                "busRoutes": "id, code, name, operator, serviceType, color, stopIds, stops, bridges, coords[[lon,lat]], lengthKm, avgSpeedKmh, headwayMin",
                "airports": "id, iata, icao, name, lat, lon, elevationM, runway{ref,lengthM,coords}, osm",
                "flightRoutes": "id, code, name, airportId, airportIata, peerIata, peerCity, direction, kind, color, cruiseAltM, lengthKm, waypoints[{lon,lat,altM}], coords[[lon,lat]]",
            },
        },
        "railLines": rail_lines,
        "services": rail_services,
        "stations": stations,
        "ferryTerminals": ferry_terminals,
        "ferryRoutes": ferry_routes,
        "busStops": bus_stops,
        "busRoutes": bus_routes,
        "airports": airports,
        "flightRoutes": flight_routes,
    }

    checked_pts = validate_bounds(payload)

    os.makedirs(DATA_DIR, exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))

    size_bytes = os.path.getsize(OUT_PATH)
    # Re-read to guarantee strict valid JSON
    with open(OUT_PATH, "r", encoding="utf-8") as f:
        json.load(f)

    if size_bytes >= MAX_FILE_BYTES:
        raise RuntimeError(f"Output exceeds 650 KB cap: {size_bytes} bytes")

    print("\n=== DONE ===")
    print(f"File: {OUT_PATH}")
    print(f"Size: {size_bytes:,} bytes ({size_bytes / 1024:.1f} KB, limit < 650.0 KB)")
    print(f"Coords validated in Goa bounds ({LAT_MIN}..{LAT_MAX}, {LON_MIN}..{LON_MAX}): {checked_pts:,}")
    print("Counts:", json.dumps(counts, indent=2))
    print("Top-level keys:", list(payload.keys()))


if __name__ == "__main__":
    main()
