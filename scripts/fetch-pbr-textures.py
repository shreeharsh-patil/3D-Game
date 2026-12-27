#!/usr/bin/env python3
"""Download and optimize genuine CC0 Poly Haven PBR textures & HDRI skies for Goa 3D Game.

Keeps total public/textures/ strictly under ~4 MB for fast Vercel loading while preserving
crisp diffuse, OpenGL normal (nor_gl), roughness, and 1K equirectangular HDR environment maps.
"""
import hashlib
import io
import json
import os
import urllib.request
from PIL import Image

USER_AGENT = "Goa3DGame/1.0"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "textures")
os.makedirs(OUT_DIR, exist_ok=True)

# Material definitions: prefix -> (polyhaven_id, size_px, jpeg_quality, diff_gain, note)
TEXTURES = [
    ("asphalt", "asphalt_02", 512, 82, 1.0, "Weathered asphalt tarmac with subtle aggregate and cracks (bridge decks & roads)"),
    ("concrete", "concrete_wall_008", 512, 82, 1.0, "Architectural cast-in-place concrete with panel seams & form-tie holes (pylons, piers, girders)"),
    ("laterite", "medieval_red_brick", 512, 82, 1.0, "Porous weathered red-brown masonry blocks matching Goan laterite stone (forts, Basilica of Bom Jesus)"),
    ("terracotta", "clay_roof_tiles_03", 512, 82, 1.0, "Interlocking ribbed clay roof tiles with diamond boss matching Goan Mangalore tiles (churches & heritage roofs)"),
    ("plaster", "white_plaster_02", 512, 80, 1.65, "Subtle limewashed wall plaster surface grain for Goan Baroque churches (normalized to sunlit whitewash mean ~224)"),
]

