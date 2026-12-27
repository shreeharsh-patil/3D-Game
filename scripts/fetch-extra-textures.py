#!/usr/bin/env python3
"""Download 4 additional genuine CC0 1.0 Poly Haven PBR texture sets (512x512 JPEG).

Adds ONLY:
  - sand_{diff,nor,rough}.jpg
  - paving_{diff,nor,rough}.jpg
  - wood_{diff,nor,rough}.jpg
  - grass_{diff,nor,rough}.jpg
and appends their provenance section to public/textures/SOURCES.md without
touching any of the existing 17 texture/HDRI files.
"""
import hashlib
import io
import json
import os
import urllib.request
from PIL import Image, ImageStat

USER_AGENT = "Goa3DGame/1.0"
OUT_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "public",
    "textures",
)
SOURCES_PATH = os.path.join(OUT_DIR, "SOURCES.md")
APPEND_MARKER = "## Additional Coastal & Heritage Textures (`sand`, `paving`, `wood`, `grass`)"
MAX_ADDED_BYTES = 1_800_000

# prefix -> (polyhaven_id, size_px, jpeg_quality, diff_gain, note)
EXTRA_TEXTURES = [
    (
        "sand",
        "sand_01",
        512,
        82,
        1.0,
        "Warm golden coastal beach sand for Miramar, Calangute, Baga & Palolem shores",
    ),
    (
        "paving",
        "cobblestone_floor_05",
        512,
        82,
        1.0,
        "Weathered cobblestone stone paving for Panaji riverfront promenade, sidewalks & Church Square",
    ),
    (
        "wood",
        "wood_planks",
        512,
        82,
        1.0,
        "Weathered raw timber planks for Goan beach shacks, boardwalk decks & fishing boats",
    ),
    (
        "grass",
        "aerial_grass_rock",
        512,
        82,
        1.0,
        "Green coastal turf with rocky micro-variation for parks, Campal lawns & headland courtyards",
    ),
]

MAP_SUFFIXES = [
    ("Diffuse", "diff"),
    ("nor_gl", "nor"),
    ("Rough", "rough"),
]


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read()


def fetch_json(url: str):
    return json.loads(fetch_bytes(url).decode("utf-8"))


