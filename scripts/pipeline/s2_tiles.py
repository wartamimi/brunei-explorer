"""Cut the Sentinel-2 composite into one small satellite colour image per land chunk.

Input : .cache/s2/composite.npy + composite.json (from s2_composite.py),
        public/world/metadata/world.json (from build_world.py; run that first)
Output: public/world/sat/{cx}_{cz}.webp   TILE x TILE px, row 0 = north edge (z = cz*1000),
        world.json: chunk flag bit 16 = satellite image present, a 'satellite' block, attribution.
"""
import json, os, sys
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, '.cache', 's2')
OUT = os.path.join(ROOT, 'public', 'world', 'sat')
WORLD = os.path.join(ROOT, 'public', 'world', 'metadata', 'world.json')
TILE = 64
QUALITY = int(os.environ.get('S2_QUALITY', 74))
FLAG_SAT = 16
ATTRIB = 'Satellite colour: contains modified Copernicus Sentinel data 2024-2025 (Sentinel-2 L2A via Element 84 Earth Search on AWS Open Data)'

m = np.load(os.path.join(CACHE, 'composite.npy'))
g = json.load(open(os.path.join(CACHE, 'composite.json')))
valid = m[..., 3] > 0
rgb = m[..., :3].astype(np.float32)

# Fill gaps (pixels cloudy in every scene, e.g. bright roofs flagged as cloud) from coarser levels.
def fill(img, ok):
    if ok.all() or min(img.shape[:2]) < 4:
        return np.where(ok[..., None], img, img[ok].mean(axis=0) if ok.any() else 0)
    h, w = img.shape[:2]; h2, w2 = (h + 1) // 2, (w + 1) // 2
    pi = np.zeros((h2 * 2, w2 * 2, 3), np.float32); po = np.zeros((h2 * 2, w2 * 2), np.float32)
    pi[:h, :w] = img * ok[..., None]; po[:h, :w] = ok
    s = pi.reshape(h2, 2, w2, 2, 3).sum(axis=(1, 3)); n = po.reshape(h2, 2, w2, 2).sum(axis=(1, 3))
    coarse = fill(s / np.maximum(n, 1)[..., None], n > 0)
    up = coarse.repeat(2, axis=0).repeat(2, axis=1)[:h, :w]
    return np.where(ok[..., None], img, up)

# Roofs would otherwise smear onto the ground around every building at 20 m: mask the
# footprints (from the same building data the game draws) and fill them from the surroundings.
def building_mask():
    import pyarrow.parquet as pq
    from shapely import wkb
    import shapely
    from pyproj import Transformer
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    fwd = Transformer.from_crs('EPSG:4326', 'EPSG:32650', always_xy=True).transform
    geoms = []
    for b in pq.read_table(os.path.join(ROOT, '.cache', 'geo', 'buildings.parquet'), columns=['geometry']).column('geometry').to_pylist():
        g0 = wkb.loads(b)
        if g0.area > 2e-9:   # skip tiny sheds (< ~25 m2)
            geoms.append((shapely.transform(g0, lambda c: np.column_stack(fwd(c[:, 0], c[:, 1]))), 1))
    return rasterize(geoms, out_shape=valid.shape, transform=from_origin(g['utmWest'], g['utmNorth'], g['px'], g['px']), all_touched=False, dtype='uint8') > 0

if os.path.exists(os.path.join(ROOT, '.cache', 'geo', 'buildings.parquet')):
    bm = building_mask()
    print('building pixels masked', int(bm.sum()), file=sys.stderr)
    valid &= ~bm
print('filling', (~valid).sum(), 'px', file=sys.stderr)
rgb = fill(rgb, valid)

# Store TCI / 255 (proportional to surface reflectance, 255 = 0.2) sRGB-encoded so the dark
# vegetation keeps precision in 8 bits; the shader scales it to albedo (uSatGain, patchTerrain).
x = np.clip(rgb / 255.0, 0, 1)
x = np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)
srgb = (x * 255 + 0.5).astype(np.uint8)
im = Image.fromarray(srgb)

world = json.load(open(WORLD))
ox, oy = g['originUtm']; x0 = g['utmWest']; n1 = g['utmNorth']; px = g['px']
os.makedirs(OUT, exist_ok=True)
for f in os.listdir(OUT):
    if f.endswith('.webp'): os.remove(os.path.join(OUT, f))
made = 0; size = 0
for c in world['chunks']:
    cx, cz, flags = c
    flags &= ~FLAG_SAT
    if flags & 8:
        col = (ox + cx * 1000.0 - x0) / px
        row = (n1 - (oy - cz * 1000.0)) / px
        k = 1000.0 / px
        r0, r1, c0, c1 = int(max(row, 0)), int(min(row + k, m.shape[0])), int(max(col, 0)), int(min(col + k, m.shape[1]))
        if r1 > r0 and c1 > c0 and valid[r0:r1, c0:c1].mean() > 0.02:
            t = im.resize((TILE, TILE), Image.BICUBIC, box=(col, row, col + k, row + k))
            p = os.path.join(OUT, f'{cx}_{cz}.webp')
            t.save(p, 'WEBP', quality=QUALITY, method=6)
            size += os.path.getsize(p); made += 1
            flags |= FLAG_SAT
    c[2] = flags
world['satellite'] = {'tile': TILE, 'path': 'sat/', 'flag': FLAG_SAT, 'source': 'Sentinel-2 L2A cloud-free median 2024-2025, 20 m'}
world['attribution'] = [a for a in world['attribution'] if not a.startswith('Satellite colour')] + [ATTRIB]
with open(WORLD, 'w', encoding='utf-8') as f:
    json.dump(world, f, separators=(',', ':'), ensure_ascii=False)
print(f'{made} tiles, {size / 1e6:.1f} MB', file=sys.stderr)
