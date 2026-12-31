# Goem: all of Goa in 3D

A browser map of the whole state of Goa: real terrain, buildings, trees, roads and bridges under satellite imagery, with Google Earth style navigation. The older driving game is still here, behind the **Drive** button (or `/#drive`).

## What is on the map

| Layer | Amount | Where it comes from |
|---|---|---|
| Buildings | 577,064 | Real outlines (OpenStreetMap, Google, Microsoft via Overture) with satellite-measured heights |
| Trees | 33.1 million | One tree per 9 m cell of Meta/WRI's 1 m canopy height map |
| Places | 12,763 | OpenStreetMap, 397 with a Wikipedia article |
| Terrain | 30 m grid | Copernicus GLO-30, corrected under forest |
| Imagery | about 0.6 m per pixel | Esri World Imagery, streamed |

**Generated, not measured:** facades, windows, colours, roof shapes, tree species, close-up ground texture and night lighting. Surfaces use CC0 scans from Poly Haven. Roof colour is read from the satellite photo. Coconut palms are assumed on the coastal lowland, because no dataset records species.

**Live:** aircraft (adsb.lol) and weather (Open-Meteo). **Simulated:** trains, buses, ferries and ships.

Sources, licences and known limits: [public/earth/SOURCES.md](public/earth/SOURCES.md). Esri and Open-Meteo have their own terms; check them before any commercial use.

## Map controls

| Input | Action |
|---|---|
| Drag / one finger | Move |
| Scroll / pinch | Zoom to the pointer |
| Right-drag / two fingers | Turn and tilt |
| `W A S D` or arrows, `Q E`, `R F` | Move, turn, tilt |
| `/` | Search |

## How it works

The code is in `src/earth/`. Terrain is a quadtree of photo tiles; buildings, roads and trees are built per chunk in web workers. Nearby trees are leaf models and distant ones are pictures of the same models, lit by the same sun. Quality adjusts itself to keep the frame rate up.

To rebuild the map data (Python; several GB of downloads):

```bash
python scripts/earth/01_download.py <raw-folder>
python scripts/earth/02_bake.py <raw-folder> public/earth
python scripts/earth/03_places.py <raw-folder> public/earth
```

## Run and deploy

```bash
npm install
npm run dev            # http://localhost:5173
npm run build
npm start              # serves dist/ and /api on http://localhost:8080
```

