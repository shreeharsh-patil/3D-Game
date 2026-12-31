# Trees: sources and licences

All third-party material here is CC0 (public domain dedication); credit is given anyway.

| Used for | Asset | Source |
|---|---|---|
| Mango-like dense crown | island_tree_01 | https://polyhaven.com/a/island_tree_01 |
| Rain tree, forest canopy | jacaranda_tree | https://polyhaven.com/a/jacaranda_tree |
| Tall forest tree | tree_small_02 | https://polyhaven.com/a/tree_small_02 |
| Bush | searsia_lucida | https://polyhaven.com/a/searsia_lucida |
| Small open tree | island_tree_02 | https://polyhaven.com/a/island_tree_02 |
| Broadleaf bark, close up | bark_brown_02 | https://polyhaven.com/a/bark_brown_02 |
| Palm bark | palm_tree_bark | https://polyhaven.com/a/palm_tree_bark |

Poly Haven licence: https://polyhaven.com/license (CC0).

The coconut palms are modelled by `scripts/earth/04_palm.js`, because no CC0 scan was found. Only their bark is scanned.

## What is real and what is not

- Tree positions and heights come from the canopy height model (see `../SOURCES.md`).
- Species are generated from height and local density. The scans are stand-ins with a similar habit, not scans of the
  Goan species they represent; several crowns are the same scan overlaid at different angles to make it denser.
- Leaf colour is set in the shader and drawn towards the satellite photo's tone with distance.

## Files

- `trees.webp`: 14 looks (8 species) x 8 viewing heights, colour and coverage
- `light.webp`: how much light reaches each spot of those pictures, and from which side
- `near.webp`: foliage clumps, palm fronds and bark for trees near the camera
- `flora.json`: geometry of the near trees, alpha cut-offs per mip level

Rebuild (dev server running, its URL as the third argument): `node scripts/earth/04_flora.mjs <models> <work> <url>`, then `python scripts/earth/04_flora.py <work> <models> public/earth/flora`.
