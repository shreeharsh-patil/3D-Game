# Goa 3D — Real Satellite & Terrain Driving Explorer

Drive and fly across **exact, real-world Goa** from Tiracol to Palolem and Dudhsagar using real sub-meter satellite imagery, real 3D elevation terrain, real extruded OpenStreetMap buildings, and all **25,223 mapped Goa roads**.

## What Makes It Real (Zero Synthetic Terrain Blobs)

- **Real Sub-Meter Satellite Imagery (`Satellite` mode):** Streams live **Esri World Imagery** draped onto real 3D elevation terrain — real Panaji terracotta roofs, real Atal Setu & Zuari bridges, real Baga/Calangute/Palolem beaches, and real Western Ghats forests.
- **Real 3D Extruded Buildings & Road Labels:** Streams **OpenFreeMap** vector tiles (`building-3d`, `transportation_name`, `place`) with real building footprints, heights, road names, and highway shields.
- **Real 3D Elevation Terrain:** Live **AWS Open Data Terrarium DEM** (`exaggeration: 1.45`) with topographic contour/hillshade relief in `Terrain` mode and clean vector architecture in `Map 3D` mode.
- **Sculpted Real 3D Vehicles Embedded Directly in the Map:** Three.js `CustomLayerInterface` with `RGBELoader` + `PMREMGenerator` **1K coastal Goa sky HDRIs** (instant `RoomEnvironment` fallback) renders a real Draco-compressed **Ferrari 458 Italia** `.glb` model (with spinning & steering wheels, procedural metallic micro-flake clearcoat paint, 2×2 twill carbon weave, chrome rims, volumetric headlight beams & dynamic brake halos) plus refined **Goan Vespa Scooter** and **Beach 4×4 SUV** models with road-slope pitch, suspension squat/dive, and cornering roll.
- **CC0 PBR Materials (`public/textures/`):** Real tiled `asphalt`, `concrete`, `laterite`, `terracotta` (Mangalore clay roof tiles), and sunlit Goan limewash `plaster` maps (diffuse + OpenGL normal + roughness) sourced from [Poly Haven](https://polyhaven.com/) (see [public/textures/SOURCES.md](public/textures/SOURCES.md)), plus 27 verified heritage anchor coordinates (`public/data/goa-heritage.json`).
- **Real-Life Architectural 3D Goa Bridges & Monuments:** Exact OpenStreetMap GPS polylines (`public/data/goa-bridges.json`, 30 spans) drive full 3D architectural models for:
  - **Atal Setu** (twin cable-stayed carriageways on a continuous ~29.5 m corridor, Jersey median barrier, 4 lofted chamfered central pylons w/ boat-nose cutwaters, 88 central-plane harp stay cables w/ festival shimmer collars, cobra-arm streetlamps, aviation beacons & NH-66 gantries)
  - **New Zuari Bridge** (continuous twin decks, 3-rail wind-tunnel crash barriers, twin curved 125 m Eiffel-inspired A-frame Observatory Towers w/ 2-tier elliptical glass sky-deck, capsule lift shaft & outer twin-plane stay cables)
  - **Old/New Mandovi Bridges, Old Zuari Bridge, Siolim Bridge, Colvale Bridge, Canacona Bypass & Old Patto Bridge** (PBR NH-66 asphalt decks with solid end-caps, length-scaled arches, exact 3D deck driving physics, hammerhead piers, guardrails & glowing streetlights)
  - **Mandovi River Casino & Cruise Vessels** (**Big Daddy** & **Deltin Royale** multi-deck illuminated casino ships + 2 cruising sunset vessels with festoon lights & animated trailing V-wake foam ribbons)
  - **Goa Heritage Monuments & Waterfront Life** at exact GPS coordinates: **Our Lady of the Immaculate Conception Church** (Panaji zigzag baroque stairway & twin belfries), **Fort Aguada** (plain white 1864 Old Lighthouse + adjacent 1976 red-banded tower w/ rotating beams), **Basilica of Bom Jesus** (3-tier red laterite & basalt facade), **Se Cathedral** (single surviving Golden Bell tower), **Reis Magos / Cabo de Rama / Terekhol Forts**, **Dona Paula Jetty & Pavilion**, animated **Dudhsagar Falls** (4-tier crescent cliff + 7-arch railway viaduct + scrolling mist), and instanced coastal coconut palms!
- **Complete Goa A* GPS Routing & Challenges:** Local bundled graph built from **3,718** major/bridge road ways, **21,505** minor/village streets, **225** rivers, and **85** verified OpenStreetMap Goa places powers instant real-road routing, Auto-Cruise, and 5 checkpoint time trials.
- **Google Maps Terrain Tab:** Dedicated standalone view using `@vis.gl/react-google-maps` (`mapTypeId="terrain"`).

## Controls

| Key | Action |
|---|---|
| `W / A / S / D` or Arrow Keys | Drive / Steer |
| `Shift` | Turbo Boost |
| `Space` | Handbrake / Drift |
| `V` | Cycle **360° Showcase Orbit** (`Vehicle` → `Atal Setu` → `New Zuari Bridge` → Drive; drag/scroll to inspect) |
| `F` | Toggle Free-Explore (drag, zoom & tilt anywhere in Goa) |
| `P` | Toggle Auto-Cruise along active GPS route |
| `C` | Cycle Chase / Hood / Aerial camera |
| `R` | Reset to nearest Goa road |

## Local Development & Vercel Deployment

```bash
bun install
cp .env.example .env   # optional: add VITE_GOOGLE_MAPS_API_KEY for the Terrain Map tab
npm run build
npm start              # serves dist/ + /api/* on http://localhost:8080
```

Push to GitHub and import into **Vercel** — `vercel.json` is preconfigured to build `dist/` and cache `/data/*`, `/models/*`, `/draco/*`, `/workers/*`, and `/textures/*` assets automatically. (For the optional Google Maps Terrain tab on Vercel, set `VITE_GOOGLE_MAPS_API_KEY` in Vercel Environment Variables and add your Vercel domain to the key's HTTP referrer restrictions.)

## Data Sources & Attribution

- Satellite imagery & topographic terrain: Esri World Imagery / Esri World Topo (`Esri, Maxar, Earthstar Geographics, USGS`).
- Vector roads, bridge geometries, heritage nodes, labels & 3D building footprints: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [OpenFreeMap](https://openfreemap.org/).
- 3D elevation DEM tiles: [AWS Open Data Terrain Tiles](https://registry.opendata.aws/terrain-tiles/).
- CC0 PBR textures & 1K sky HDRIs: [Poly Haven](https://polyhaven.com/) (see [public/textures/SOURCES.md](public/textures/SOURCES.md)).
- 3D vehicle model (`public/models/ferrari.glb` + local Draco decoder): [Three.js examples](https://github.com/mrdoob/three.js) (MIT License).
- Optional Terrain Map tab: Google Maps JavaScript API (`@vis.gl/react-google-maps`), subject to Google Maps Platform Terms of Service.
