#!/usr/bin/env python3
"""Fetch verified real-world OpenStreetMap coordinates for Goa heritage sites, jetties,
churches, viewpoints, and coastal waterfront anchors missing from (or enriching) goa-places.json.

Outputs public/data/goa-heritage.json using the same origin & world projection as fetch-goa-osm.py.
"""
import json
import math
import os
import time
import urllib.parse
import urllib.request

OVERPASS_URL = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
USER_AGENT = "Goa3DGame/1.0 (OpenStreetMap heritage data builder)"

# Exact origin from scripts/fetch-goa-osm.py / public/data/goa-meta.json
ORIGIN_LAT = 15.4989
ORIGIN_LON = 73.8278
M_PER_DEG_LAT = 110650.0
M_PER_DEG_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))

OUT_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "public",
    "data",
    "goa-heritage.json",
)

# Verified OSM element IDs queried from Overpass API (real exact coordinates)
TARGETS = [
    # (osm_type, osm_id, display_name, kind, category, note)
    ("way", 429448104, "Our Lady of the Immaculate Conception Church", "church", "heritage", "Panaji baroque whitewashed church with twin-flight zigzag external stairway"),
    ("way", 976607776, "Dona Paula Jetty", "pier", "waterfront", "Dona Paula viewpoint concrete pier extending into Mormugao Bay"),
    ("node", 1328303571, "Dona Paula Viewpoint", "viewpoint", "landmark", "Rock-top Image of India sculpture & bay lookout"),
    ("node", 4259954489, "Dona Paula Chapel", "chapel", "heritage", "Historic hillside chapel above Dona Paula headland"),
    ("node", 487257278, "Panaji Ferry Terminal", "ferry", "waterfront", "Panjim-Betim Ro-Ro ferry wharf on Mandovi riverfront"),
    ("node", 2537811205, "Betim Ferry Terminal", "ferry", "waterfront", "North-bank Mandovi ferry wharf opposite Panaji"),
    ("way", 1502796434, "Captain of Ports Jetty", "pier", "waterfront", "Captain of Ports Terminal & offshore casino boarding jetty, Panaji"),
    ("relation", 18159872, "Santa Monica Boat Jetty", "pier", "waterfront", "Mandovi sunset cruise & tourist boat jetty near Patto/Atal Setu"),
    ("way", 1502870766, "Panjim Fisheries Jetty", "pier", "waterfront", "Mandovi riverfront fishing & launch wharf"),
    ("node", 1687185066, "Fontainhas Heritage Quarter", "heritage", "district", "Panaji Latin Quarter center with Portuguese ochre/blue villas & Mangalore roofs"),
    ("node", 10752379573, "Fontainhas Viewpoint", "viewpoint", "district", "Elevated heritage quarter overlook along Altinho slope"),
    ("way", 1204974107, "Maruti Mandir (Altinho/Fontainhas)", "temple", "heritage", "Hilltop saffron-and-white temple overlooking Fontainhas & Mala"),
    ("node", 1328303577, "Miramar Beach Viewpoint", "beach", "waterfront", "Miramar shoreline promenade anchor at Mandovi estuary mouth"),
    ("way", 89536042, "Miramar Beach", "beach", "waterfront", "Miramar golden-sand bayfront anchor"),
    ("relation", 6423947, "Baga Beach", "beach", "waterfront", "Baga north Goa waterfront anchor"),
    ("relation", 6423948, "Calangute Beach", "beach", "waterfront", "Calangute beach waterfront anchor"),
    ("relation", 8111859, "Palolem Beach", "beach", "waterfront", "Palolem crescent bay waterfront anchor (South Goa)"),
    ("relation", 17964273, "Old Goa Jetty", "pier", "waterfront", "Historic Old Goa Mandovi riverfront pier serving Divar Island ferries"),
    ("way", 1349279010, "Arch of Viceroys", "monument", "heritage", "1599 ceremonial laterite riverfront gate between Old Goa Jetty & Se Cathedral"),
    ("way", 1467001285, "Church of St. Cajetan", "church", "heritage", "Corinthian-Baroque domed church opposite Old Goa riverfront"),
    ("way", 1349595944, "Convent of Santa Monica", "heritage", "heritage", "Historic laterite & limewashed convent complex in Old Goa"),
    ("relation", 3569663, "Basilica of Bom Jesus", "church", "heritage", "UNESCO 1605 exposed red-laterite Baroque basilica (Old Goa)"),
    ("way", 201243945, "Se Cathedral", "church", "heritage", "UNESCO limewashed Tuscan-Baroque cathedral with single surviving Golden Bell tower"),
    ("relation", 6411419, "Fort Aguada", "fort", "heritage", "1612 Portuguese red-laterite coastal fortress & ramparts"),
    ("way", 156468581, "Aguada Old Lighthouse (1864)", "lighthouse", "heritage", "Historic 16 m plain white circular masonry lighthouse inside Fort Aguada"),
    ("way", 156468582, "Aguada Lighthouse (1976)", "lighthouse", "landmark", "Active coastal lighthouse west of the 1864 tower"),
    ("way", 194550880, "Reis Magos Fort", "fort", "heritage", "1551 restored red-laterite Mandovi headland fort opposite Panaji"),
]


