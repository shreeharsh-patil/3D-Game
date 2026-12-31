# Facade scans

`facade.jpg` (colour) and `facade_h.jpg` (height) are vertical strips of seven 512 x 512 tiles, read into one texture array by `src/earth/cityMaterial.ts`.

All scans are CC0 1.0 from Poly Haven (https://polyhaven.com). Changes made: resized to 512, broad brightness differences flattened, divided by their own mean and stored as a square root, saturation reduced.

| Tile | Content | Source |
|---|---|---|
| 0 | plaster | white_plaster_02 (height derived from brightness) |
| 1 | mouldy concrete | worn_mossy_plasterwall |
| 2 | newer clay tile | clay_roof_tiles_03 |
| 3 | old clay tile | roof_09 |
| 4 | corrugated sheet | worn_corrugated_iron |
| 5 | masonry plinth, standing in for laterite | medieval_red_brick (height derived from brightness) |
| 6 | grime: R rain streaks, G broad patches, B mould, height file = blotches | generated noise; mould mask from worn_mossy_plasterwall |