Push to GitHub and import into **Vercel** — `vercel.json` is preconfigured to build `dist/` and cache `/earth/*`, `/data/*`, `/models/*`, `/draco/*`, `/workers/*`, and `/textures/*` assets automatically. (For the optional Google Maps Terrain tab on Vercel, set `VITE_GOOGLE_MAPS_API_KEY` in Vercel Environment Variables and add your Vercel domain to the key's HTTP referrer restrictions.)

---

## The older driving game

Drive a Ferrari, a scooter or a 4x4 across Goa's mapped roads. Its traffic and transit vehicles are simulated.

### What it contains

- **Real Sub-Meter Satellite Imagery (`Satellite` mode):** Streams live **Esri World Imagery** draped onto real 3D elevation terrain — real Panaji terracotta roofs, real Atal Setu & Zuari bridges, real Baga/Calangute/Palolem beaches, and real Western Ghats forests.
- **Real 3D Extruded Buildings & Road Labels:** Streams **OpenFreeMap** vector tiles (`building-3d`, `transportation_name`, `place`) with real building footprints, heights, road names, and highway shields.
- **Real 3D Elevation Terrain:** Live **AWS Open Data Terrarium DEM** (`exaggeration: 1.45`) with topographic contour/hillshade relief in `Terrain` mode and clean vector architecture in `Map 3D` mode.
- **Sculpted Real 3D Vehicles Embedded Directly in the Map:** Three.js `CustomLayerInterface` with `RGBELoader` + `PMREMGenerator` **1K coastal Goa sky HDRIs** (instant `RoomEnvironment` fallback) renders a real Draco-compressed **Ferrari 458 Italia** `.glb` (`GA-01-G-0458`, deep Rosso Corsa clearcoat, glowing cockpit gauges, twin titanium exhaust tips), **Goan Vespa Scooter** (`GA-07-S-2025` yellow rental plate + seated rider), and **Beach 4×4 SUV** (`GA-03-K-4004`, roof surfboard, snorkel, `GOA 4×4` spare cover) — all with **SDF-grounded contact shadows**, **smooth Gaussian headlight cones & lens flares**, **6-speed automatic gearbox + RPM**, road-slope pitch, suspension squat/dive, cornering roll, **pooled tire smoke / sand plumes**, and **240 fading skid-mark decals**.
- **CC0 PBR Materials (`public/textures/`):** Real tiled `asphalt`, `concrete`, `laterite`, `terracotta` (Mangalore clay roof tiles), limewash `plaster`, golden beach `sand`, stone `paving`, shack `wood`, and coastal `grass` maps (diffuse + OpenGL normal + roughness) sourced from [Poly Haven](https://polyhaven.com/) (see [public/textures/SOURCES.md](public/textures/SOURCES.md)), plus `public/data/goa-heritage.json` (27 heritage anchors), `goa-water-polys.json` (260 real OSM water polygons + 399-point coastline), and `goa-buildings-panaji.json` (558 real Panaji/Fontainhas building footprints).
- **Real Animated Water, Sky & Coastal Life (`goaWaterAtmosphere3D.ts`):** Custom GLSL multi-octave animated **Mandovi / Zuari / Chapora / Arabian Sea** water shader with Schlick Fresnel reflections & shimmering sun glitter, celestial sun/moon/stars, 39 drifting tropical cumulus clouds, and 42 instanced soaring coastal gulls.
- **Live Left-Hand Indian Traffic & Panaji ↔ Betim Ferry (`goaTraffic3D.ts`):** ~100 instanced vehicles across Goa's real OSM roads & bridges (white/blue & black/yellow tourist taxis, metallic hatchbacks/sedans, iconic **KTC red-cream buses**, scooters with riders, cargo trucks) obeying left-hand lanes and exact bridge deck heights (no scooters on Atal Setu!), gentle collision push-back, plus an animated **double-ended Panaji ↔ Betim Ro-Ro ferry shuttle** with lowering steel ramps.
- **Real Goan Houses & Districts Across All 11 Regions (`goaDistricts3D.ts` + `goaTowns3D.ts`):** **2,936 real OpenStreetMap building footprints** (`558` in `goa-buildings-panaji.json` + `2,378` in `goa-buildings-towns.json`) rendered as **8 distinct real-life Goan architectural types** in both `Realistic` and `Vector` 3D modes:
  - **Indo-Portuguese Heritage Villas** (Fontainhas, Assagao, Old Goa, Miramar: ochre/coral/indigo/sage/ivory plaster, overhanging Mangalore clay-tile hip roofs & ridge caps, teak fascia, *balcão* porch columns & *sopó* benches, oyster-shell *kapa* fanlight windows, laterite compound walls & gate piers)
  - **Village Cottages** (compact laterite-plinth houses w/ pitched gable roofs & verandahs)
  - **Coastal G+3–G+7 Apartments** (Porvorim, Margao, Mapusa, Vasco: balcony slabs, concrete parapets, stair bulkheads, **black Sintex water tanks**, **blue solar water heaters**, split-AC condensers)
  - **Bazaar Shophouses** (ground-floor crimson/blue/amber/emerald striped awnings & retail glass bays)
  - **Beach Resorts** (Calangute, Baga, Candolim, Palolem, Colva: rooftop timber pergolas, turquoise plunge pools, beach shacks w/ fairy lights, Drishti lifeguard towers, outrigger canoes)
  - **Port / Industrial Warehouses** (Vasco/Mormugao: corrugated steel sheds & cargo bays), **Village Whitewashed Chapels**, and **Goan Temples** (Ponda/Mangeshi bell-dome *shikhara* + octagonal ***deepstambh*** lamp towers!)
  - Plus **6 distinct `fill-extrusion-pattern` Goan facade variants** across outer OpenFreeMap buildings, bougainvillea & shade rain-trees, Chapora Fort, Mormugao Port cranes, and crisp Panaji waterfront retaining walls & B&W kerbstones!
- **Real-Life Architectural 3D Goa Bridges & Monuments:** Exact OpenStreetMap GPS polylines (`public/data/goa-bridges.json`, 30 spans) drive full 3D architectural models for:
  - **Atal Setu** (continuous ~29.5 m corridor, Jersey median barrier, B&W kerb stripes, steel expansion joints, chevron hazard bollards, 4 lofted central pylons w/ cutwaters, 88 harp stay cables, glowing streetlamp/beacon halos & NH-66 gantries)
  - **New Zuari Bridge** (continuous twin decks, 3-rail wind-tunnel crash barriers, twin curved 125 m Eiffel-inspired A-frame Observatory Towers w/ 2-tier elliptical glass sky-deck, capsule lift shaft, glowing halos & outer twin-plane stay cables)
  - **Old/New Mandovi, Old Zuari, Siolim, Colvale, Canacona Bypass & Old Patto Bridges**
  - **Mandovi River Casino & Cruise Vessels** (**Big Daddy** & **Deltin Royale** + 2 cruising sunset vessels w/ animated V-wake foam ribbons)
  - **Goa Heritage Monuments:** **Our Lady of the Immaculate Conception Church**, **Fort Aguada** (plain white 1864 Old Lighthouse + 1976 red-banded tower), **Basilica of Bom Jesus**, **Se Cathedral**, **Reis Magos / Cabo de Rama / Terekhol Forts**, **Dona Paula Jetty & Pavilion**, **Dudhsagar Falls** (4-tier crescent cliff + 7-arch railway viaduct), and instanced swaying coconut palms!
- **Multi-Layer Procedural Web Audio Goa Soundscape (`audio.ts`):** Per-vehicle Ferrari V8 / turbo-diesel SUV / Vespa synthesis, upshift exhaust pops, tire screech, surface rolling beds, wind rush, Arabian Sea surf wash, dual-axle bridge expansion-joint *ba-dump* thumps, dual-tone horns, and bronze church-bell discovery chimes.
- **Complete Goa A* GPS Routing & Challenges:** Local bundled graph built from **3,718** major/bridge road ways, **21,505** minor/village streets, **225** rivers, and **85** verified OpenStreetMap Goa places powers instant real-road routing, Auto-Cruise, and 5 checkpoint time trials.
- **Google Maps Terrain Tab:** Dedicated standalone view using `@vis.gl/react-google-maps` (`mapTypeId="terrain"`).

### Driving controls

| Key | Action |
|---|---|
| `W / A / S / D` or Arrow Keys | Drive / Steer |
| `Shift` | Turbo Boost |
| `Space` | Handbrake / Drift (with skid marks & smoke) |
| `H` | Honk Horn (dual-tone car horn / scooter beep-beep) |
| `V` | Cycle **360° Showcase Orbit** (`Vehicle` → `Atal Setu` → `New Zuari Bridge` → Drive; drag/scroll to inspect) |
| `F` | Toggle Free-Explore (drag, zoom & tilt anywhere in Goa) |
| `P` | Toggle Auto-Cruise along active GPS route |
| `C` | Cycle Chase / Hood / Aerial camera |
| `R` | Reset to nearest Goa road |

### Driving game data sources

- Satellite imagery & topographic terrain: Esri World Imagery / Esri World Topo (`Esri, Maxar, Earthstar Geographics, USGS`).
- Vector roads, bridge geometries, heritage nodes, labels & 3D building footprints: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [OpenFreeMap](https://openfreemap.org/).
- 3D elevation DEM tiles: [AWS Open Data Terrain Tiles](https://registry.opendata.aws/terrain-tiles/).
- CC0 PBR textures & 1K sky HDRIs: [Poly Haven](https://polyhaven.com/) (see [public/textures/SOURCES.md](public/textures/SOURCES.md)).
- 3D vehicle model (`public/models/ferrari.glb` + local Draco decoder): [Three.js examples](https://github.com/mrdoob/three.js) (MIT License).
- Optional Terrain Map tab: Google Maps JavaScript API (`@vis.gl/react-google-maps`), subject to Google Maps Platform Terms of Service.
