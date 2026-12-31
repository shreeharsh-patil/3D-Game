# Data sources

The files in this folder are derived from the open datasets below by `scripts/earth/01_download.py`, `02_bake.py` and `03_places.py`.

Attribution line to show on the map:

> © OpenStreetMap contributors · Overture Maps Foundation · Google Open Buildings · Microsoft · Meta/WRI canopy height · Copernicus DEM © DLR/Airbus, provided by ESA · Imagery © Esri, Maxar, Earthstar Geographics · Text from Wikipedia (CC BY-SA 4.0)

## Baked into these files

| File(s) | Dataset | Licence | Attribution |
|---|---|---|---|
| `tiles/` (buildings) | [Overture Maps](https://docs.overturemaps.org/attribution/) buildings, release 2026-12-16.0. Combines OpenStreetMap, Google Open Buildings and Microsoft ML Buildings | ODbL 1.0 (Google part also CC BY 4.0) | © OpenStreetMap contributors, Overture Maps Foundation, Google, Microsoft |
| `tiles/` (building heights) | [Google Open Buildings 2.5D Temporal v1](https://sites.research.google/gr/open-buildings/temporal/), 2023 epoch | CC BY 4.0 | Google Research, Open Buildings 2.5D Temporal Dataset |
| `tiles/` (trees) | [Global canopy height maps v2](https://registry.opendata.aws/dataforgood-fb-forests/), Meta and World Resources Institute, about 1 m | CC BY 4.0 | Meta and World Resources Institute, Global Canopy Height Maps |
| `tiles/` (roads), `structures.json`, `water/` | [OpenStreetMap](https://www.openstreetmap.org/copyright) via Overpass API | ODbL 1.0 | © OpenStreetMap contributors |
| `height/` | [Copernicus GLO-30 DEM](https://registry.opendata.aws/copernicus-dem/), lowered under tree cover with the canopy heights above and flattened on water | Copernicus DEM licence (free use with notice) | © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved |
| `places.json` | OpenStreetMap; extra places and notability from Wikipedia and Wikidata | ODbL 1.0; Wikidata CC0 | © OpenStreetMap contributors |
| `wiki.json` (text) | [English Wikipedia](https://en.wikipedia.org/), shortened introductions | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Link to the article (`u`) next to the text, and state that it is shortened |
| `wiki.json` (years, some descriptions) | [Wikidata](https://www.wikidata.org/) | CC0 1.0 | none required |
| `wiki.json` (photos) | [Wikimedia Commons](https://commons.wikimedia.org/), linked thumbnails | per photo | Show author (`by`) and licence (`lic`, `licu`) with each photo, linked to its page (`page`) |
| `ground.webp` (close-up ground) | [Poly Haven](https://polyhaven.com/license) scans: leafy_grass, withered_grass, red_laterite_soil_stones, sand_03, forest_leaves_02, dirty_concrete, asphalt_02 | CC0 1.0 | none required |
| `flora/`, `facade/` (trees, walls, roofs) | Poly Haven scans, listed in [flora/SOURCES.md](flora/SOURCES.md) and [facade/SOURCES.md](facade/SOURCES.md) | CC0 1.0 | none required |

OSM-derived files stay under the ODbL: anyone who publishes a changed version of them must offer it under the same licence.

## Streamed while the map is open

| Service | Use | Terms | Attribution |
|---|---|---|---|
| [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) | aerial and satellite photo | Esri terms of use; not open data and not redistributed here. Check the terms before commercial use | Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community |
| [Open-Meteo](https://open-meteo.com/) | current weather | CC BY 4.0, free tier is for non-commercial use | Weather data by Open-Meteo.com |
| [adsb.lol](https://adsb.lol/) | live aircraft positions | ODbL 1.0 | Aircraft data © adsb.lol contributors |

## Known limits

- Building heights are measured from satellite images with an average error of several metres on multi-storey buildings; facades, colours and roof shapes are generated.
- Seen from close up, the ground texture is a scan of a similar surface (grass, laterite, sand, asphalt) chosen from the colour of the satellite photo. It is not a picture of that spot.
- Floodlights on bridges and monuments at night, and lit windows, are generated.
- Tree positions and heights come from a canopy model. Species are not in any of these datasets, so which trees appear as coconut palms is an estimate.
- Place details are only as complete as OpenStreetMap. Missing phone numbers, hours or websites are left blank.