# Pure-sky coastal HDRIs (1K .hdr, equirectangular linear radiance for Three.js RGBELoader + PMREMGenerator)
HDRIS = [
    ("goa_sky_1k.hdr", "kloppenheim_06_puresky", "Crisp coastal blue-and-gold sky with cumulus clouds over open horizon (day/golden IBL)"),
    ("goa_sunset_1k.hdr", "belfast_sunset_puresky", "Amber-violet sunset sky over calm horizon (sunset/dusk IBL)"),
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


def save_optimized_jpeg(raw: bytes, out_path: str, size_px: int, quality: int, is_gray: bool = False, gain: float = 1.0):
    with Image.open(io.BytesIO(raw)) as img:
        img = img.convert("L" if is_gray else "RGB")
        if img.size != (size_px, size_px):
            img = img.resize((size_px, size_px), Image.Resampling.LANCZOS)
        if gain != 1.0 and not is_gray:
            # Gentle linear gain with soft highlight cap preserves plaster micro-grain
            img = img.point(lambda p: min(252, int(round(p * gain))))
        img.save(out_path, format="JPEG", quality=quality, optimize=True, progressive=True)
        return img.size, os.path.getsize(out_path)


def main():
    manifest = []
    total_bytes = 0

    for prefix, aid, size_px, quality, diff_gain, note in TEXTURES:
        print(f"Fetching texture metadata: {aid} ...")
        info = fetch_json(f"https://api.polyhaven.com/info/{aid}")
        files = fetch_json(f"https://api.polyhaven.com/files/{aid}")
        authors = ", ".join(f"{k} ({v.strip()})" for k, v in (info.get("authors") or {}).items())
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
                raise RuntimeError(f"MD5 mismatch for {aid} {api_key}: {actual_md5} != {meta['md5']}")
            fname = f"{prefix}_{short_key}.jpg"
            out_path = os.path.join(OUT_DIR, fname)
            gain = diff_gain if short_key == "diff" else 1.0
            dims_px, nbytes = save_optimized_jpeg(
                raw, out_path, size_px, quality, is_gray=(short_key == "rough"), gain=gain
            )
            total_bytes += nbytes
            entry["files"].append({
                "file": fname,
                "map": api_key,
                "px": f"{dims_px[0]}x{dims_px[1]}",
                "bytes": nbytes,
                "url": meta["url"],
            })
            print(f"  -> {fname} ({dims_px[0]}x{dims_px[1]}, {nbytes/1024:.1f} KB)")
        manifest.append(entry)

    for out_name, aid, note in HDRIS:
        print(f"Fetching HDRI metadata: {aid} ...")
        info = fetch_json(f"https://api.polyhaven.com/info/{aid}")
        files = fetch_json(f"https://api.polyhaven.com/files/{aid}")
        meta = files["hdri"]["1k"]["hdr"]
        raw = fetch_bytes(meta["url"])
        actual_md5 = hashlib.md5(raw).hexdigest()
        if meta.get("md5") and actual_md5 != meta["md5"]:
            raise RuntimeError(f"MD5 mismatch for {aid} hdri: {actual_md5} != {meta['md5']}")
        out_path = os.path.join(OUT_DIR, out_name)
        with open(out_path, "wb") as f:
            f.write(raw)
        nbytes = os.path.getsize(out_path)
        total_bytes += nbytes
        authors = ", ".join(f"{k} ({v.strip()})" for k, v in (info.get("authors") or {}).items())
        manifest.append({
            "prefix": out_name,
            "id": aid,
            "name": info.get("name", aid),
            "authors": authors,
            "license": "CC0 1.0 Universal (Public Domain)",
            "source": f"https://polyhaven.com/a/{aid}",
            "physical_dims_mm": None,
            "note": note,
            "files": [{
                "file": out_name,
                "map": "hdri 1k equirectangular",
                "px": "1024x512",
                "bytes": nbytes,
                "url": meta["url"],
            }],
        })
        print(f"  -> {out_name} (1024x512 HDR, {nbytes/1024:.1f} KB)")

    print(f"\nTOTAL public/textures/ payload: {total_bytes} bytes ({total_bytes/(1024*1024):.2f} MB)")

    lines = [
        "# CC0 PBR Textures & HDRI Sky Provenance",
        "",
        "All assets in this directory are genuine **CC0 1.0 Universal (Public Domain)** materials downloaded from [Poly Haven](https://polyhaven.com/) via `scripts/fetch-pbr-textures.py`.",
        "No attribution is legally required under CC0, though creator credits are recorded here.",
        "",
        f"**Total asset size:** `{total_bytes:,}` bytes (`{total_bytes / (1024 * 1024):.2f} MB`)",
        "",
        "> **Color-space & usage notes for Three.js:**",
        "> - `*_diff.jpg`: set `tex.colorSpace = THREE.SRGBColorSpace`",
        "> - `*_nor.jpg`: OpenGL tangent-space normal (`nor_gl`), keep linear (`THREE.NoColorSpace`)",
        "> - `*_rough.jpg`: grayscale roughness map, keep linear (`THREE.NoColorSpace`)",
        "> - `*_diff/nor/rough`: tile with `THREE.RepeatWrapping` + anisotropic filtering",
        "> - `plaster_diff.jpg` (`white_plaster_02`): normalized `1.65x` (capped at `252`) to sunlit limewash (`~224` mean luminance) so `#f4f2ec`–`#efeade` church colors stay crisp bright white with micro-grain",
        "> - `concrete_diff.jpg` (`concrete_wall_008`): natural warm-gray architectural concrete (mean RGB `[141, 134, 112]`); pair with neutral/slightly bright material color for sunlit pylons",
        "> - `*.hdr`: 1024x512 linear equirectangular Radiance HDR for `RGBELoader` + `PMREMGenerator`",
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
    lines.append("## Asset Notes & Direct Source URLs")
    lines.append("")
    for e in manifest:
        lines.append(f"- **`{e['prefix']}`** — {e['name']} ([{e['source']}]({e['source']}), CC0 1.0): {e['note']}")
        if e["physical_dims_mm"]:
            lines.append(f"  - Real-world tile coverage: `{e['physical_dims_mm'][0]:.0f} x {e['physical_dims_mm'][1]:.0f} mm`")
        for fl in e["files"]:
            lines.append(f"  - `{fl['file']}` ← {fl['url']}")

    sources_path = os.path.join(OUT_DIR, "SOURCES.md")
    with open(sources_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"Wrote {sources_path}")


if __name__ == "__main__":
    main()
