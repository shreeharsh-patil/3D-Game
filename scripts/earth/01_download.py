"""Download the raw open data the Goa Earth tiles are built from.

    python 01_download.py <raw_dir>

Sources (all open licences, see public/earth/SOURCES.md):
  * Overture Maps buildings   (OSM ODbL + Google Open Buildings CC-BY + Microsoft ODbL)
  * Google Open Buildings 2.5D Temporal v1, 2023  (building heights, CC-BY 4.0)
  * Meta / WRI global canopy height v2, ~1 m      (CC-BY 4.0)
  * Copernicus GLO-30 DEM
  * OpenStreetMap via Overpass (ODbL)
Every step is skipped when its output already exists.
"""
import json, os, sys, time, urllib.parse, urllib.request
import numpy as np
import rasterio
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds
from rasterio.merge import merge

RAW = sys.argv[1]
os.makedirs(RAW, exist_ok=True)
W, S, E, N = 73.65, 14.87, 74.38, 15.82
OVERTURE = "s3://overturemaps-us-west-2/release/2026-12-16.0"
UA = {"User-Agent": "goa-earth-builder/1.0"}
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MULTIPLEX="YES",
                  CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_MAX_RETRY="5", GDAL_HTTP_RETRY_DELAY="2")

def out(name): return os.path.join(RAW, name)
def get(url, data=None, timeout=300):
    return urllib.request.urlopen(urllib.request.Request(url, data=data, headers=UA), timeout=timeout).read()

def buildings():
    if os.path.exists(out("ov_buildings.parquet")): return
    import duckdb
    c = duckdb.connect()
    c.execute("install httpfs;load httpfs;install spatial;load spatial;set s3_region='us-west-2';")
    c.execute(f"""copy (select id, height, num_floors, subtype, class, names.primary as name, roof_shape,
        facade_color, sources[1].dataset as src, ST_AsWKB(geometry) as wkb
        from read_parquet('{OVERTURE}/theme=buildings/type=building/*',hive_partitioning=1)
        where bbox.xmin between {W} and {E} and bbox.ymin between {S} and {N})
        to '{out("ov_buildings.parquet")}' (format parquet)""")

def dem():
    if os.path.exists(out("dem.tif")): return
    src = []
    for la in (14, 15):
        for lo in (73, 74):
            n = f"Copernicus_DSM_COG_10_N{la}_00_E{lo:03d}_00_DEM"
            try: src.append(rasterio.open(f"/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"))
            except rasterio.errors.RasterioIOError: print("dem: no tile (open sea)", n)
    # The source grid is offset by half a pixel from whole degrees. Bounds that ignore it make merge() slide all heights by 15 m.
    h = .5 / 3600; a, t = merge(src, bounds=(W - .05 + h, S - .05 + h, E + .05 + h, N + .05 + h))
    with rasterio.open(out("dem.tif"), "w", driver="GTiff", width=a.shape[2], height=a.shape[1], count=1,
                       dtype="float32", crs="EPSG:4326", transform=t, compress="deflate") as d: d.write(a[0], 1)

def quadkey(x, y, z):
    return "".join(str(((x >> i) & 1) | (((y >> i) & 1) << 1)) for i in range(z - 1, -1, -1))