def to_world(lat: float, lon: float):
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = (ORIGIN_LAT - lat) * M_PER_DEG_LAT
    return round(x, 1), round(z, 1)


OVERPASS_MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]


def fetch_osm_elements():
    nodes = [f"node({oid});" for t, oid, *_ in TARGETS if t == "node"]
    ways = [f"way({oid});" for t, oid, *_ in TARGETS if t == "way"]
    rels = [f"relation({oid});" for t, oid, *_ in TARGETS if t == "relation"]
    ql = "[out:json][timeout:45];(" + "".join(nodes + ways + rels) + ");out center tags;"
    data = urllib.parse.urlencode({"data": ql}).encode()
    last_err = None
    for url in OVERPASS_MIRRORS:
        try:
            print(f"Querying {url} ...")
            req = urllib.request.Request(
                url,
                data=data,
                headers={"User-Agent": USER_AGENT},
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                obj = json.loads(resp.read().decode("utf-8"))
                els = obj.get("elements", [])
                if els:
                    return els
        except Exception as e:
            print(f"Mirror failed ({url}): {e}")
            last_err = e
            time.sleep(1)
    raise RuntimeError(f"All Overpass mirrors failed: {last_err}")


def main():
    els = fetch_osm_elements()
    by_key = {(e["type"], e["id"]): e for e in els}
    records = []
    missing = []

    for osm_type, osm_id, display_name, kind, category, note in TARGETS:
        el = by_key.get((osm_type, osm_id))
        if not el:
            missing.append(f"{osm_type}/{osm_id} ({display_name})")
            continue
        lat = el.get("lat")
        lon = el.get("lon")
        if lat is None or lon is None:
            center = el.get("center") or {}
            lat = center.get("lat")
            lon = center.get("lon")
        if lat is None or lon is None:
            missing.append(f"{osm_type}/{osm_id} (no center)")
            continue
        x, z = to_world(lat, lon)
        tags = el.get("tags") or {}
        records.append({
            "name": display_name,
            "osmName": tags.get("name", ""),
            "kind": kind,
            "category": category,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "x": x,
            "z": z,
            "osm": f"{osm_type}/{osm_id}",
            "note": note,
        })

    if missing:
        print("WARNING missing elements:", missing)

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(records, f, indent=2)
        f.write("\n")

    print(f"Saved {len(records)}/{len(TARGETS)} heritage anchors -> {OUT_PATH} ({os.path.getsize(OUT_PATH)} bytes)")


if __name__ == "__main__":
    main()
