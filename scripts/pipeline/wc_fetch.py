"""ESA WorldCover 10 m v200 (2021) land cover, warped onto the world's UTM 50N grid at 10 m.

Source: s3://esa-worldcover (AWS Open Data), tile N03E114.  Licence CC BY 4.0:
"© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium".
Classes: 10 tree, 20 shrub, 30 grass, 40 crop, 50 built-up, 60 bare, 70 snow, 80 water, 90 herbaceous wetland,
95 mangroves, 100 moss.
Output: .cache/wc/worldcover.npy uint8 (H, W) north-up + worldcover.json grid
"""
import json, os, sys
import numpy as np
import rasterio
from rasterio.vrt import WarpedVRT
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from pyproj import Transformer

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, '.cache', 'wc')
URL = '/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N03E114_Map.tif'
PX = 10.0
world = json.load(open(os.path.join(ROOT, 'public', 'world', 'metadata', 'world.json')))
ox, oy = Transformer.from_crs('EPSG:4326', 'EPSG:32650', always_xy=True).transform(world['origin']['lon'], world['origin']['lat'])
cxs = [c[0] for c in world['chunks']]; czs = [c[1] for c in world['chunks']]
x0 = np.floor((ox + min(cxs) * 1000.0) / 20) * 20; x1 = np.ceil((ox + (max(cxs) + 1) * 1000.0) / 20) * 20
n1 = np.ceil((oy - min(czs) * 1000.0) / 20) * 20; n0 = np.floor((oy - (max(czs) + 1) * 1000.0) / 20) * 20
W = int((x1 - x0) / PX); H = int((n1 - n0) / PX)
print('grid', W, H, file=sys.stderr)
os.makedirs(OUT, exist_ok=True)
out = np.zeros((H, W), np.uint8)
with rasterio.open(URL) as r:
    with WarpedVRT(r, crs='EPSG:32650', transform=from_origin(x0, n1, PX, PX), width=W, height=H, resampling=Resampling.nearest) as v:
        step = 1024
        for row in range(0, H, step):
            h = min(step, H - row)
            out[row:row + h] = v.read(1, window=((row, row + h), (0, W)))
            print(' rows', row + h, '/', H, file=sys.stderr)
np.save(os.path.join(OUT, 'worldcover.npy'), out)
json.dump({'utmWest': float(x0), 'utmNorth': float(n1), 'px': PX, 'width': W, 'height': H, 'originUtm': [ox, oy]}, open(os.path.join(OUT, 'worldcover.json'), 'w'))
vals, cnt = np.unique(out, return_counts=True)
print({int(a): round(int(b) / out.size * 100, 2) for a, b in zip(vals, cnt)}, file=sys.stderr)
