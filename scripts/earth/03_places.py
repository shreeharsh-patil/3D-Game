"""Named places of Goa from OpenStreetMap, enriched with Wikipedia / Wikidata / Commons.

    python 03_places.py <raw_dir> <public/earth>

Only published facts are used: a field that no source gives is left out.
Web answers are cached in <raw_dir>/places_*.json.
"""
import collections, difflib, html, json, math, os, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
import shapely, shapely.ops
from shapely.geometry import LineString, Point
from shapely.ops import polygonize, unary_union

RAW, OUT = sys.argv[1], sys.argv[2]
UA = {"User-Agent": "goa-earth-builder/1.0 (offline open-data map build)"}
WP, WD, CM = "https://en.wikipedia.org/w/api.php", "https://www.wikidata.org/w/api.php", "https://commons.wikimedia.org/w/api.php"
raw = lambda n: os.path.join(RAW, n)
osm = lambda n: json.load(open(raw(n + ".json"), encoding="utf-8"))["elements"]

class Cache:
    def __init__(s, name): s.f = raw(f"places_{name}.json"); s.d = json.load(open(s.f, encoding="utf-8")) if os.path.exists(s.f) else {}
    def save(s): json.dump(s.d, open(s.f, "w", encoding="utf-8"), ensure_ascii=False)
def api(base, **q):
    q = {**q, "format": "json", "formatversion": 2}
    for i in range(7):
        try:
            r = urllib.request.urlopen(urllib.request.Request(base, urllib.parse.urlencode(q).encode(), UA), timeout=60)
            j = json.loads(r.read()); time.sleep(1)
            if j.get("error", {}).get("code") == "ratelimited": raise OSError(j["error"]["code"])
            return j
        except urllib.error.HTTPError as e: wait, err = int(e.headers.get("Retry-After") or 5 * (i + 1)), e
        except OSError as e: wait, err = 5 * (i + 1), e
        print("  wait", wait, base.split("/")[2], err, flush=True); time.sleep(min(wait, 90))
    raise SystemExit("API keeps refusing: " + base)
def batches(l, n):
    l = list(l)
    for i in range(0, len(l), n): yield l[i:i + n]

fold = lambda s: "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower()
STOP = {"the", "of", "goa", "shri", "shree", "sri", "in", "at", "and", "india", "st", "saint"}
norm = lambda s: " ".join(w for w in re.findall(r"[a-z0-9]+", fold(s).replace("'", "")) if w not in STOP)
def metres(a, b): return math.hypot((a[0] - b[0]) * 107270, (a[1] - b[1]) * 110650)

# ---- Goa outline and talukas
def poly(e):
    ls = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]]) for m in e["members"] if m["type"] == "way" and m.get("role") != "inner" and len(m.get("geometry", [])) > 1]
    return unary_union(list(polygonize(unary_union(ls))))
adm = osm("osm_admin")
goa = poly(next(e for e in adm if e["tags"].get("admin_level") == "4")).buffer(.004); shapely.prepare(goa)
dist = {e["tags"].get("name"): poly(e) for e in adm if e["tags"].get("name") in ("North Goa", "South Goa", "Kushavati")}
tal = [(e["tags"]["name"], poly(e)) for e in adm if e["tags"].get("admin_level") == "6"]
tal = [(n, p) for n, p in tal if not p.is_empty and p.intersection(goa).area / p.area > .9]
print("Goa deg2", round(goa.area, 3), "talukas", [n for n, _ in tal])
def taluka(lon, lat):
    p = Point(lon, lat); d, n = min((g.distance(p), n) for n, g in tal); return n if d < .03 else None

CATS = "city town village locality island beach fort church temple mosque heritage museum waterfall viewpoint nature bridge airport station ferry transport hotel restaurant cafe bar market shop hospital pharmacy school police bank fuel sport other".split()
BASE = dict(city=88, town=74, village=46, locality=24, island=44, beach=52, fort=56, church=34, temple=34, mosque=30, heritage=40, museum=42, waterfall=50, viewpoint=34,
            nature=38, bridge=40, airport=92, station=46, ferry=34, transport=26, hotel=14, restaurant=11, cafe=10, bar=11, market=30, shop=5, hospital=22, pharmacy=8, school=12, police=16, bank=6, fuel=9, sport=14, other=8)