def save_optimized_jpeg(
    raw: bytes,
    out_path: str,
    size_px: int,
    quality: int,
    is_gray: bool = False,
    gain: float = 1.0,
):
    with Image.open(io.BytesIO(raw)) as img:
        img = img.convert("L" if is_gray else "RGB")
        if img.size != (size_px, size_px):
            img = img.resize((size_px, size_px), Image.Resampling.LANCZOS)
        if gain != 1.0 and not is_gray:
            img = img.point(lambda p: min(252, int(round(p * gain))))
        img.save(
            out_path,
            format="JPEG",
            quality=quality,
            optimize=True,
            progressive=True,
        )
    # Re-open from disk to guarantee file is non-corrupt and verify dimensions/stats.
    with Image.open(out_path) as check:
        check.load()
        stat = ImageStat.Stat(check)
        mean_vals = [round(v, 1) for v in stat.mean]
        return check.size, check.mode, os.path.getsize(out_path), mean_vals


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = []
    added_bytes = 0

    for prefix, aid, size_px, quality, diff_gain, note in EXTRA_TEXTURES:
        print(f"Fetching texture metadata: {aid} ({prefix}) ...")
        info = fetch_json(f"https://api.polyhaven.com/info/{aid}")
        files = fetch_json(f"https://api.polyhaven.com/files/{aid}")
        authors = ", ".join(
            f"{k} ({v.strip()})" for k, v in (info.get("authors") or {}).items()
        )
        dims = info.get("dimensions")
        entry = {
            "prefix": prefix,
            "id": aid,
            "name": info.get("name", aid),
            "authors": authors,
            "license": "CC0 1.0 Universal (Public Domain)",
            "source": f"https://polyhaven.com/a/{aid}",
            "physical_dims_mm": dims,
            "note": note,
            "files": [],
        }
        for api_key, short_key in MAP_SUFFIXES:
            meta = files[api_key]["1k"]["jpg"]
            raw = fetch_bytes(meta["url"])
            actual_md5 = hashlib.md5(raw).hexdigest()
            if meta.get("md5") and actual_md5 != meta["md5"]:
                raise RuntimeError(
                    f"MD5 mismatch for {aid} {api_key}: {actual_md5} != {meta['md5']}"
                )
            fname = f"{prefix}_{short_key}.jpg"
            out_path = os.path.join(OUT_DIR, fname)
            is_gray = short_key == "rough"
            gain = diff_gain if short_key == "diff" else 1.0
            dims_px, mode, nbytes, mean_vals = save_optimized_jpeg(
                raw, out_path, size_px, quality, is_gray=is_gray, gain=gain
            )
            if dims_px != (size_px, size_px):
                raise RuntimeError(f"Unexpected dimensions for {fname}: {dims_px}")
            added_bytes += nbytes
            entry["files"].append(
                {
                    "file": fname,
                    "map": "Diffuse" if api_key == "Diffuse" else api_key,
                    "px": f"{dims_px[0]}x{dims_px[1]}",
                    "mode": mode,
                    "bytes": nbytes,
                    "mean": mean_vals,
                    "url": meta["url"],
                }
            )
            print(
                f"  -> {fname} ({dims_px[0]}x{dims_px[1]} {mode}, "
                f"{nbytes/1024:.1f} KB, mean={mean_vals})"
            )
        manifest.append(entry)

    print(
        f"\nTOTAL added textures: {added_bytes:,} bytes ({added_bytes / (1024 * 1024):.2f} MB)"
    )
    if added_bytes >= MAX_ADDED_BYTES:
        raise RuntimeError(
            f"Added texture size {added_bytes} exceeds budget {MAX_ADDED_BYTES}!"
        )

    lines = [
        "",
        APPEND_MARKER,
        "",
        "Downloaded via `scripts/fetch-extra-textures.py` (all **CC0 1.0 Universal**, 512x512 progressive JPEGs).",
        "",
        f"**Added asset size (12 files):** `{added_bytes:,}` bytes (`{added_bytes / (1024 * 1024):.2f} MB`)",
        "",
        "| Local File | Asset ID | Map Type | Dimensions | Bytes | License | Authors |",
        "| --- | --- | --- | --- | ---: | --- | --- |",
    ]
    for e in manifest:
        for fl in e["files"]:
            lines.append(
                f"| `{fl['file']}` | [{e['id']}]({e['source']}) | {fl['map']} | {fl['px']} | {fl['bytes']:,} | CC0 1.0 | {e['authors']} |"
            )

    lines.append("")
    lines.append("### Extra Asset Notes & Direct Source URLs")
    lines.append("")
    for e in manifest:
        lines.append(
            f"- **`{e['prefix']}`** — {e['name']} ([{e['source']}]({e['source']}), CC0 1.0): {e['note']}"
        )
        if e["physical_dims_mm"]:
            lines.append(
                f"  - Real-world tile coverage: `{e['physical_dims_mm'][0]:.0f} x {e['physical_dims_mm'][1]:.0f} mm`"
            )
        for fl in e["files"]:
            lines.append(f"  - `{fl['file']}` ← {fl['url']} (mean={fl['mean']})")

    existing = ""
    if os.path.exists(SOURCES_PATH):
        with open(SOURCES_PATH, "r", encoding="utf-8") as f:
            existing = f.read()

    if APPEND_MARKER in existing:
        print("SOURCES.md already contains extra textures section; skipping append.")
    else:
        with open(SOURCES_PATH, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        print(f"Appended provenance for 12 files to {SOURCES_PATH}")


if __name__ == "__main__":
    main()
