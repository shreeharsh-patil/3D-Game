#!/usr/bin/env python3
"""Fetch real AWS Open Data Terrarium elevation tiles for Goa and bake DEM + terrain texture."""
import io
import json
import math
import os
import struct
import urllib.request
from concurrent.futures import ThreadPoolExecutor

try:
    from PIL import Image
    import numpy as np
except ImportError as exc:
    raise SystemExit(f"Missing required Python package: {exc}. Install pillow and numpy.")

# Exact Goa bounding box (covering Tiracol to Polem, Arabian Sea to Western Ghats/Dudhsagar)
LAT_MIN = 14.87
LAT_MAX = 15.82
LON_MIN = 73.65
LON_MAX = 74.38
ZOOM = 11  # ~74 m/px -> crisp ~950x1320 native resolution over all of Goa

# World origin: Panaji (Mandovi waterfront)
ORIGIN_LAT = 15.4989
ORIGIN_LON = 73.8278
M_PER_DEG_LAT = 110650.0
M_PER_DEG_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "data")
os.makedirs(OUT_DIR, exist_ok=True)


def latlon_to_tile(lat: float, lon: float, z: int):
    lat_rad = math.radians(lat)
    n = 2.0 ** z
    xtile = (lon + 180.0) / 360.0 * n
    ytile = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    return xtile, ytile