SKIP = {"parking", "toilets", "atm", "recycling", "motorcycle_parking", "bicycle_parking", "waste_transfer_station", "waste_disposal", "none", "shelter", "bench", "drinking_water", "parking_space", "vending_machine", "parking_entrance", "letter_box", "post_box", "water_point", "waste_basket"}
def category(t):
    g = t.get; am, to, hi, na, le = g("amenity"), g("tourism"), g("historic"), g("natural"), g("leisure"); n = fold(g("name:en") or g("name") or ""); b = g("building")
    if g("aeroway") == "aerodrome": return "airport"
    if g("railway") == "station": return "station"
    if am == "ferry_terminal": return "ferry"
    if g("waterway") == "waterfall" or na == "waterfall": return "waterfall"
    if na == "beach": return "beach"
    if hi in ("fort", "castle", "citywalls") or re.search(r"\bfort\b", n) and (hi or to == "attraction"): return "fort"
    if am == "place_of_worship" or b in ("church", "temple", "mosque", "cathedral", "chapel"):
        r = g("religion")
        if r == "christian" or b in ("church", "cathedral", "chapel"): return "church"
        if r in ("hindu", "jain", "buddhist") or b == "temple": return "temple"
        if r == "muslim" or b == "mosque": return "mosque"
        for w, c in (("church|chapel|igreja|basilica|cathedral", "church"), ("temple|mandir|devasthan|devalaya|math", "temple"), ("masjid|mosque|dargah", "mosque")):
            if re.search(w, n): return c
        return "other"
    if to in ("museum", "gallery") or am == "arts_centre": return "museum"
    if to == "viewpoint": return "viewpoint"
    if to in ("hotel", "guest_house", "hostel", "apartment", "motel", "chalet", "camp_site", "caravan_site") or le in ("resort", "beach_resort"): return "hotel"
    if g("man_made") == "lighthouse" or hi and hi not in ("wayside_cross", "wayside_shrine", "yes") or to == "artwork": return "heritage"
    if le in ("nature_reserve", "park", "garden", "bird_hide") or na in ("peak", "cape", "spring", "bay", "wood", "cave_entrance", "hill"): return "nature"
    if am in SKIP: return None
    if am in ("restaurant", "fast_food", "food_court", "ice_cream"): return "restaurant"
    if am == "cafe": return "cafe"
    if am in ("bar", "pub", "nightclub", "biergarten", "casino"): return "bar"
    if am == "marketplace" or g("shop") in ("mall", "supermarket", "department_store"): return "market"
    if am in ("hospital", "clinic", "doctors", "dentist"): return "hospital"
    if am == "pharmacy" or g("shop") == "chemist": return "pharmacy"
    if am in ("school", "college", "university", "kindergarten", "research_institute", "library"): return "school"
    if am == "police": return "police"
    if am in ("bank", "bureau_de_change"): return "bank"
    if am in ("fuel", "charging_station"): return "fuel"
    if am in ("bus_station", "taxi", "car_rental", "bicycle_rental", "boat_rental", "motorcycle_rental") or g("man_made") == "pier": return "transport"
    if le in ("pitch", "sports_centre", "stadium", "fitness_centre", "swimming_pool", "water_park", "golf_course", "sports_hall", "horse_riding", "track", "marina"): return "sport"
    if g("shop"): return "shop"
    if to in ("attraction", "theme_park", "zoo", "aquarium"): return "zoo" and ("nature" if to in ("zoo", "aquarium") else "church" if re.search("church|chapel|basilica", n) else "temple" if re.search("temple|mandir", n) else "heritage" if hi else "other")
    return "other"
PL = dict(city="city", town="town", village="village", suburb="locality", hamlet="locality", neighbourhood="locality", locality="locality", island="island", islet="island")

