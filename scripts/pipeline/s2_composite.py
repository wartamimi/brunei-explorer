"""Cloud-free Sentinel-2 true-colour composite over the game world, on the world's UTM 50N grid.

Input : .cache/s2/scenes.json (from s2_scenes.py), Sentinel-2 L2A COGs (TCI 20 m overview + SCL 20 m)
        read directly from the Element 84 Earth Search mirror on AWS Open Data.
Output: .cache/s2/composite.npy  uint8 (H, W, 4) RGB + valid flag, 20 m pixels, north-up,
        .cache/s2/composite.json  grid description (UTM west/north edges, pixel size)
Licence: Copernicus Sentinel data is free and open; credit "Contains modified Copernicus Sentinel data 2024-2025".
"""
import json, os, sys, time
import numpy as np
import rasterio
from rasterio.windows import from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from pyproj import Transformer

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, '.cache', 's2')
BUCKET = 'https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com'
PX = 20.0
MAX_SCENES = int(os.environ.get('S2_MAX_SCENES', 12))
VALID_SCL = np.array([4, 5, 6, 7], dtype=np.uint8)   # vegetation, bare soil, water, unclassified

world = json.load(open(os.path.join(ROOT, 'public', 'world', 'metadata', 'world.json')))
ox, oy = Transformer.from_crs('EPSG:4326', 'EPSG:32650', always_xy=True).transform(world['origin']['lon'], world['origin']['lat'])
cxs = [c[0] for c in world['chunks']]; czs = [c[1] for c in world['chunks']]
x0 = ox + min(cxs) * 1000.0; x1 = ox + (max(cxs) + 1) * 1000.0
# world z = -(north - oy)  =>  chunk cz spans north in [oy - (cz+1)*1000, oy - cz*1000]
n1 = oy - min(czs) * 1000.0; n0 = oy - (max(czs) + 1) * 1000.0
# snap to the Sentinel-2 20 m pixel grid (tile corners are multiples of 20 m in UTM)
x0 = np.floor(x0 / PX) * PX; n1 = np.ceil(n1 / PX) * PX; x1 = np.ceil(x1 / PX) * PX; n0 = np.floor(n0 / PX) * PX
W = int(round((x1 - x0) / PX)); H = int(round((n1 - n0) / PX))
print('grid', W, H, 'utm', x0, n0, x1, n1, file=sys.stderr)

mosaic = np.zeros((H, W, 4), np.uint8)

scenes = json.load(open(os.path.join(CACHE, 'scenes.json')))
def read_scene(base, warp):
    """Return (tci HxWx3, scl HxW, (row, col) in mosaic) for the part of the scene inside the grid."""
    if not warp:
        with rasterio.open(base + 'TCI.tif', overview_level=0) as r:
            b = r.bounds
            ix0, ix1 = max(x0, b.left), min(x1, b.right); iy0, iy1 = max(n0, b.bottom), min(n1, b.top)
            if ix0 >= ix1 or iy0 >= iy1: return None
            win = from_bounds(ix0, iy0, ix1, iy1, r.transform).round_offsets().round_lengths()
            tci = r.read(window=win)
        with rasterio.open(base + 'SCL.tif') as r:
            scl = r.read(1, window=win)
        return np.moveaxis(tci, 0, -1), scl, (int(round((n1 - iy1) / PX)), int(round((ix0 - x0) / PX)))
    # other UTM zone: warp onto this grid (only the strip not covered by zone-50 tiles)
    wx1 = min(x1, warp)
    w = int(round((wx1 - x0) / PX))
    tr = from_origin(x0, n1, PX, PX)
    out = []
    for name, rs, ovr in (('TCI.tif', Resampling.bilinear, 0), ('SCL.tif', Resampling.nearest, None)):
        with rasterio.open(base + name, **({'overview_level': ovr} if ovr is not None else {})) as r:
            with WarpedVRT(r, crs='EPSG:32650', transform=tr, width=w, height=H, resampling=rs) as v:
                out.append(v.read())
    return np.moveaxis(out[0], 0, -1), out[1][0], (0, 0)

ZONE50_WEST = 199980.0
for tile in ['50NKK', '50NKL', '50NLK', '50NLL', '49NHE', '49NHF']:
    cand = sorted([s for s in scenes if s['tile'] == tile and s['nodata'] < 60 and s['cloud'] < 70], key=lambda s: s['cloud'])[:MAX_SCENES]
    stack = None; win_dst = None
    for i, s in enumerate(cand):
        t = time.time()
        base = f"/vsicurl/{BUCKET}/{s['prefix']}/"
        try:
            got = read_scene(base, ZONE50_WEST + 20 if tile.startswith('49') else None)
        except Exception as e:
            print('  skip', s['id'], e, file=sys.stderr); continue
        if got is None: break
        tci, scl, (dr0, dc0) = got
        if stack is None:
            h = min(tci.shape[0], H - dr0); w = min(tci.shape[1], W - dc0)
            win_dst = (dr0, dc0, h, w)
            stack = np.full((len(cand), h, w, 3), 255, np.uint8)
            cnt = np.zeros((h, w), np.uint8)
        dr, dc, h, w = win_dst
        tci = tci[:h, :w]; scl = scl[:h, :w]
        ok = np.isin(scl, VALID_SCL) & (tci.max(axis=2) > 0) & (tci.min(axis=2) < 255)
        stack[i][ok] = np.minimum(tci[ok], 254)
        cnt += ok
        print(f"  {tile} {s['id'][11:19]} cloud {s['cloud']:.1f}% valid {ok.mean()*100:.1f}% ({time.time()-t:.0f}s)", file=sys.stderr)
    if stack is None: continue
    # per-pixel median of valid samples: invalid = 255 sorts last
    stack.sort(axis=0)
    k = np.maximum(cnt.astype(np.int32) - 1, 0) // 2
    med = np.take_along_axis(stack, k[None, :, :, None].repeat(3, axis=3), axis=0)[0]
    dr, dc, h, w = win_dst
    dst = mosaic[dr:dr + h, dc:dc + w]
    new = (cnt > 0) & (dst[..., 3] == 0)
    both = (cnt > 0) & (dst[..., 3] > 0)
    dst[..., :3][new] = med[new]
    dst[..., :3][both] = ((dst[..., :3][both].astype(np.uint16) + med[both]) // 2).astype(np.uint8)
    dst[..., 3][cnt > 0] = np.maximum(dst[..., 3][cnt > 0], np.minimum(cnt[cnt > 0], 255))
    print(tile, 'done, coverage', (cnt > 0).mean(), file=sys.stderr)
    del stack

np.save(os.path.join(CACHE, 'composite.npy'), mosaic)
json.dump({'utmWest': x0, 'utmNorth': n1, 'px': PX, 'width': W, 'height': H, 'originUtm': [ox, oy]}, open(os.path.join(CACHE, 'composite.json'), 'w'))
print('coverage total', (mosaic[..., 3] > 0).mean(), file=sys.stderr)
