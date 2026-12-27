# CC0 PBR Textures & HDRI Sky Provenance

All assets in this directory are genuine **CC0 1.0 Universal (Public Domain)** materials downloaded from [Poly Haven](https://polyhaven.com/) via `scripts/fetch-pbr-textures.py`.
No attribution is legally required under CC0, though creator credits are recorded here.

**Total asset size:** `2,975,700` bytes (`2.84 MB`)

> **Color-space & usage notes for Three.js:**
> - `*_diff.jpg`: set `tex.colorSpace = THREE.SRGBColorSpace`
> - `*_nor.jpg`: OpenGL tangent-space normal (`nor_gl`), keep linear (`THREE.NoColorSpace`)
> - `*_rough.jpg`: grayscale roughness map, keep linear (`THREE.NoColorSpace`)
> - `*_diff/nor/rough`: tile with `THREE.RepeatWrapping` + anisotropic filtering
> - `plaster_diff.jpg` (`white_plaster_02`): normalized `1.65x` (capped at `252`) to sunlit limewash (`~224` mean luminance) so `#f4f2ec`–`#efeade` church colors stay crisp bright white with micro-grain
> - `concrete_diff.jpg` (`concrete_wall_008`): natural warm-gray architectural concrete (mean RGB `[141, 134, 112]`); pair with neutral/slightly bright material color for sunlit pylons
> - `*.hdr`: 1024x512 linear equirectangular Radiance HDR for `RGBELoader` + `PMREMGenerator`

| Local File | Asset ID | Map Type | Dimensions | Bytes | License | Authors |
| --- | --- | --- | --- | ---: | --- | --- |
| `asphalt_diff.jpg` | [asphalt_02](https://polyhaven.com/a/asphalt_02) | Diffuse | 512x512 | 75,948 | CC0 1.0 | Rob Tuytel (All) |
| `asphalt_nor.jpg` | [asphalt_02](https://polyhaven.com/a/asphalt_02) | nor_gl | 512x512 | 49,083 | CC0 1.0 | Rob Tuytel (All) |
| `asphalt_rough.jpg` | [asphalt_02](https://polyhaven.com/a/asphalt_02) | Rough | 512x512 | 66,254 | CC0 1.0 | Rob Tuytel (All) |
| `concrete_diff.jpg` | [concrete_wall_008](https://polyhaven.com/a/concrete_wall_008) | Diffuse | 512x512 | 25,464 | CC0 1.0 | Dario Barresi (Processing), Charlotte Baglioni (Photography) |
| `concrete_nor.jpg` | [concrete_wall_008](https://polyhaven.com/a/concrete_wall_008) | nor_gl | 512x512 | 5,962 | CC0 1.0 | Dario Barresi (Processing), Charlotte Baglioni (Photography) |
| `concrete_rough.jpg` | [concrete_wall_008](https://polyhaven.com/a/concrete_wall_008) | Rough | 512x512 | 4,643 | CC0 1.0 | Dario Barresi (Processing), Charlotte Baglioni (Photography) |
| `laterite_diff.jpg` | [medieval_red_brick](https://polyhaven.com/a/medieval_red_brick) | Diffuse | 512x512 | 57,768 | CC0 1.0 | Rob Tuytel (All) |
| `laterite_nor.jpg` | [medieval_red_brick](https://polyhaven.com/a/medieval_red_brick) | nor_gl | 512x512 | 72,708 | CC0 1.0 | Rob Tuytel (All) |
| `laterite_rough.jpg` | [medieval_red_brick](https://polyhaven.com/a/medieval_red_brick) | Rough | 512x512 | 25,510 | CC0 1.0 | Rob Tuytel (All) |
| `terracotta_diff.jpg` | [clay_roof_tiles_03](https://polyhaven.com/a/clay_roof_tiles_03) | Diffuse | 512x512 | 60,138 | CC0 1.0 | Amal Kumar (All) |
| `terracotta_nor.jpg` | [clay_roof_tiles_03](https://polyhaven.com/a/clay_roof_tiles_03) | nor_gl | 512x512 | 57,109 | CC0 1.0 | Amal Kumar (All) |
| `terracotta_rough.jpg` | [clay_roof_tiles_03](https://polyhaven.com/a/clay_roof_tiles_03) | Rough | 512x512 | 21,111 | CC0 1.0 | Amal Kumar (All) |
| `plaster_diff.jpg` | [white_plaster_02](https://polyhaven.com/a/white_plaster_02) | Diffuse | 512x512 | 54,448 | CC0 1.0 | Rob Tuytel (All) |
| `plaster_nor.jpg` | [white_plaster_02](https://polyhaven.com/a/white_plaster_02) | nor_gl | 512x512 | 18,369 | CC0 1.0 | Rob Tuytel (All) |
| `plaster_rough.jpg` | [white_plaster_02](https://polyhaven.com/a/white_plaster_02) | Rough | 512x512 | 17,784 | CC0 1.0 | Rob Tuytel (All) |
| `goa_sky_1k.hdr` | [kloppenheim_06_puresky](https://polyhaven.com/a/kloppenheim_06_puresky) | hdri 1k equirectangular | 1024x512 | 1,173,154 | CC0 1.0 | Greg Zaal (Original), Jarod Guest (Sky edits) |
| `goa_sunset_1k.hdr` | [belfast_sunset_puresky](https://polyhaven.com/a/belfast_sunset_puresky) | hdri 1k equirectangular | 1024x512 | 1,190,247 | CC0 1.0 | Greg Zaal (Processing), Dimitrios Savva (Photography), Jarod Guest (Sky edits) |

## Asset Notes & Direct Source URLs

- **`asphalt`** — Asphalt 02 ([https://polyhaven.com/a/asphalt_02](https://polyhaven.com/a/asphalt_02), CC0 1.0): Weathered asphalt tarmac with subtle aggregate and cracks (bridge decks & roads)
  - Real-world tile coverage: `3000 x 3000 mm`
  - `asphalt_diff.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_diff_1k.jpg
  - `asphalt_nor.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_nor_gl_1k.jpg
  - `asphalt_rough.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_rough_1k.jpg
- **`concrete`** — Concrete Wall 008 ([https://polyhaven.com/a/concrete_wall_008](https://polyhaven.com/a/concrete_wall_008), CC0 1.0): Architectural cast-in-place concrete with panel seams & form-tie holes (pylons, piers, girders)
  - Real-world tile coverage: `2710 x 2710 mm`
  - `concrete_diff.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/concrete_wall_008/concrete_wall_008_diff_1k.jpg
  - `concrete_nor.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/concrete_wall_008/concrete_wall_008_nor_gl_1k.jpg
  - `concrete_rough.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/concrete_wall_008/concrete_wall_008_rough_1k.jpg
- **`laterite`** — Medieval Red Brick ([https://polyhaven.com/a/medieval_red_brick](https://polyhaven.com/a/medieval_red_brick), CC0 1.0): Porous weathered red-brown masonry blocks matching Goan laterite stone (forts, Basilica of Bom Jesus)
  - Real-world tile coverage: `2000 x 2000 mm`
  - `laterite_diff.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/medieval_red_brick/medieval_red_brick_diff_1k.jpg
  - `laterite_nor.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/medieval_red_brick/medieval_red_brick_nor_gl_1k.jpg
  - `laterite_rough.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/medieval_red_brick/medieval_red_brick_rough_1k.jpg
- **`terracotta`** — Clay Roof Tiles 03 ([https://polyhaven.com/a/clay_roof_tiles_03](https://polyhaven.com/a/clay_roof_tiles_03), CC0 1.0): Interlocking ribbed clay roof tiles with diamond boss matching Goan Mangalore tiles (churches & heritage roofs)
  - Real-world tile coverage: `2600 x 2600 mm`
  - `terracotta_diff.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/clay_roof_tiles_03/clay_roof_tiles_03_diff_1k.jpg
  - `terracotta_nor.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/clay_roof_tiles_03/clay_roof_tiles_03_nor_gl_1k.jpg
  - `terracotta_rough.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/clay_roof_tiles_03/clay_roof_tiles_03_rough_1k.jpg
- **`plaster`** — White Plaster 02 ([https://polyhaven.com/a/white_plaster_02](https://polyhaven.com/a/white_plaster_02), CC0 1.0): Subtle limewashed wall plaster surface grain for Goan Baroque churches (normalized to sunlit whitewash mean ~224)
  - Real-world tile coverage: `1000 x 1000 mm`
  - `plaster_diff.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/white_plaster_02/white_plaster_02_diff_1k.jpg
  - `plaster_nor.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/white_plaster_02/white_plaster_02_nor_gl_1k.jpg
  - `plaster_rough.jpg` ← https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/white_plaster_02/white_plaster_02_rough_1k.jpg
- **`goa_sky_1k.hdr`** — Kloppenheim 06 (Pure Sky) ([https://polyhaven.com/a/kloppenheim_06_puresky](https://polyhaven.com/a/kloppenheim_06_puresky), CC0 1.0): Crisp coastal blue-and-gold sky with cumulus clouds over open horizon (day/golden IBL)
  - `goa_sky_1k.hdr` ← https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloppenheim_06_puresky_1k.hdr
- **`goa_sunset_1k.hdr`** — Belfast Sunset (Pure Sky) ([https://polyhaven.com/a/belfast_sunset_puresky](https://polyhaven.com/a/belfast_sunset_puresky), CC0 1.0): Amber-violet sunset sky over calm horizon (sunset/dusk IBL)
  - `goa_sunset_1k.hdr` ← https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/belfast_sunset_puresky_1k.hdr