rows = []
def clean(s): return re.sub(r"\s+", " ", s).strip()
latin = lambda s: s and any("a" <= c <= "z" for c in fold(s))
def add(e, cat):
    t = e["tags"]; q = e if "lat" in e else e.get("center")
    if not q or not cat or not goa.contains(Point(q["lon"], q["lat"])): return
    n = next((x for x in (t.get("name:en"), t.get("name"), t.get("int_name"), t.get("alt_name")) if latin(x)), None)
    if not n or len(clean(n)) < 2: return
    d = {}
    put = lambda k, v, m=140: d.__setitem__(k, clean(v)[:m]) if v and clean(v) else None
    web = t.get("website") or t.get("contact:website") or t.get("url")
    if web and not re.match("https?://", web): web = "https://" + web
    if web and re.match(r"https?://[\w.-]+\.\w+", web) and len(web) < 160: d["web"] = web.split("?")[0] if "utm_" in web else web
    put("tel", t.get("phone") or t.get("contact:phone"), 60); put("hours", t.get("opening_hours"))
    a = t.get("addr:full") or ", ".join(x for x in (" ".join(y for y in (t.get("addr:housenumber"), t.get("addr:street")) if y), t.get("addr:city")) if x)
    if a and a != t.get("addr:city"): put("addr", a, 120)
    # OSM descriptions here are often mappers' notes: Russian remarks or a bare private rating such as "4.3"
    note = t.get("description:en") or t.get("description") or ""
    if not re.search(r"[\u0400-\u04FF]", note) and not re.match(r"^\s*\d([.,]\d)?\s*\*?([\s.]|$)", note): put("desc", note or None, 200)
    try: d["ele"] = round(float(t["ele"].split()[0]))
    except (KeyError, ValueError): pass
    put("cuisine", t.get("cuisine", "").replace("_", " ").replace(";", ", "), 80); put("stars", t.get("stars"), 4)
    wp = t.get("wikipedia", ""); wp = wp[3:] if wp.startswith("en:") else None
    pop = re.sub(r"\D", "", t.get("population", "")); poi = t.get("heritage") or t.get("tourism") == "attraction"
    rows.append(dict(n=clean(n)[:80], c=cat, lon=q["lon"], lat=q["lat"], d=d, q=t.get("wikidata") if re.fullmatch(r"Q\d+", t.get("wikidata", "")) else None, wp=wp, pop=int(pop or 0), hot=bool(poi), area=e["type"] != "node"))
for e in osm("osm_places"): add(e, PL.get(e["tags"]["place"]))
for e in osm("osm_pois"): add(e, category(e["tags"]))
print("in Goa", len(rows))

# ---- dedupe: same kind and name close together, keep the richest
R = dict(shop=120, restaurant=120, cafe=120, bar=120, bank=100, pharmacy=100, fuel=150, hotel=250, locality=500, village=900, town=3000, city=6000, beach=2500, airport=5000, station=800, hospital=300, fort=700, waterfall=900)
GENERIC = {"fort", "beach", "church", "temple", "falls", "waterfall", "waterfalls", "water", "railway", "station", "village", "chapel", "de", "do", "da"}
def key(r):
    w = norm(r["n"]).split(); return " ".join(sorted(x for x in w if x not in GENERIC) or w) or fold(r["n"])
def dedupe(rows):
    by = collections.defaultdict(list); out = []
    for r in sorted(rows, key=lambda r: -(bool(r["q"]) * 8 + bool(r["wp"]) * 4 + len(r["d"]) + r["area"] + r["hot"])):
        k = (r["c"], key(r)); twin = next((o for o in by[k] if metres((o["lon"], o["lat"]), (r["lon"], r["lat"])) < R.get(r["c"], 250)), None)
        if twin:
            for a, b in r["d"].items(): twin["d"].setdefault(a, b)
            for a in ("q", "wp"): twin[a] = twin[a] or r[a]
            twin["pop"] = max(twin["pop"], r["pop"]); twin["hot"] |= r["hot"]
        else: by[k].append(r); out.append(r)
    return out