def canopy():
    import math
    z = 10; n = 2 ** z
    tx = lambda lo: int((lo + 180) / 360 * n)
    ty = lambda la: int((1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * n)
    for x in range(tx(W), tx(E) + 1):
        for y in range(ty(N), ty(S) + 1):
            q = quadkey(x, y, z); f = out(f"chm_{q}.tif")
            if os.path.exists(f): continue
            url = f"https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm/{q}.tif"
            try:
                urllib.request.urlretrieve(url, f + ".part"); os.replace(f + ".part", f)
                print("canopy", q, os.path.getsize(f) // 1000, "kB", flush=True)
            except Exception as ex: print("canopy", q, ex, flush=True)

def heights():
    """Google 2.5D Temporal 2023: 0.5 m px (effective ~4 m). Keep building height + presence at 2 m."""
    from concurrent.futures import ThreadPoolExecutor
    from rasterio.enums import Resampling
    l, b, r, t = transform_bounds("EPSG:4326", "EPSG:32643", W, S, E, N)
    todo = {}
    for cell in ("39", "3b"):
        m = json.loads(get(f"https://storage.googleapis.com/open-buildings-temporal-data/v1/manifests/{cell}_EPSG_32643_2023_06_30.json"))
        for ts in m["tilesets"]:
            for s in ts["sources"]:
                a = s["affineTransform"]; x, y = a["translateX"], a["translateY"]
                if x < r and x + 12500 > l and y > b and y - 12500 < t:
                    todo[(x, y, cell)] = m["uriPrefix"].replace("gs://", "https://storage.googleapis.com/") + s["uris"][0]
    print("height tiles", len(todo), flush=True)
    def one(item):
        (x, y, cell), url = item
        f = out(f"bh_{int(x)}_{int(y)}_{cell}.npz")
        if os.path.exists(f): return
        with rasterio.open("/vsicurl/" + url) as d:
            names = [str(q) for q in d.descriptions]
            hi = names.index("building_height") + 1 if "building_height" in names else 2
            pi = names.index("building_presence") + 1 if "building_presence" in names else 3
            h, p = d.read([hi, pi], out_shape=(2, 6250, 6250), resampling=Resampling.average)
        np.savez_compressed(f, h=np.clip(np.nan_to_num(h) * 4, 0, 255).astype("u1"), p=np.clip(np.nan_to_num(p) * 255, 0, 255).astype("u1"))
        print(os.path.basename(f), names, float(np.nanmax(h)), os.path.getsize(f) // 1000, "kB", flush=True)
    with ThreadPoolExecutor(4) as ex: list(ex.map(one, sorted(todo.items())))

OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
BB = f"{S},{W},{N},{E}"
QUERIES = {
  "osm_water": f'(way["natural"="coastline"]({BB});way["natural"="water"]({BB});relation["natural"="water"]({BB});way["waterway"="riverbank"]({BB}););out geom;',
  "osm_roads": f'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|service)$"]({BB});out geom;',
  "osm_rail": f'way["railway"~"^(rail)$"]({BB});out geom;',
  "osm_pois": f'(nwr["name"]["tourism"]({BB});nwr["name"]["historic"]({BB});nwr["name"]["amenity"]({BB});nwr["name"]["natural"~"beach|peak|cape|spring|bay|waterfall"]({BB});nwr["name"]["waterway"="waterfall"]({BB});nwr["name"]["leisure"]({BB});nwr["name"]["shop"]({BB});nwr["name"]["man_made"~"lighthouse|pier"]({BB});nwr["name"]["aeroway"="aerodrome"]({BB});nwr["name"]["railway"="station"]({BB});nwr["name"]["building"~"church|temple|mosque|cathedral|chapel"]({BB}););out center tags;',
  "osm_places": f'node["place"~"^(city|town|village|suburb|hamlet|island|locality|neighbourhood)$"]["name"]({BB});out;',
  "osm_admin": f'(relation["boundary"="administrative"]["admin_level"="4"]["name:en"="Goa"];relation["boundary"="administrative"]["admin_level"~"^(5|6)$"]({BB}););out geom;',
  "osm_clear": f'(way["aeroway"~"^(runway|taxiway|apron|helipad)$"]({BB});nwr["leisure"~"^(pitch|track|swimming_pool)$"]({BB});way["amenity"="parking"]({BB});nwr["landuse"~"^(salt_pond|quarry)$"]({BB});nwr["natural"="bare_rock"]({BB});nwr["man_made"="pier"]({BB}););out geom;',
  "osm_heights": f'(node["ele"]({BB});nwr["building"]["height"]({BB});nwr["building"]["building:levels"]({BB}););out center tags;',
  "osm_beach": f'(nwr["natural"="beach"]({BB});way["natural"="sand"]({BB}););out geom;',
}
def osm():
    for k, q in QUERIES.items():
        if os.path.exists(out(k + ".json")): continue
        for i in range(6):
            try:
                d = get(OVERPASS[i % 2], urllib.parse.urlencode({"data": f"[out:json][timeout:240];{q}"}).encode())
                n = len(json.loads(d)["elements"]); assert n, "empty"
                open(out(k + ".json"), "wb").write(d); print(k, n, len(d) // 1000, "kB", flush=True); break
            except Exception as ex: print(k, "retry", ex, flush=True); time.sleep(8 + 8 * i)

def geonames():
    """Second opinion for place positions (CC-BY 4.0): used where Wikipedia only gives a rounded coordinate."""
    import io, zipfile
    if os.path.exists(out("geonames.json")): return
    z = zipfile.ZipFile(io.BytesIO(get("https://download.geonames.org/export/dump/IN.zip"))); rows = []
    for l in io.TextIOWrapper(z.open("IN.txt"), encoding="utf-8"):
        c = l.rstrip("\n").split("\t"); la, lo = float(c[4]), float(c[5])
        if S < la < N and W < lo < E: rows.append([c[1], c[3], lo, la, c[6], c[7]])
    json.dump(rows, open(out("geonames.json"), "w", encoding="utf-8"), ensure_ascii=False)

for f in sys.argv[2:] or ["buildings", "dem", "canopy", "heights", "osm", "geonames"]:
    t = time.time(); globals()[f](); print(f, "done", round(time.time() - t), "s", flush=True)