def fetch_tile(args):
    z, x, y = args
    url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
    req = urllib.request.Request(url, headers={"User-Agent": "Goa3DGame/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = resp.read()
    img = Image.open(io.BytesIO(data)).convert("RGB")
    arr = np.asarray(img, dtype=np.float32)
    elev = (arr[:, :, 0] * 256.0 + arr[:, :, 1] + arr[:, :, 2] / 256.0) - 32768.0
    return x, y, elev


def main():
    x0f, y0f = latlon_to_tile(LAT_MAX, LON_MIN, ZOOM)
    x1f, y1f = latlon_to_tile(LAT_MIN, LON_MAX, ZOOM)
    tx0, tx1 = int(math.floor(x0f)), int(math.floor(x1f))
    ty0, ty1 = int(math.floor(y0f)), int(math.floor(y1f))

    tiles = [(ZOOM, x, y) for x in range(tx0, tx1 + 1) for y in range(ty0, ty1 + 1)]
    print(f"Fetching {len(tiles)} AWS Terrarium tiles at z={ZOOM} (x={tx0}..{tx1}, y={ty0}..{ty1})...")

    cols = tx1 - tx0 + 1
    rows = ty1 - ty0 + 1
    mosaic = np.zeros((rows * 256, cols * 256), dtype=np.float32)

    with ThreadPoolExecutor(max_workers=8) as ex:
        for x, y, elev in ex.map(fetch_tile, tiles):
            cx = (x - tx0) * 256
            ry = (y - ty0) * 256
            mosaic[ry : ry + 256, cx : cx + 256] = elev

    # Crop accurately to LAT_MIN..LAT_MAX, LON_MIN..LON_MAX
    px0 = int(round((x0f - tx0) * 256))
    px1 = int(round((x1f - tx0) * 256))
    py0 = int(round((y0f - ty0) * 256))
    py1 = int(round((y1f - ty0) * 256))
    crop = mosaic[py0:py1, px0:px1]
    print(f"Cropped DEM shape: {crop.shape}, min={crop.min():.1f}m, max={crop.max():.1f}m")

    # Resample to crisp power-friendly size for WebGL terrain + fast loading
    DEM_W, DEM_H = 512, 680
    dem_img = Image.fromarray(crop, mode="F").resize((DEM_W, DEM_H), Image.Resampling.BILINEAR)
    dem_f32 = np.asarray(dem_img, dtype=np.float32)

    # Save compact Int16 heightmap (in decimeters: 10 units = 1m, range -3276m..+3276m)
    dem_i16 = np.clip(np.round(dem_f32 * 10.0), -32767, 32767).astype("<i2")
    dem_path = os.path.join(OUT_DIR, "goa-dem.bin")
    with open(dem_path, "wb") as f:
        f.write(dem_i16.tobytes())

    # Generate high-resolution biome + hillshade texture (1024x1360) for crisp visuals
    TEX_W, TEX_H = 1024, 1360
    tex_elev = np.asarray(
        Image.fromarray(crop, mode="F").resize((TEX_W, TEX_H), Image.Resampling.BICUBIC),
        dtype=np.float32,
    )

    # Compute world cell size for accurate slope & hillshade
    world_w = (LON_MAX - LON_MIN) * M_PER_DEG_LON
    world_h = (LAT_MAX - LAT_MIN) * M_PER_DEG_LAT
    dx = world_w / TEX_W
    dz = world_h / TEX_H
    gy, gx = np.gradient(tex_elev, dz, dx)
    slope = np.sqrt(gx * gx + gy * gy)

    # Sun direction (golden Goan afternoon from WSW)
    lx, ly, lz = -0.68, 0.56, 0.47
    ln = math.sqrt(lx * lx + ly * ly + lz * lz)
    lx, ly, lz = lx / ln, ly / ln, lz / ln
    nx, ny, nz = -gx, np.ones_like(gx), -gy
    nn = np.sqrt(nx * nx + ny * ny + nz * nz)
    shade = np.clip((nx * lx + ny * ly + nz * lz) / nn, 0.0, 1.0)
    shade = 0.52 + 0.58 * shade  # keep lush shadows readable

    rgb = np.zeros((TEX_H, TEX_W, 3), dtype=np.float32)

    # Deterministic subtle grain so flat areas look richly textured
    rng = np.random.default_rng(42)
    grain = rng.normal(0.0, 4.5, (TEX_H, TEX_W)).astype(np.float32)

    # Biome palette tailored to Goa (Arabian Sea, golden Konkan sand, lush palms, laterite hills, Ghats)
    e = tex_elev
    s = slope

    # Deep sea -> shallow turquoise lagoon
    deep_sea = e < -8.0
    mid_sea = (e >= -8.0) & (e < -2.0)
    shallow = (e >= -2.0) & (e < 0.8)
    beach = (e >= 0.8) & (e < 5.0)
    lowland = (e >= 5.0) & (e < 55.0)
    plateau = (e >= 55.0) & (e < 180.0)
    ghats = (e >= 180.0) & (e < 520.0)
    peaks = e >= 520.0

    # Base sea color
    rgb[deep_sea] = [14, 58, 96]
    rgb[mid_sea] = [19, 89, 128]
    rgb[shallow] = [34, 134, 152]

    # Smooth beach sand near sea level
    rgb[beach] = [214, 191, 140]
    # Lush coastal coconut palm greens & rice paddies
    t_low = np.clip((e - 5.0) / 50.0, 0.0, 1.0)[..., None]
    c_low_a = np.array([76, 132, 68], dtype=np.float32)
    c_low_b = np.array([58, 112, 54], dtype=np.float32)
    rgb[lowland] = (c_low_a * (1.0 - t_low) + c_low_b * t_low)[lowland]

    # Mid-elevation Konkan forests & red laterite hints on steeper slopes
    t_plat = np.clip((e - 55.0) / 125.0, 0.0, 1.0)[..., None]
    c_plat_a = np.array([62, 108, 52], dtype=np.float32)
    c_plat_b = np.array([48, 88, 44], dtype=np.float32)
    rgb[plateau] = (c_plat_a * (1.0 - t_plat) + c_plat_b * t_plat)[plateau]

    # Western Ghats dense jungle & high Deccan plateau (smooth organic gradient)
    t_gh = np.clip((e - 180.0) / 520.0, 0.0, 1.0)[..., None]
    c_gh_a = np.array([48, 96, 46], dtype=np.float32)
    c_gh_b = np.array([86, 118, 66], dtype=np.float32)
    rgb[ghats] = (c_gh_a * (1.0 - t_gh) + c_gh_b * t_gh)[ghats]

    # High ridges & Deccan plateau (>520m): warm olive-sage meadow + forest shade
    t_pk = np.clip((e - 520.0) / 480.0, 0.0, 1.0)[..., None]
    c_pk_a = np.array([86, 118, 66], dtype=np.float32)
    c_pk_b = np.array([124, 132, 86], dtype=np.float32)
    rgb[peaks] = (c_pk_a * (1.0 - t_pk) + c_pk_b * t_pk)[peaks]

    # Blend warm Goan red-laterite soil on moderate coastal/plateau slopes
    lat_mask = np.clip((s - 0.14) / 0.28, 0.0, 1.0) * np.clip(1.0 - np.abs(e - 45.0) / 140.0, 0.0, 1.0) * (e > 4.0)
    laterite = np.array([162, 102, 68], dtype=np.float32)
    rgb = rgb * (1.0 - lat_mask[..., None] * 0.55) + laterite * (lat_mask[..., None] * 0.55)

    # Steep Ghats rock faces
    rock_mask = np.clip((s - 0.42) / 0.38, 0.0, 1.0) * (e > 160.0)
    rock = np.array([118, 108, 90], dtype=np.float32)
    rgb = rgb * (1.0 - rock_mask[..., None] * 0.65) + rock * (rock_mask[..., None] * 0.65)

    # Apply subtle sand-to-green shoreline transition
    shore_t = np.clip((e - 2.0) / 6.0, 0.0, 1.0)[..., None]
    shore_mask = (e >= 2.0) & (e < 8.0)
    sand = np.array([214, 191, 140], dtype=np.float32)
    green = np.array([82, 134, 68], dtype=np.float32)
    rgb[shore_mask] = (sand * (1.0 - shore_t) + green * shore_t)[shore_mask]

    # Apply hillshade & grain only on land
    land = e >= 0.8
    for c in range(3):
        rgb[:, :, c] = np.where(land, rgb[:, :, c] * shade + grain, rgb[:, :, c])

    # Crisp shoreline foam hint
    foam = (e >= 0.2) & (e < 1.1)
    rgb[foam] = rgb[foam] * 0.45 + np.array([218, 232, 230], dtype=np.float32) * 0.55

    rgb_u8 = np.clip(rgb, 0, 255).astype(np.uint8)
    tex_path = os.path.join(OUT_DIR, "goa-terrain.webp")
    Image.fromarray(rgb_u8, mode="RGB").save(tex_path, format="WEBP", quality=82, method=4)

    # Also save a crisp top-down minimap image (512x680)
    mini_path = os.path.join(OUT_DIR, "goa-minimap.webp")
    Image.fromarray(rgb_u8, mode="RGB").resize((512, 680), Image.Resampling.LANCZOS).save(
        mini_path, format="WEBP", quality=80
    )

    meta = {
        "bounds": {
            "latMin": LAT_MIN,
            "latMax": LAT_MAX,
            "lonMin": LON_MIN,
            "lonMax": LON_MAX,
        },
        "origin": {
            "lat": ORIGIN_LAT,
            "lon": ORIGIN_LON,
            "mPerDegLat": M_PER_DEG_LAT,
            "mPerDegLon": M_PER_DEG_LON,
        },
        "world": {
            "width": round(world_w, 1),
            "depth": round(world_h, 1),
            "xMin": round((LON_MIN - ORIGIN_LON) * M_PER_DEG_LON, 1),
            "xMax": round((LON_MAX - ORIGIN_LON) * M_PER_DEG_LON, 1),
            "zMin": round((ORIGIN_LAT - LAT_MAX) * M_PER_DEG_LAT, 1),
            "zMax": round((ORIGIN_LAT - LAT_MIN) * M_PER_DEG_LAT, 1),
        },
        "dem": {
            "width": DEM_W,
            "height": DEM_H,
            "scale": 0.1,  # i16 * 0.1 = meters
            "minElev": round(float(dem_f32.min()), 1),
            "maxElev": round(float(dem_f32.max()), 1),
            "file": "/data/goa-dem.bin",
            "texture": "/data/goa-terrain.webp",
            "minimap": "/data/goa-minimap.webp",
        },
        "source": "AWS Open Data Terrarium DEM Tiles (SRTM/GMTED/ETOPO)",
    }
    meta_path = os.path.join(OUT_DIR, "goa-meta.json")
    with open(meta_path, "w") as f:
        json.dump(meta, f, indent=2)

    print(f"Saved DEM: {os.path.getsize(dem_path)/1024:.1f} KB")
    print(f"Saved texture: {os.path.getsize(tex_path)/1024:.1f} KB")
    print(f"Saved minimap: {os.path.getsize(mini_path)/1024:.1f} KB")
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