# INS Hansa is the naval base that shares the runway of the civil airport
for r in rows:
    if r["c"] == "airport" and r["n"].startswith("INS "): r["c"] = "other"
# Checked by hand against the satellite photo and a second source
DROP = {"Aguada Fortress",                  # the lower bastion of Fort Aguada, listed as a second fort
        "Reis Magos Fort Entry / Reception"}  # the ticket desk of the fort
RECAT = {"Rachol Fort Gate": "heritage", "Mopa Airport Logo": "other"}
rows = [r for r in rows if r["n"] not in DROP]
for r in rows: r["c"] = RECAT.get(r["n"], r["c"])
rows = dedupe(rows); print("after dedupe", len(rows))
# The same thing mapped twice, once without a proper kind
near = collections.defaultdict(list)
for r in rows:
    if r["c"] != "other": near[key(r)].append(r)
rows = [r for r in rows if r["c"] != "other" or not any(metres((o["lon"], o["lat"]), (r["lon"], r["lat"])) < 250 for o in near[key(r)])]; print("after cross-kind dedupe", len(rows))

# ---- Wikipedia articles with coordinates in Goa
geo = Cache("geosearch")
w, s, e, n = goa.bounds; la = s
while la <= n + .06:
    lo = w
    while lo <= e + .06:
        k = f"{la:.3f},{lo:.3f}"
        if k not in geo.d and goa.distance(Point(lo, la)) < .1:
            geo.d[k] = [[g["title"], g["lon"], g["lat"]] for g in api(WP, action="query", list="geosearch", gscoord=k.replace(",", "|"), gsradius=10000, gslimit=500)["query"]["geosearch"]]
        lo += .115
    la += .115
geo.save()
titles = {t: (lo, la) for l in geo.d.values() for t, lo, la in l if goa.contains(Point(lo, la))}
# Article positions that the photo shows to be wrong; the OSM position fits
titles["Shanta Durga Temple"] = (73.98548, 15.39615)   # Kavlem: Wikipedia points 1.9 km west, into the forest
titles["Vagator Beach"] = (73.73348, 15.60227)
# Articles with a coordinate rounded to 0.01 degree (up to 700 m off): take GeoNames when it knows the same name nearby
gn = json.load(open(raw("geonames.json"), encoding="utf-8")) if os.path.exists(raw("geonames.json")) else []; moved = []
for t, (lo, la) in list(titles.items()):
    if abs(lo * 100 - round(lo * 100)) > 1e-6 or abs(la * 100 - round(la * 100)) > 1e-6: continue
    hit = [g for g in gn if g[4] == "P" and norm(g[0]) == norm(re.sub(r",.*|\(.*?\)", "", t)) and metres((g[2], g[3]), (lo, la)) < 2500]
    if hit: titles[t] = (hit[0][2], hit[0][3]); moved.append(t)
print("rounded article positions replaced", len(moved), moved)
print("Wikipedia articles in Goa", len(titles))

ent = Cache("wikidata")   # items named by OSM: find their English article
need = [r["q"] for r in rows if r["q"] and r["q"] not in ent.d]
for b in batches(dict.fromkeys(need), 50):
    j = api(WD, action="wbgetentities", ids="|".join(b), props="sitelinks|claims|descriptions", languages="en", sitefilter="enwiki")["entities"]
    for q, x in j.items():
        c = x.get("claims", {}); val = lambda p: next((s["mainsnak"]["datavalue"]["value"] for s in c.get(p, []) if s["mainsnak"].get("datavalue")), None)
        ent.d[q] = dict(t=x.get("sitelinks", {}).get("enwiki", {}).get("title"), img=val("P18"), y=(val("P571") or {}).get("time"), prec=(val("P571") or {}).get("precision"), d=x.get("descriptions", {}).get("en", {}).get("value"))
    ent.save()
wanted = set(titles) | {r["wp"] for r in rows if r["wp"]} | {ent.d[r["q"]]["t"] for r in rows if r["q"] and ent.d.get(r["q"], {}).get("t")}

