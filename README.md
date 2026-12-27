# Goa 3D — Real Satellite & Terrain Driving Explorer

Drive and fly across **exact, real-world Goa** from Tiracol to Palolem and Dudhsagar using real sub-meter satellite imagery, real 3D elevation terrain, real extruded OpenStreetMap buildings, and all **25,223 mapped Goa roads**.

## What Makes It Real (Zero Synthetic Terrain Blobs)

- **Real Sub-Meter Satellite Imagery (`Satellite` mode):** Streams live **Esri World Imagery** draped onto real 3D elevation terrain — real Panaji terracotta roofs, real Atal Setu & Zuari bridges, real Baga/Calangute/Palolem beaches, and real Western Ghats forests.
- **Real 3D Extruded Buildings & Road Labels:** Streams **OpenFreeMap** vector tiles (`building-3d`, `transportation_name`, `place`) with real building footprints, heights, road names, and highway shields.
- **Real 3D Elevation Terrain:** Live **AWS Open Data Terrarium DEM** (`exaggeration: 1.45`) with topographic contour/hillshade relief in `Terrain` mode and clean vector architecture in `Map 3D` mode.
- **Sculpted Real 3D Vehicles Embedded Directly in the Map:** Three.js `CustomLayerInterface` with `PMREMGenerator` / `RoomEnvironment` PBR reflections renders a real Draco-compressed **Ferrari 458 Italia** `.glb` model (with spinning & steering wheels, Rosso Corsa clearcoat paint, chrome rims, and dynamic LED headlights/brake lights) plus refined **Goan Vespa Scooter** and **Beach 4×4 SUV** models directly on the real roads.
- **Real-Life Architectural 3D Goa Bridges & Monuments:** Exact OpenStreetMap GPS polylines (`public/data/goa-bridges.json`, 30 spans) drive full 3D architectural models for:
  - **Atal Setu** (twin cable-stayed carriageways, 4 central pylons, diagonal fan stay cables, river pile caps, LED accent ribs, aviation beacons & streetlamps)
  - **New Zuari Bridge** (twin 120m A-frame observatory towers with elliptical glass sky-deck viewing gallery & outer twin-plane stay cables + approach viaducts)
  - **Old/New Mandovi Bridges, Old Zuari Bridge, Siolim Bridge, Colvale Bridge, Canacona Bypass & Old Patto Bridge** (box-girder decks with solid end-caps, length-scaled arches, exact 3D deck driving physics, hammerhead piers, guardrails & glowing streetlights)
  - **Mandovi River Casino & Cruise Vessels** (moored illuminated multi-deck riverboats + animated cruising sunset vessels along the Panaji waterfront)
  - **Goa Heritage Monuments** at exact GPS coordinates: **Fort Aguada & Lighthouse** (rotating volumetric beam), **Basilica of Bom Jesus**, **Se Cathedral** (Golden Bell tower), **Reis Magos / Cabo de Rama / Terekhol Forts**, and animated **Dudhsagar Falls** with its arched railway viaduct!
- **Complete Goa A* GPS Routing & Challenges:** Local bundled graph built from **3,718** major/bridge road ways, **21,505** minor/village streets, **225** rivers, and **85** verified OpenStreetMap Goa places powers instant real-road routing, Auto-Cruise, and 5 checkpoint time trials.
- **Google Maps Terrain Tab:** Dedicated standalone view using `@vis.gl/react-google-maps` (`mapTypeId="terrain"`).

## Controls

| Key | Action |
|---|---|
| `W / A / S / D` or Arrow Keys | Drive / Steer |
| `Shift` | Turbo Boost |
| `Space` | Handbrake / Drift |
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

Push to GitHub and import into **Vercel** — `vercel.json` is preconfigured to build `dist/` and cache `/data/*`, `/models/*`, and `/draco/*` assets automatically. (For the optional Google Maps Terrain tab on Vercel, set `VITE_GOOGLE_MAPS_API_KEY` in Vercel Environment Variables and add your Vercel domain to the key's HTTP referrer restrictions.)

## Data Sources & Attribution

- Satellite imagery & topographic terrain: Esri World Imagery / Esri World Topo (`Esri, Maxar, Earthstar Geographics, USGS`).
- Vector roads, bridge geometries, labels & 3D building footprints: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [OpenFreeMap](https://openfreemap.org/).
- 3D elevation DEM tiles: [AWS Open Data Terrain Tiles](https://registry.opendata.aws/terrain-tiles/).
- 3D vehicle model (`public/models/ferrari.glb` + local Draco decoder): [Three.js examples](https://github.com/mrdoob/three.js) (MIT License).
- Optional Terrain Map tab: Google Maps JavaScript API (`@vis.gl/react-google-maps`), subject to Google Maps Platform Terms of Service.
