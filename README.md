# Goa 3D — Open-World Coastal Driving & Route Explorer

An interactive 3D driving and route exploration game covering **all of Goa**, built on real-world elevation data and OpenStreetMap routes spanning from Tiracol to Palolem and the Western Ghats.

## Features

- **Real Goa Elevation Terrain:** Baked from 42 **AWS Open Data Terrarium DEM tiles** (`-222 m` Arabian Sea bed to `1,014.6 m` Western Ghats peaks) with a streaming high-detail local terrain patch around the player.
- **25,223 Mapped Goa Roads:**
  - **3,718** major road ways (NH66, NH566, NH748, primary, secondary, tertiary, link roads, and bridge decks with piers).
  - **21,505** minor/unclassified/residential village lanes packed in compact binary format (`goa-roads-minor.bin`) with dynamic local 3D ribbon streaming.
  - **225** rivers and estuaries plus **85** verified OpenStreetMap Goa towns, beaches, forts, heritage sites, and waterfalls.
- **3D Goa Vehicles & Modes:**
  - **Coastal Roadster**, **Goan Scooter**, and **Beach 4×4 SUV** with slope alignment, wheel rotation, dynamic lighting, and Web Audio engine synth.
  - **Drone Flight Mode (`F`)** to soar above the entire state.
  - **A* Real-Road GPS Navigation & Auto-Cruise (`P`)** plotting glowing routes directly along Goa's real OSM road graph.
  - **Time-of-Day Presets:** Dawn, Noon, Golden Sunset, and Coastal Night with working headlights.
- **Iconic 3D Goa Landmarks:** Atal Setu cable-stayed pylons, Fort Aguada lighthouse with rotating beam, Basilica of Bom Jesus silhouette, coastal forts, and Dudhsagar Falls.
- **Curated Goa Challenges & Cloud Sync:** 5 checkpoint time trials with Google Sign-In, saved custom routes, landmark discovery progress, and a leaderboard.
- **Google Maps Terrain Mode Tab:** Dedicated standalone view rendering Goa in official Google Maps Terrain mode (plus Satellite and Roads switches) via `@vis.gl/react-google-maps`.

## Controls

| Key | Action |
|---|---|
| `W / A / S / D` or Arrow Keys | Drive / Steer |
| `Shift` | Turbo Boost |
| `Space` | Handbrake / Drift (Climb in Flight Mode) |
| `Q / E` | Descend / Ascend in Flight Mode |
| `F` | Toggle Drone Flight Mode |
| `P` | Toggle Auto-Cruise along active GPS route |
| `C` | Cycle Chase / Hood / Aerial camera |
| `R` | Reset to nearest Goa road |

## Local Development

```bash
bun install
cp .env.example .env   # add VITE_GOOGLE_MAPS_API_KEY
npm run dev
```

To rebuild Goa geospatial data from open sources:

```bash
python3 scripts/fetch-goa-dem.py
python3 scripts/fetch-goa-osm.py
```

To build and run the production server:

```bash
npm run build
npm start
```

## Environment Variables

- `VITE_GOOGLE_MAPS_API_KEY` — Restricted Maps JavaScript API browser key (used for the standalone Terrain Map tab).
- `VITE_GOOGLE_MAPS_MAP_ID` — Optional Maps Cloud Map ID (defaults to `DEMO_MAP_ID`).

## Data Sources & Attribution

- Elevation terrain: [AWS Open Data Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Terrarium DEM format).
- Roads, rivers, and places: [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via Overpass API.
- Terrain Map tab: Google Maps JavaScript API (`@vis.gl/react-google-maps`), subject to Google Maps Platform Terms of Service.