art = Cache("articles")
for b in batches([t for t in wanted if t not in art.d], 20):
    q = api(WP, action="query", titles="|".join(b), redirects=1, prop="extracts|info|pageimages|pageprops|pageviews|description|coordinates", exintro=1, explaintext=1, exlimit=20, inprop="url", piprop="name", pilimit=50, pvipdays=60, colimit=50)["query"]
    back = {}
    for m in q.get("normalized", []) + q.get("redirects", []): back[m["to"]] = back.get(m["from"], m["from"])
    for p in q["pages"]:
        if p.get("missing"): v = None
        else:
            co = (p.get("coordinates") or [{}])[0]; pv = [x for x in (p.get("pageviews") or {}).values() if x]
            v = dict(t=p["title"], x=p.get("extract", ""), u=p.get("canonicalurl") or p.get("fullurl"), img=p.get("pageimage"), q=p.get("pageprops", {}).get("wikibase_item"), dis="disambiguation" in p.get("pageprops", {}), pv=sum(pv), d=p.get("description"), lon=co.get("lon"), lat=co.get("lat"))
        art.d[p["title"]] = v
        if p["title"] in back: art.d[back[p["title"]]] = v
    art.save()
for t in wanted: art.d.setdefault(t, None)
more = [a["q"] for a in art.d.values() if a and a["q"] and a["q"] not in ent.d]
for b in batches(dict.fromkeys(more), 50):
    for q, x in api(WD, action="wbgetentities", ids="|".join(b), props="claims|descriptions", languages="en")["entities"].items():
        c = x.get("claims", {}); val = lambda p: next((s["mainsnak"]["datavalue"]["value"] for s in c.get(p, []) if s["mainsnak"].get("datavalue")), None)
        ent.d[q] = dict(t=None, img=val("P18"), y=(val("P571") or {}).get("time"), prec=(val("P571") or {}).get("precision"), d=x.get("descriptions", {}).get("en", {}).get("value"))
    ent.save()

# ---- attach articles to places, or add the article as a place of its own
def art_cat(a):
    s = fold(f"{a['d'] or ''} | {a['t']}"); first = fold(a["x"][:260])
    if re.search(r"constituency|\(film|company|list of|district|taluk|incident|disaster|festival|football club|cricketer|politician|species|dynasty|album|language|election|gauge|line\b|railway zone|battle|siege|conquest|massacre|treaty|crash|murder|kingdom|newspaper|channel|tehsil|subdistrict", s): return None
    if re.search(r"\b(region|peninsula) (in|of|along)|\bplay\b|theatre|folk", fold(a["d"] or "")) or re.search(r"karnataka|maharashtra|belgaum|belagavi", s + fold(a["x"][:300])) and "goa" not in s: return None
    if re.search(r"naval|air station|\bins hansa", s): return "other"
    if re.search(r"\bschool\b", fold(a["t"])): return "school"
    for pat, c in ((r"resort|hotel", "hotel"), (r"creek|estuary", "nature"), (r"airport", "airport"), (r"railway station", "station"), (r"waterfall|\bfalls\b", "waterfall"), (r"\bfort\b|fortress", "fort"), (r"\bbeach\b", "beach"), (r"church|cathedral|basilica|chapel|convent|seminary", "church"),
                   (r"temple|mandir", "temple"), (r"mosque|masjid", "mosque"), (r"museum|gallery", "museum"), (r"bridge|setu", "bridge"), (r"lighthouse|monument|ruins|palace|mansion|archaeolog|heritage|memorial|caves?\b", "heritage"),
                   (r"wildlife|sanctuary|national park|\bdam\b|\blake\b|\briver\b|\bhill|peak|\bbay\b|spring|garden", "nature"), (r"island", "island"), (r"stadium|sports", "sport"), (r"school|college|university|institute", "school"), (r"hospital", "hospital"), (r"\bmarket\b", "market"),
                   (r"\bport\b", "transport")):
        if re.search(pat, s): return c
    d = fold(a["d"] or "")
    if re.match(r"(a |an )?((census|small|coastal|historic) )*(town|village|settlement|human settlement|city|municipality)", d): return "village"
    if re.match(r"(a |an )?(neighbou?rhood|suburb|locality|ward|residential)", d): return "locality"
    if re.search(r"\bis an? [\w ,-]*(village|census town|town)\b", first): return "village"
    return None
