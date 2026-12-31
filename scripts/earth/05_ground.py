"""Ground close-ups: CC0 scans from Poly Haven packed into one strip (7 layers of 512 px, top to bottom).
usage: 05_ground.py <download-folder> <public/earth>"""
import io, json, os, sys, urllib.request
import numpy as np
from PIL import Image
RAW, OUT = sys.argv[1], sys.argv[2]
UA = {"User-Agent": "goa-earth-builder/1.0"}
LAYERS = ["leafy_grass", "withered_grass", "red_laterite_soil_stones", "sand_03", "forest_leaves_02", "dirty_concrete", "asphalt_02"]
def get(u, f):
    f = os.path.join(RAW, f)
    if not os.path.exists(f): open(f, "wb").write(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read())
    return open(f, "rb").read()
strip, means = [], []
for n in LAYERS:
    files = json.loads(get(f"https://api.polyhaven.com/files/{n}", n + ".json"))
    d = next(files[k] for k in ("Diffuse", "diffuse", "Color", "col") if k in files)["1k"]["jpg"]["url"]
    im = Image.open(io.BytesIO(get(d, n + ".jpg"))).convert("RGB").resize((512, 512), Image.LANCZOS)
    a = (np.asarray(im, "f4") / 255) ** 2.2
    # take out broad light and dark patches, which would show up as a repeating pattern
    F = np.fft.fft2(a, axes=(0, 1)); fy, fx = np.meshgrid(np.fft.fftfreq(512) * 512, np.fft.fftfreq(512) * 512, indexing="ij"); r = np.hypot(fx, fy)
    F *= (0.25 + 0.75 * np.clip((r - 1) / 5, 0, 1))[..., None] ** (r > 0)[..., None]
    a = np.clip(np.fft.ifft2(F, axes=(0, 1)).real, 0, 1); means.append(a.mean((0, 1)).round(4).tolist())
    strip.append((a ** (1 / 2.2) * 255 + .5).astype("u1"))
Image.fromarray(np.concatenate(strip)).save(os.path.join(OUT, "ground.webp"), quality=82, method=6)
print(json.dumps(dict(zip(LAYERS, means)), indent=1), os.path.getsize(os.path.join(OUT, "ground.webp")) // 1000, "kB")