for r in rows:
    for t in (r["wp"], ent.d.get(r["q"] or "", {}).get("t")):
        a = art.d.get(t) if t else None
        # OSM links are sometimes put on a namesake elsewhere: the article's own position has to agree
        if a and not a["dis"] and a["x"] and t not in ("Shanta Durga Temple", "Vagator Beach") and (a["lon"] is None or metres((a["lon"], a["lat"]), (r["lon"], r["lat"])) < (9000 if r["c"] in ("city", "town", "village", "nature", "island", "locality") else 3000)): r["a"] = a["t"]; break
        if a and a["lon"]: r["q"] = None
for r in rows:
    if r["c"] == "locality" and r.get("a") and art_cat(art.d[r["a"]]) == "village": r["c"] = "village"
used = {r["a"] for r in rows if r.get("a")}
# A district or language article must not hang on a shop: only let one place carry an article
best = {}
for r in rows:
    if r.get("a"):
        k = r["a"]; s = difflib.SequenceMatcher(None, norm(r["n"]), norm(k)).ratio() + BASE[r["c"]] / 400
        if k not in best or s > best[k][0]: best[k] = (s, r)
for r in rows:
    if r.get("a") and best[r["a"]][1] is not r: del r["a"]
SETTLE = {"city", "town", "village", "locality", "island"}
added = matched = 0; dropped = []
for t in sorted(titles, key=lambda t: -((art.d.get(t) or {}).get("pv") or 0)):
    a = art.d.get(t)
    if not a or a["dis"] or not a["x"] or a["t"] in used: continue
    c = art_cat(a)
    if not c: dropped.append(a["t"]); continue
    used.add(a["t"]); ll = titles[t]; na = norm(re.sub(r",.*|\(.*?\)", "", a["t"])); hit = None; hs = 0
    for r in rows:
        same = r["c"] == c or (r["c"] in SETTLE and c in SETTLE) or (r["c"] in ("heritage", "other", "nature", "fort", "museum", "viewpoint") and c not in SETTLE)
        if not same or r.get("a") or abs(r["lon"] - ll[0]) > .05 or abs(r["lat"] - ll[1]) > .05: continue
        d = metres((r["lon"], r["lat"]), ll); nr = norm(r["n"]); lim = 4500 if c in SETTLE else 2500
        q = 1 if nr == na else difflib.SequenceMatcher(None, nr, na).ratio()
        if q < (.86 if d < lim else 2) and not (d < 160 and q > .55): continue
        sc = q - d / 20000 + BASE[r["c"]] / 1000
        if sc > hs: hit, hs = r, sc
    if hit: hit["a"] = a["t"]; matched += 1
    else: rows.append(dict(n=re.sub(r",\s*(North |South )?Goa.*|\s*\(.*?\)$", "", a["t"]), c=c, lon=ll[0], lat=ll[1], d={}, q=a["q"], wp=None, pop=0, hot=True, area=False, a=a["t"])); added += 1
print("articles matched by name", matched, "added as places", added, "| not places:", dropped[:40], len(dropped))

# ---- photographs: free licences only
def freeimg(f): return f and not re.search(r"\.(svg|webm|ogv|ogg|pdf)$|locator|location_map|_map\b|logo|flag_of|seal_of|emblem", f, re.I)
for r in rows:
    a = art.d.get(r["a"]) if r.get("a") else None; w = ent.d.get((a or {}).get("q") or r["q"] or "", {})
    r["img"] = next((f.replace(" ", "_") for f in (w.get("img"), (a or {}).get("img")) if freeimg(f)), None); r["w"] = w
im = Cache("images")
for b in batches([f for f in dict.fromkeys(r["img"] for r in rows if r["img"]) if f not in im.d], 40):
    q = api(CM, action="query", titles="|".join("File:" + f for f in b), prop="imageinfo", iiprop="url|size|extmetadata|mime", iiurlwidth=640, iiextmetadatafilter="Artist|LicenseShortName|LicenseUrl|Credit|NonFree|License")["query"]
    for p in q["pages"]:
        i = (p.get("imageinfo") or [None])[0]; v = None
        if i and i["mime"].startswith("image/") and "thumburl" in i:
            m = {k: x["value"] for k, x in i["extmetadata"].items()}; txt = lambda s: clean(html.unescape(re.sub(r"<style.*?</style>|<[^>]+>", " ", s or "", flags=re.S)))
            lic = txt(m.get("LicenseShortName")); by = txt(m.get("Artist")) or txt(m.get("Credit"))
            if re.match(r"CC|Public domain|PD|No restrictions|GFDL|FAL|Attribution|GODL|Copyrighted free", lic, re.I) and not re.search("NC|ND", lic) and not m.get("NonFree"):
                by = re.sub(r"\s*\(?\s*(talk|contribs|contributions)\b.*", "", by).strip(" .,|(") or None
                pd = re.match("Public|PD|No r|CC0", lic, re.I)
                if by or pd: v = dict(src=i["thumburl"].split("?")[0], w=i["thumbwidth"], h=i["thumbheight"], by=(by or "Unknown author")[:90], lic=lic, licu=(m.get("LicenseUrl") or "").replace("http://creative", "https://creative"), page=i["descriptionurl"])
                if v and not v["licu"]: del v["licu"]
        im.d[p["title"][5:].replace(" ", "_")] = v
    for f in b: im.d.setdefault(f, None)
    im.save()

def trim(x, n=600):
    x = clean(re.sub(r"\((?:[^()]*(?:listen|IPA|pronounced|ISO|ɡ|ˈ|Konkani|pronunciation|Devanagari|Romi)[^()]*)\)", "", re.sub(r"\([^()]*\bⓘ[^()]*\)", "", x))).replace(" ,", ",").replace(" .", ".").replace("( ", "(").replace("()", "")
    x = re.sub(r"\s+", " ", x)
    if len(x) <= n: return x
    cut = [m.end() for m in re.finditer(r"(?<![A-Z]\.)(?<!\bSt)(?<!\bDr)(?<!\bFr)(?<!\bc)[.!?](?=\s+[A-Z0-9])", x) if m.end() <= n + 60]
    return x[:cut[-1]] if cut and cut[-1] > 120 else x[:n].rsplit(" ", 1)[0] + "…"
wiki = {}; keys = {}
for r in rows:
    a = art.d.get(r["a"]) if r.get("a") else None; img = im.d.get(r["img"]) if r["img"] else None; w = r["w"]
    if not a and not (r["q"] and w.get("d") and img): continue
    if not a and img: k, v = r["q"], dict(t=r["n"], x=w["d"][:1].upper() + w["d"][1:] + ".", u="https://www.wikidata.org/wiki/" + r["q"])
    else: k, v = a["q"] or a["t"], dict(t=a["t"], x=trim(a["x"]), u=a["u"])
    y = re.match(r"\+(\d{4})-", w.get("y") or "")
    if y and (w.get("prec") or 0) >= 9: v["y"] = int(y[1])
    if img: v["img"] = img
    if a or k not in wiki: wiki[k] = v
    r["d"]["w"] = k

# Editorial choice, ranks only: sights every visitor looks for
FAMOUS = {("beach", b): 80 - i // 4 for i, b in enumerate("baga calangute palolem anjuna vagator candolim colva arambol morjim agonda miramar benaulim ashwem mandrem sinquerim majorda varca cavelossim patnem butterfly querim bogmalo".split())}
SIGHTS = [("church", r"^basilica of bom jesus", 86), ("church", r"^se cathedral", 83), ("church", r"^our lady of the immaculate conception$", 82), ("church", r"cajetan", 70), ("temple", r"mang[ue]+sh", 82), ("temple", r"shanta ?durga temple, kavlem", 80), ("temple", r"mahalsa", 72), ("temple", r"tambdi surla", 76), ("bridge", r"^atal setu|^new zuari", 78), ("fort", r"^fort aguada|^chapora", 86), ("waterfall", r"^dudhsagar", 90)]
TOWNS = sorted(n for n, _ in tal)
BIG = {"panaji": 100, "margao": 98, "vasco da gama": 97, "vasco gama": 97, "mapusa": 96, "ponda": 95}
for r in rows:
    a = art.d.get(r["a"]) if r.get("a") else None; v = BASE[r["c"]]; nn = norm(r["n"])
    if a: v += 6 + 6.5 * max(0, math.log10(max(1, a["pv"])) - 1.3)
    elif "w" in r["d"]: v += 6
    v += min(6, 1.2 * len(r["d"])) + (7 if r["hot"] else 0) + (min(6, math.log10(r["pop"])) if r["pop"] > 10 else 0)
    if r["c"] in ("church", "heritage") and re.search(r"cross|grotto|chapel", fold(r["n"])) and not a: v -= 8
    if r["c"] == "nature" and not a: v -= 12
    if r["c"] == "beach" and not a: v -= 4
    v = min(v, 40) if r["c"] == "other" else v
    cap = 94 if r["c"] in ("town", "airport") else 74 if r["c"] in ("village", "locality") else 91 if a or r["c"] in ("beach", "temple", "waterfall") else 60
    if r["c"] == "heritage" and not a and r["n"].lower().endswith("logo"): v -= 25
    v = max(v, FAMOUS.get((r["c"], key(r)), 0) if r["c"] == "beach" else max([k for c, p, k in SIGHTS if c == r["c"] and re.search(p, fold(r["n"])) and (a or c in ("temple", "waterfall"))] or [0]) if a or r["hot"] else 0)
    r["rank"] = BIG[nn] if nn in BIG and r["c"] in ("city", "town") else int(max(1, min(cap, round(v))))
    t = taluka(r["lon"], r["lat"])
    if t: r["d"]["town"] = TOWNS.index(t)
# The middle of a crescent-shaped beach lies in the sea: put the pin on the sand
sand = []
for e in osm("osm_beach"):
    try:
        g = shapely.Polygon([(p["lon"], p["lat"]) for p in e["geometry"]]) if e["type"] == "way" else poly(e)
        if not g.is_empty: sand.append(shapely.make_valid(g))
    except (KeyError, ValueError, shapely.errors.GEOSException): pass
stree = shapely.STRtree(sand); onto = 0
for r in rows:
    if r["c"] != "beach": continue
    pt = Point(r["lon"], r["lat"]); i = stree.query_nearest(pt, max_distance=.006)
    if not len(i) or sand[i[0]].contains(pt): continue
    g = sand[i[0]]; core = next((q for q in (g.buffer(-b) for b in (1.5e-4, 8e-5, 3e-5)) if not q.is_empty), g)
    q = shapely.ops.nearest_points(core, pt)[0]; r["lon"], r["lat"] = q.x, q.y; onto += 1
print("beach pins moved onto the sand", onto)
rows.sort(key=lambda r: (-r["rank"], r["n"], r["lon"]))
ORDER = "w web tel hours addr desc ele cuisine stars town".split()
data = {"cats": CATS, "towns": TOWNS, "places": [[r["n"], CATS.index(r["c"]), round(r["lon"], 5), round(r["lat"], 5), r["rank"], {k: r["d"][k] for k in ORDER if k in r["d"]} or 0] for r in rows]}
os.makedirs(OUT, exist_ok=True)
for f, o in (("places", data), ("wiki", wiki)):
    p = os.path.join(OUT, f + ".json"); open(p, "w", encoding="utf-8", newline="\n").write(json.dumps(o, ensure_ascii=False, separators=(",", ":"))); print(p, os.path.getsize(p) // 1000, "kB")
print("no text for:", [r["n"] for r in rows[:120] if "w" not in r["d"]])
print(len(rows), "places;", len(wiki), "wiki;", sum("img" in v for v in wiki.values()), "photos;", sum("y" in v for v in wiki.values()), "years"); print(collections.Counter(r["c"] for r in rows).most_common())
