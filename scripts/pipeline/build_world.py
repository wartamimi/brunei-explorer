"""
Build the Brunei Explorer world data from open datasets.

Inputs (fetched by scripts/pipeline/fetch_all.sh into .cache/geo):
  - Overture Maps 2026-11-18.0 (OSM-derived layers, ODbL; Google/Microsoft ML buildings,
    ODbL/CDLA): divisions, transportation, base (water, land, land_use, infrastructure), buildings
  - Copernicus DEM GLO-30 (DSM), 4 tiles

Outputs (committed, served statically):
  public/world/metadata/world.json      origin, chunk grid, districts, landmarks, spawn, attribution
  public/world/metadata/overview.json   simplified map layers (outline, districts, roads, water, towns)
  public/world/chunks/<cx>_<cz>.json    terrain heights, land cover, buildings, roads, water per chunk

World coordinates: UTM zone 50N (EPSG:32650) metres minus the origin, x = east, z = -north.
The game's TypeScript projection (src/world/GeographicCoordinates.ts) is tested against PROJ.

Run:  python3 scripts/pipeline/build_world.py
"""
from __future__ import annotations

import json
import math
import os
import shutil
import sys
import time
from collections import defaultdict

import numpy as np
import pyarrow.parquet as pq
import rasterio
from pyproj import Transformer
from rasterio import features as rfeatures
from rasterio.transform import Affine
from scipy import ndimage
import shapely
from shapely import wkb
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box, mapping
from shapely.ops import substring, unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, '.cache', 'geo')
OUT = os.path.join(ROOT, 'public', 'world')

CHUNK = 1000.0          # metres per chunk (configurable; also in src/config/GameConfig.ts)
HN = 33                 # height samples per chunk edge (31.25 m spacing)
LN = 17                 # land-cover samples per chunk edge (62.5 m spacing)
HSTEP = CHUNK / (HN - 1)
LSTEP = CHUNK / (LN - 1)
SCHEMA = 1

# Verified origin: OpenStreetMap node 1699083598 "Bandar Seri Begawan" (via Overture divisions).
ORIGIN_OSM = 'n1699083598'

FWD = Transformer.from_crs('EPSG:4326', 'EPSG:32650', always_xy=True)
INV = Transformer.from_crs('EPSG:32650', 'EPSG:4326', always_xy=True)

LAND_CLASS = {'water': 0, 'sand': 1, 'grass': 2, 'forest': 3, 'urban': 4, 'residential': 5, 'wetland': 6, 'farm': 7}

ROAD_STYLE = {  # class -> (code, width m)
    'motorway': (0, 15.0), 'trunk': (1, 12.0), 'primary': (2, 10.0), 'secondary': (3, 8.5),
    'tertiary': (4, 7.0), 'residential': (5, 6.0), 'unclassified': (5, 5.5), 'living_street': (5, 5.0),
    'service': (6, 4.0), 'unknown': (6, 4.0), 'track': (7, 3.5), 'pedestrian': (8, 4.0),
    'footway': (9, 2.2), 'path': (9, 1.8), 'cycleway': (9, 2.0), 'steps': (9, 2.0),
}

BUILDING_KIND = {
    'residential': 1, 'house': 1, 'detached': 1, 'apartments': 1, 'terrace': 1, 'semidetached_house': 1, 'bungalow': 1,
    'commercial': 2, 'retail': 2, 'office': 2, 'hotel': 2, 'supermarket': 2, 'kiosk': 2,
    'industrial': 3, 'warehouse': 3, 'factory': 3, 'service': 3, 'garage': 3, 'garages': 3, 'hangar': 3, 'storage_tank': 3,
    'mosque': 4, 'religious': 4, 'church': 4, 'temple': 4, 'chapel': 4,
    'school': 5, 'university': 5, 'college': 5, 'kindergarten': 5,
    'government': 6, 'civic': 6, 'public': 6, 'hospital': 6, 'fire_station': 6, 'stadium': 6, 'sports_hall': 6,
}

# Landmarks: every coordinate comes from a named OpenStreetMap element (via Overture).
# kind drives the in-game marker/model; model = procedural original model id (or None).
LANDMARKS = [
    # id, display name, layer, OSM record id, kind, model, description
    ('bandar-seri-begawan', 'Bandar Seri Begawan', 'div', 'n1699083598', 'city', None,
     'Ibu negara Brunei Darussalam, terletak di tebing Sungai Brunei.'),
    ('omar-ali-saifuddien-mosque', 'Masjid Omar Ali Saifuddien', 'buildings', 'w45840473', 'mosque', 'omar-ali-mosque',
     'Masjid ikonik di pusat Bandar Seri Begawan dengan kubah emas dan lagun buatan.'),
    ('kampong-ayer', 'Kampong Ayer', 'div', 'n5863646187', 'village', None,
     'Perkampungan atas air di Sungai Brunei, rumah-rumah di atas tiang dihubungkan oleh jambatan kayu.'),
    ('yayasan-complex', 'Kompleks Yayasan Sultan Haji Hassanal Bolkiah', 'landuse', 'r7439122', 'shopping', None,
     'Kompleks membeli-belah di tengah bandar berhampiran Masjid Omar Ali Saifuddien.'),
    ('taman-mahkota-jubli-emas', 'Taman Mahkota Jubli Emas', 'landuse', 'w532442991', 'park', None,
     'Taman awam di pusat Bandar Seri Begawan.'),
    ('royal-regalia-museum', 'Muzium Alat Kebesaran Diraja (Royal Regalia Museum)', 'buildings', 'w45820311', 'museum', 'regalia-museum',
     'Muzium yang mempamerkan alat kebesaran diraja Brunei.'),
    ('istana-nurul-iman', 'Istana Nurul Iman (luaran)', 'buildings', 'w430464616', 'palace', 'istana',
     'Istana rasmi Sultan Brunei di tebing Sungai Brunei. Hanya bahagian luar dipaparkan.'),
    ('gadong', 'Gadong', 'landuse', 'w561547844', 'district', None,
     'Kawasan komersial yang sibuk dengan kedai, restoran dan pasar malam.'),
    ('kiulap', 'Kiulap', 'div', 'n3174225684', 'district', None,
     'Kawasan perniagaan dan pejabat berhampiran pusat bandar.'),
    ('the-mall-gadong', 'The Mall Gadong', 'buildings', 'w87026811', 'shopping', None,
     'Pusat membeli-belah utama di Gadong.'),
    ('jame-asr-mosque', "Masjid Jame' Asr Hassanil Bolkiah", 'buildings', 'w309034679', 'mosque', 'jame-asr-mosque',
     'Masjid besar di Kiarong dengan banyak kubah emas dan empat menara.'),
    ('jerudong', 'Jerudong', 'div', 'r8747351', 'town', None, 'Kawasan di barat Bandar Seri Begawan, berhampiran pantai.'),
    ('jerudong-park', 'Jerudong Park', 'landuse', 'r10365289', 'park', None, 'Taman rekreasi dan taman tema di Jerudong.'),
    ('pantai-jerudong', 'Pantai Jerudong', 'land', 'n5741392321', 'beach', None, 'Pantai di Jerudong menghadap Laut China Selatan.'),
    ('muara', 'Muara', 'div', 'r8731579', 'town', None, 'Pekan pelabuhan di timur laut Brunei-Muara.'),
    ('pantai-muara', 'Pantai Muara', 'land', 'n4989608316', 'beach', None, 'Pantai berpasir di Muara.'),
    ('serasa', 'Serasa', 'div', 'r8731583', 'town', None, 'Kawasan Serasa dengan terminal feri dan pantai berdekatan.'),
    ('rimba', 'Rimba', 'div', 'n5936265800', 'district', None, 'Kawasan perumahan di utara Gadong.'),
    ('brunei-museum', 'Muzium Brunei', 'buildings', 'w438282545', 'museum', None, 'Muzium negara di Kota Batu.'),
    ('temburong-bridge', 'Jambatan Temburong', 'infra', 'w286446186', 'bridge', None,
     'Jambatan panjang merentasi Teluk Brunei yang menghubungkan Brunei-Muara dengan Temburong.'),
    ('pekan-tutong', 'Pekan Tutong', 'div', 'w438248473', 'town', None, 'Pekan utama Daerah Tutong.'),
    ('pantai-seri-kenangan', 'Pantai Seri Kenangan', 'land', 'w481031314', 'beach', None,
     'Pantai di antara Laut China Selatan dan Sungai Tutong.'),
    ('sungai-tutong', 'Sungai Tutong', 'water', 'w157188808', 'river', None, 'Sungai utama Daerah Tutong.'),
    ('kuala-belait', 'Kuala Belait', 'div', 'r7411520', 'town', None, 'Pekan utama Daerah Belait di muara Sungai Belait.'),
    ('seria', 'Seria', 'div', 'r8757975', 'town', None, 'Pekan minyak dan gas di Daerah Belait.'),
    ('panaga', 'Panaga', 'div', 'n5940241037', 'town', None, 'Kawasan di antara Seria dan Kuala Belait.'),
    ('sungai-liang', 'Sungai Liang', 'div', 'n4320585691', 'town', None, 'Kampung di timur Daerah Belait.'),
    ('labi', 'Labi', 'buildings', 'w569171464', 'town', None,
     'Kawasan pedalaman Belait. Penanda diletakkan di Balai Bomba Labi (data OSM).'),
    ('bangar', 'Bangar', 'div', 'n1699103550', 'town', None, 'Pekan utama Daerah Temburong.'),
    ('sungai-temburong', 'Sungai Temburong', 'water', 'w344600779', 'river', None, 'Sungai utama Daerah Temburong.'),
    ('canopy-walkway', 'Menara Kanopi (Canopy Walkway)', 'infra', 'n4817868122', 'nature', None,
     'Menara dan laluan kanopi di hutan hujan Temburong.'),
]
# Spec landmarks without a usable OSM element in this data release. They stay unverified
# (no coordinates) rather than guessed. See docs/WORLD_DATA.md.
UNVERIFIED = [
    ('serasa-beach', 'Serasa Beach', 'brunei-muara'),
    ('batang-duri', 'Batang Duri', 'temburong'),
    ('ulu-temburong', 'Ulu Temburong National Park', 'temburong'),
]

DISTRICT_IDS = {'Brunei-Muara': 'brunei-muara', 'Tutong': 'tutong', 'Belait': 'belait', 'Temburong': 'temburong'}


def log(*a):
    print(f'[{time.strftime("%H:%M:%S")}]', *a, flush=True)


def read(name, cols=None):
    return pq.read_table(os.path.join(SRC, name + '.parquet'), columns=cols).to_pylist()


def src_id(r):
    s = (r.get('sources') or [{}])[0]
    return s.get('dataset'), (s.get('record_id') or '').split('@')[0]


def name_of(r):
    return ((r.get('names') or {}).get('primary')) or None



# ---------------------------------------------------------------------------
# Building attributes: OSM roof / facade tags (via Overture) and satellite roof colours
# ---------------------------------------------------------------------------
ROOF_SHAPE = {'hipped': 'h', 'half-hipped': 'h', 'gabled': 'g', 'skillion': 's', 'pyramidal': 'p', 'flat': 'f'}


def is_oneway(r):
    """Overture encodes OSM oneway=yes as 'denied when heading backward' (for all vehicles)."""
    for a in r.get('access_restrictions') or []:
        w = a.get('when') or {}
        if a.get('access_type') == 'denied' and w.get('heading') == 'backward' and not w.get('using') and not w.get('during') \
                and (not w.get('mode') or any(m in ('vehicle', 'motor_vehicle', 'car') for m in w['mode'])):
            return True
    return False


def building_attributes():
    """id -> {rs, rc, rm, rh, fc} from .cache/geo/buildings_attr.parquet (optional)."""
    path = os.path.join(SRC, 'buildings_attr.parquet')
    if not os.path.exists(path):
        return {}
    out = {}
    for r in pq.read_table(path, columns=['id', 'roof_shape', 'roof_color', 'roof_material', 'roof_height', 'facade_color']).to_pylist():
        a = {}
        if r['roof_shape'] in ROOF_SHAPE:
            a['rs'] = ROOF_SHAPE[r['roof_shape']]
        for key, col in (('rc', 'roof_color'), ('fc', 'facade_color')):
            c = (r[col] or '').strip().lstrip('#')
            if len(c) == 6 and all(ch in '0123456789abcdefABCDEF' for ch in c):
                a[key] = soften_colour(c)
        if r['roof_material'] in ('roof_tiles', 'tiles'):
            a['rm'] = 't'
        elif r['roof_material'] == 'metal':
            a['rm'] = 'm'
        if r['roof_height'] and 0.3 <= r['roof_height'] <= 15:
            a['rh'] = int(round(r['roof_height'] * 10))
        if a:
            out[r['id']] = a
    log('building attributes', len(out))
    return out


def soften_colour(c):
    """OSM colours are often pure web colours (#FF0000): pull them toward real paint."""
    v = np.array([int(c[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float64)
    named = {(255, 0, 0): (172, 62, 46), (0, 0, 255): (58, 98, 150), (0, 128, 0): (52, 104, 78), (255, 255, 255): (226, 224, 218),
             (119, 136, 153): (122, 130, 138)}
    t = named.get(tuple(int(x) for x in v))
    if t is None:
        g = v.mean()
        t = tuple(np.clip(g + (v - g) * 0.7, 0, 255) * 0.9)
    return '%02x%02x%02x' % tuple(int(round(x)) for x in t)


class RoofColourSampler:
    """Roof colour classes from the Sentinel-2 composite (s2_composite.py), approximate: a 20 m
    pixel mixes a roof with its surroundings, so the colour is snapped to a few roof paints."""
    PAINTS = {'red': '9e4330', 'orange': 'b0623a', 'brown': '7e5a40', 'blue': '3d6894', 'green': '3f6a58',
              'white': 'cfcdc6', 'grey': '8a8d91', 'dark': '55585e'}

    def __init__(self, world):
        p = os.path.join(ROOT, '.cache', 's2', 'composite.npy')
        self.ok = os.path.exists(p)
        if not self.ok:
            return
        self.img = np.load(p, mmap_mode='r')
        g = json.load(open(os.path.join(ROOT, '.cache', 's2', 'composite.json')))
        ox, oy = g['originUtm']
        self.col0 = (ox - g['utmWest']) / g['px']
        self.row0 = (g['utmNorth'] - oy) / g['px']
        self.px = g['px']
        self.haze = np.array([10.5, 19.0, 12.0])

    def colour(self, geom):
        if not self.ok or geom.area < 60:
            return None
        c = geom.centroid
        r = int(self.row0 + c.y / self.px)
        k = int(self.col0 + c.x / self.px)
        if not (0 <= r < self.img.shape[0] and 0 <= k < self.img.shape[1]) or self.img[r, k, 3] == 0:
            return None
        v = np.maximum(self.img[r, k, :3].astype(np.float64) - self.haze, 0) / 255.0
        mx, mn = v.max(), v.min()
        light = (mx + mn) / 2
        sat = (mx - mn) / (mx + 1e-6)
        if sat < 0.22:
            return self.PAINTS['white'] if light > 0.5 else self.PAINTS['grey'] if light > 0.22 else self.PAINTS['dark']
        h = (np.degrees(np.arctan2(np.sqrt(3) * (v[1] - v[2]), 2 * v[0] - v[1] - v[2])) + 360) % 360
        if h < 22 or h >= 330:
            return self.PAINTS['red']
        if h < 40:
            return self.PAINTS['orange']
        if h < 70:
            return self.PAINTS['brown']
        if h < 165:
            return None    # vegetation dominates the pixel: keep the generic palette
        if h < 260:
            return self.PAINTS['blue']
        return None

# ---------------------------------------------------------------------------
# Projection
# ---------------------------------------------------------------------------
class World:
    def __init__(self, lon0, lat0):
        e0, n0 = FWD.transform(lon0, lat0)
        self.e0, self.n0 = e0, n0
        self.lat0, self.lon0 = lat0, lon0

    def geom(self, g):
        """Project a lon/lat shapely geometry to world (x, z) where z = -north."""
        def f(coords):
            e, n = FWD.transform(coords[:, 0], coords[:, 1])
            return np.column_stack([np.asarray(e) - self.e0, -(np.asarray(n) - self.n0)])
        return shapely.transform(g, f)

    def pt(self, lon, lat):
        e, n = FWD.transform(lon, lat)
        return e - self.e0, -(n - self.n0)

    def latlon(self, x, z):
        lon, lat = INV.transform(np.asarray(x) + self.e0, -np.asarray(z) + self.n0)
        return lat, lon


def polys(g):
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    if isinstance(g, MultiPolygon):
        return list(g.geoms)
    if hasattr(g, 'geoms'):
        out = []
        for p in g.geoms:
            out += polys(p)
        return out
    return []


def lines(g):
    if g.is_empty:
        return []
    if isinstance(g, LineString):
        return [g]
    if hasattr(g, 'geoms'):
        out = []
        for p in g.geoms:
            out += lines(p)
        return out
    return []


def q(v):
    """Quantise metres to integer decimetres."""
    return int(round(v * 10))


def ring_local(coords, ox, oz):
    out = []
    for x, z in coords:
        out.append(q(x - ox))
        out.append(q(z - oz))
    return out


# ---------------------------------------------------------------------------
def main():
    t0 = time.time()
    div = read('div')
    origin = next(r for r in div if src_id(r)[1] == ORIGIN_OSM)
    og = wkb.loads(origin['geometry'])
    W = World(og.x, og.y)
    log('origin', name_of(origin), og.y, og.x)

    # --- Country and districts ------------------------------------------------
    areas = read('div_area')
    bn_land = None
    my_land = []
    districts = {}
    for r in areas:
        g = wkb.loads(r['geometry'])
        if r['country'] == 'BN' and r['subtype'] == 'country' and r['class'] == 'land':
            bn_land = g
        if r['country'] == 'MY' and r['subtype'] in ('country', 'region') and r['class'] == 'land':
            my_land.append(g)
        if r['country'] == 'BN' and r['subtype'] == 'region' and r['class'] == 'land':
            districts[DISTRICT_IDS[name_of(r)]] = (name_of(r), g, src_id(r)[1])
    assert bn_land is not None and len(districts) == 4
    bn_w = W.geom(bn_land).buffer(0)
    my_w = unary_union([W.geom(g).buffer(0) for g in my_land]) if my_land else Polygon()
    dist_w = {k: (n, W.geom(g).buffer(0), sid) for k, (n, g, sid) in districts.items()}
    keep_zone = bn_w.buffer(400).difference(my_w.buffer(-30) if not my_w.is_empty else Polygon())
    keep_prep = shapely.prepared.prep(keep_zone)
    log('country area km2', round(bn_w.area / 1e6, 1))

    minx, minz, maxx, maxz = bn_w.bounds
    cx0 = math.floor((minx - 1000) / CHUNK)
    cz0 = math.floor((minz - 1000) / CHUNK)
    cx1 = math.ceil((maxx + 1000) / CHUNK)
    cz1 = math.ceil((maxz + 1000) / CHUNK)
    NX = cx1 - cx0
    NZ = cz1 - cz0
    X0 = cx0 * CHUNK
    Z0 = cz0 * CHUNK
    log('chunk grid', NX, 'x', NZ)

    zone_for_chunks = bn_w.buffer(700)
    zone_prep = shapely.prepared.prep(zone_for_chunks)
    chunks = set()
    for i in range(NX):
        for j in range(NZ):
            b = box(X0 + i * CHUNK, Z0 + j * CHUNK, X0 + (i + 1) * CHUNK, Z0 + (j + 1) * CHUNK)
            if zone_prep.intersects(b):
                chunks.add((cx0 + i, cz0 + j))
    log('chunks', len(chunks))

    # --- Terrain --------------------------------------------------------------
    gx = NX * (HN - 1) + 1
    gz = NZ * (HN - 1) + 1
    xs = X0 + np.arange(gx) * HSTEP
    zs = Z0 + np.arange(gz) * HSTEP
    GX, GZ = np.meshgrid(xs, zs)
    lat, lon = W.latlon(GX.ravel(), GZ.ravel())
    lat = np.asarray(lat).reshape(GX.shape)
    lon = np.asarray(lon).reshape(GX.shape)
    del GX, GZ

    dem = np.zeros((7200, 7200), dtype=np.float32)  # lat 6..4 (rows), lon 114..116 (cols)
    for (la, lo, r0, c0) in [(4, 114, 3600, 0), (4, 115, 3600, 3600), (5, 114, 0, 0), (5, 115, 0, 3600)]:
        p = os.path.join(SRC, f'Copernicus_DSM_COG_10_N0{la}_00_E{lo}_00_DEM.tif')
        with rasterio.open(p) as d:
            dem[r0:r0 + 3600, c0:c0 + 3600] = d.read(1)
    dem[~np.isfinite(dem)] = 0
    # DSM -> approximate terrain: remove canopy/building spikes with a min filter, then smooth.
    dem = ndimage.grey_erosion(dem, size=(3, 3))
    dem = ndimage.gaussian_filter(dem, 1.0)
    # pixel-centre convention: tile origin is 0.5 px west/north of the integer degree
    rows = (6.0 + 0.5 / 3600 - lat) * 3600 - 0.5
    cols = (lon - (114.0 - 0.5 / 3600)) * 3600 - 0.5
    H = ndimage.map_coordinates(dem, [rows.ravel(), cols.ravel()], order=1, mode='nearest').reshape(lat.shape)
    del dem, rows, cols, lat, lon
    log('terrain sampled', H.shape, float(H.min()), float(H.max()))

    htrans = Affine(HSTEP, 0, X0 - HSTEP / 2, 0, HSTEP, Z0 - HSTEP / 2)
    land_mask = rfeatures.rasterize([(bn_w, 1)] + ([(my_w, 1)] if not my_w.is_empty else []), out_shape=H.shape,
                                    transform=htrans, fill=0, dtype='uint8').astype(bool)
    H = np.where(land_mask, np.maximum(H, 0.4), np.minimum(H, -3.0))

    # --- Water ------------------------------------------------------------------
    water_rows = read('water', ['subtype', 'class', 'names', 'geometry', 'sources'])
    water_geoms = []
    for r in water_rows:
        if r['subtype'] in ('ocean', 'physical', 'spring', 'human_made') or r['class'] in ('drain', 'ditch', 'stream'):
            continue
        g = wkb.loads(r['geometry'])
        if g.geom_type not in ('Polygon', 'MultiPolygon'):
            continue
        g = W.geom(g).buffer(0)
        if g.area < 400:
            continue
        if not keep_prep.intersects(g):
            continue
        water_geoms.append(g)
    water_union = unary_union(water_geoms).intersection(keep_zone) if water_geoms else Polygon()
    log('water polygons', len(water_geoms))

    chunk_water = defaultdict(list)  # (cx,cz) -> [(level, polygon)]
    if not water_union.is_empty:
        for (cx, cz) in chunks:
            b = box(cx * CHUNK, cz * CHUNK, (cx + 1) * CHUNK, (cz + 1) * CHUNK)
            piece = water_union.intersection(b)
            for p in polys(piece):
                if p.area < 200:
                    continue
                i, j = cx - cx0, cz - cz0
                r0, c0 = j * (HN - 1), i * (HN - 1)
                win = H[r0:r0 + HN, c0:c0 + HN]
                wtrans = Affine(HSTEP, 0, X0 + c0 * HSTEP - HSTEP / 2, 0, HSTEP, Z0 + r0 * HSTEP - HSTEP / 2)
                m = rfeatures.rasterize([(p, 1)], out_shape=win.shape, transform=wtrans, fill=0, dtype='uint8', all_touched=True).astype(bool)
                vals = win[m]
                level = float(np.percentile(vals, 10)) if vals.size else 0.0
                level = max(0.15, level) if level < 2.0 else level
                chunk_water[(cx, cz)].append((level, p))
                if vals.size:
                    win[m] = np.minimum(win[m], level - 1.6)
    log('water pieces', sum(len(v) for v in chunk_water.values()))

    # --- Land cover ---------------------------------------------------------------
    lx = NX * (LN - 1) + 1
    lz = NZ * (LN - 1) + 1
    ltrans = Affine(LSTEP, 0, X0 - LSTEP / 2, 0, LSTEP, Z0 - LSTEP / 2)
    Hs = H[::2, ::2]  # 62.5 m subsample of the height grid (shapes match: (gz-1)/2+1)
    assert Hs.shape == (lz, lx), (Hs.shape, lz, lx)
    LC = np.where(Hs > 12, LAND_CLASS['forest'], LAND_CLASS['grass']).astype(np.uint8)
    shapes = []
    def add(rows, mapping_fn):
        for r in rows:
            k = mapping_fn(r)
            if k is None:
                continue
            g = wkb.loads(r['geometry'])
            if g.geom_type not in ('Polygon', 'MultiPolygon'):
                continue
            shapes.append((W.geom(g).buffer(0), k))
    land = read('land', ['subtype', 'class', 'geometry'])
    landuse = read('landuse', ['subtype', 'class', 'geometry'])
    add(land, lambda r: {'forest': 'forest', 'tree': 'forest', 'shrub': 'grass', 'grass': 'grass', 'wetland': 'wetland', 'sand': 'sand'}.get(r['subtype']))
    def lu(r):
        s, c = r['subtype'], r['class']
        if s in ('residential', 'education', 'medical'):
            return 'residential'
        if s in ('developed', 'military', 'construction', 'transportation'):
            return 'urban'
        if s in ('park', 'recreation', 'golf', 'cemetery', 'managed', 'entertainment', 'pedestrian'):
            return 'grass'
        if s in ('agriculture', 'horticulture'):
            return 'farm'
        if s == 'protected':
            return None
        return None
    add(landuse, lu)
    order = ['forest', 'wetland', 'farm', 'grass', 'residential', 'urban', 'sand']
    for cls in order:
        sh = [(g, 1) for g, k in shapes if k == cls]
        if sh:
            m = rfeatures.rasterize(sh, out_shape=LC.shape, transform=ltrans, fill=0, dtype='uint8').astype(bool)
            LC[m] = LAND_CLASS[cls]
    LC[Hs < -0.5] = LAND_CLASS['water']
    # beaches: low land right next to the sea
    sea = Hs < -0.5
    near_sea = ndimage.binary_dilation(sea, iterations=1) & ~sea & (Hs < 3)
    LC[near_sea & (LC != LAND_CLASS['urban'])] = LAND_CLASS['sand']
    log('land cover done')

    # --- Buildings ------------------------------------------------------------------
    lm_building_ids = {osm for (_, _, layer, osm, _, model, _) in LANDMARKS if layer == 'buildings' and model}
    brows = read('buildings', ['id', 'geometry', 'names', 'height', 'num_floors', 'class', 'subtype', 'sources'])
    battr = building_attributes()
    roof_sat = RoofColourSampler(W)
    chunk_buildings = defaultdict(list)
    building_pts = []
    water_prep = shapely.prepared.prep(water_union) if not water_union.is_empty else None
    land_prep = shapely.prepared.prep(bn_w)
    rng = np.random.default_rng(42)
    geoms = shapely.from_wkb([r['geometry'] for r in brows])
    geoms_w = W.geom(geoms)
    nb = 0
    for r, g in zip(brows, geoms_w):
        ds, sid = src_id(r)
        if sid in lm_building_ids:
            continue
        if g.geom_type == 'MultiPolygon':
            g = max(g.geoms, key=lambda p: p.area)
        if g.geom_type != 'Polygon' or g.area < 12:
            continue
        c = g.centroid
        if not keep_prep.contains(c):
            continue
        cx, cz = math.floor(c.x / CHUNK), math.floor(c.y / CHUNK)
        if (cx, cz) not in chunks:
            continue
        g = g.simplify(0.4, preserve_topology=True)
        ext = list(g.exterior.coords)[:-1]
        if len(ext) < 3:
            continue
        cls = r.get('class') or r.get('subtype') or ''
        kind = BUILDING_KIND.get(cls, BUILDING_KIND.get(r.get('subtype') or '', 0))
        over_water = (water_prep is not None and water_prep.contains(c)) or not land_prep.contains(c)
        if r.get('height'):
            h = float(r['height'])
        elif r.get('num_floors'):
            h = float(r['num_floors']) * 3.3 + 0.8
        else:
            a = g.area
            if over_water:
                h = 4.2 + rng.random() * 1.2
            elif kind in (2, 6):
                h = 8 + min(10, a / 400) + rng.random() * 3
            elif kind == 3:
                h = 7 + rng.random() * 3
            elif kind == 4:
                h = 9 + rng.random() * 3
            elif kind == 5:
                h = 7 + rng.random() * 3
            else:
                h = (4.2 + rng.random() * 1.6) if a < 250 else (6.5 + rng.random() * 3)
        h = max(3.0, min(h, 180.0))
        if over_water:
            kind = 7
        ox, oz = cx * CHUNK, cz * CHUNK
        entry = [kind, q(h), ring_local(ext, ox, oz)]
        nm = name_of(r)
        if nm and ds == 'OpenStreetMap' and g.area > 300:
            entry.append(nm[:60])
        at = dict(battr.get(r.get('id'), {}))
        if 'rc' not in at and kind != 7:
            sc = roof_sat.colour(g)
            if sc:
                at['rc'] = sc
        if at:
            entry.append(at)
        chunk_buildings[(cx, cz)].append(entry)
        building_pts.append(c)
        nb += 1
    log('buildings kept', nb)

    # --- Roads --------------------------------------------------------------------------
    rrows = read('roads', ['subtype', 'class', 'names', 'road_flags', 'access_restrictions', 'geometry'])
    loop_lines = []
    chunk_roads = defaultdict(list)
    nr = 0

    def height_at(x, z):
        fx = (x - X0) / HSTEP
        fz = (z - Z0) / HSTEP
        i = int(np.clip(math.floor(fx), 0, gx - 2))
        j = int(np.clip(math.floor(fz), 0, gz - 2))
        tx, tz = fx - i, fz - j
        h00, h10, h01, h11 = H[j, i], H[j, i + 1], H[j + 1, i], H[j + 1, i + 1]
        return float((h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz)

    major_lines = []
    for r in rrows:
        if r['subtype'] != 'road' or r['class'] not in ROAD_STYLE:
            continue
        code, width = ROAD_STYLE[r['class']]
        oneway = is_oneway(r)
        if oneway and code <= 3:
            # one carriageway of a dual road: about two lanes, not the full road width
            width = max(7.0, width * 0.62)
        g = W.geom(wkb.loads(r['geometry']))
        if not keep_prep.intersects(g):
            continue
        g = g.intersection(keep_zone)
        if g.is_empty:
            continue
        nm = name_of(r)
        # bridge ranges (fractions along the original segment)
        ranges = []
        for f in (r.get('road_flags') or []):
            if 'is_bridge' in (f.get('values') or []):
                ranges.append(tuple(f['between']) if f.get('between') else (0.0, 1.0))
        for ln in lines(g):
            parts = []
            if ranges:
                L = ln.length
                cuts = sorted({0.0, 1.0, *[a for a, _ in ranges], *[b for _, b in ranges]})
                for a, b in zip(cuts[:-1], cuts[1:]):
                    if b - a < 1e-6:
                        continue
                    seg = substring(ln, a * L, b * L)
                    if seg.geom_type != 'LineString' or seg.length < 0.5:
                        continue
                    is_br = any(ra <= a + 1e-6 and b <= rb + 1e-6 for ra, rb in ranges)
                    parts.append((seg, is_br))
            else:
                parts.append((ln, False))
            for seg, is_br in parts:
                if code <= 4:
                    major_lines.append((code, seg))
                if code <= 6 and seg.length < 300:
                    loop_lines.append((seg, width))
                if is_br:
                    # Explicit deck heights: lerp between the terrain at both ends, plus clearance.
                    (x0, z0), (x1, z1) = seg.coords[0], seg.coords[-1]
                    h0 = max(height_at(x0, z0), 0.5)
                    h1 = max(height_at(x1, z1), 0.5)
                    L = seg.length
                    nseg = max(1, int(math.ceil(L / 150)))
                    for k in range(nseg):
                        piece = substring(seg, k * L / nseg, (k + 1) * L / nseg)
                        if piece.geom_type != 'LineString':
                            continue
                        pts = []
                        acc = k * L / nseg
                        prev = None
                        for (x, z) in piece.coords:
                            if prev is not None:
                                acc += math.hypot(x - prev[0], z - prev[1])
                            prev = (x, z)
                            t = min(1.0, acc / L) if L > 0 else 0
                            arch = 3.5 * math.sin(math.pi * t) * min(1.0, L / 300)
                            y = h0 + (h1 - h0) * t + 1.0 + arch
                            y = max(y, height_at(x, z) + 0.6)
                            pts.append((x, y, z))
                        mid = piece.interpolate(0.5, normalized=True)
                        cx, cz = math.floor(mid.x / CHUNK), math.floor(mid.y / CHUNK)
                        if (cx, cz) not in chunks:
                            continue
                        ox, oz = cx * CHUNK, cz * CHUNK
                        flat = []
                        for x, y, z in pts:
                            flat += [q(x - ox), q(y), q(z - oz)]
                        e = [code, 1 | (2 if oneway else 0), q(width), flat]
                        if nm:
                            e.append(nm[:50])
                        chunk_roads[(cx, cz)].append(e)
                        nr += 1
                    continue
                # Normal roads: clip to chunk boxes.
                bx0, bz0, bx1, bz1 = seg.bounds
                for cx in range(math.floor(bx0 / CHUNK), math.floor(bx1 / CHUNK) + 1):
                    for cz in range(math.floor(bz0 / CHUNK), math.floor(bz1 / CHUNK) + 1):
                        if (cx, cz) not in chunks:
                            continue
                        b = box(cx * CHUNK, cz * CHUNK, (cx + 1) * CHUNK, (cz + 1) * CHUNK)
                        clip = seg.intersection(b)
                        for piece in lines(clip):
                            if piece.length < 1:
                                continue
                            ox, oz = cx * CHUNK, cz * CHUNK
                            e = [code, 2 if oneway else 0, q(width), ring_local(piece.simplify(0.5).coords, ox, oz)]
                            if nm:
                                e.append(nm[:50])
                            chunk_roads[(cx, cz)].append(e)
                            nr += 1
    log('road pieces', nr)

    # Roundabouts: small, near-circular faces enclosed by road centre lines get a raised
    # grass island (OSM junction=roundabout is not carried by Overture, so detect by shape).
    chunk_islands = defaultdict(list)
    if loop_lines:
        merged = unary_union([ln for ln, _ in loop_lines])
        btree = shapely.STRtree(building_pts)
        width_tree = shapely.STRtree([ln for ln, _ in loop_lines])
        widths = [w for _, w in loop_lines]
        ni = 0
        for poly in shapely.get_parts(shapely.polygonize(shapely.get_parts(merged))):
            a = poly.area
            if not 80 < a < 15000:
                continue
            circ = 4 * math.pi * a / (poly.length ** 2)
            if circ < 0.82:
                continue
            if len(btree.query(poly, predicate='contains')):
                continue    # a block of houses, not a roundabout
            c = poly.centroid
            near = width_tree.query(poly.exterior)
            w = max((widths[i] for i in near), default=6.0)
            r_in = math.sqrt(a / math.pi) - w / 2 - 0.3
            if not 2.0 <= r_in <= 35.0:
                continue
            cx, cz = math.floor(c.x / CHUNK), math.floor(c.y / CHUNK)
            if (cx, cz) not in chunks:
                continue
            chunk_islands[(cx, cz)].append([q(c.x - cx * CHUNK), q(c.y - cz * CHUNK), q(r_in)])
            ni += 1
        log('roundabout islands', ni)

    # --- Landmarks ---------------------------------------------------------------------------
    layer_rows = {}
    def find(layer, osm):
        if layer not in layer_rows:
            cols = ['names', 'sources', 'geometry']
            layer_rows[layer] = read({'div': 'div', 'buildings': 'buildings', 'landuse': 'landuse', 'land': 'land', 'infra': 'infra', 'water': 'water'}[layer], cols)
        for r in layer_rows[layer]:
            if src_id(r)[1] == osm:
                return r
        return None

    def district_of(x, z):
        p = Point(x, z)
        best, bd = None, 1e18
        for k, (_, g, _) in dist_w.items():
            d = g.distance(p)
            if d < bd:
                best, bd = k, d
        return best

    town_points = {r_id: None for r_id in ()}
    landmarks = []
    for (lid, nm, layer, osm, kind, model, desc) in LANDMARKS:
        r = find(layer, osm)
        if r is None:
            log('WARNING landmark not found', lid, osm)
            continue
        g_ll = wkb.loads(r['geometry'])
        g = W.geom(g_ll)
        entry = {'id': lid, 'name': nm, 'kind': kind, 'status': 'verified',
                 'source': f'OpenStreetMap {osm} via Overture Maps {os.environ.get("OVERTURE_RELEASE", "2026-11-18.0")}',
                 'description': desc}
        if g.geom_type in ('Polygon', 'MultiPolygon'):
            poly = g if g.geom_type == 'Polygon' else max(g.geoms, key=lambda p: p.area)
            c = poly.representative_point() if not poly.contains(poly.centroid) else poly.centroid
            x, z = c.x, c.y
            radius = float(min(250, max(25, math.sqrt(poly.area) * 0.6)))
            if model:
                mrr = poly.minimum_rotated_rectangle
                pts = list(mrr.exterior.coords)[:4]
                e1 = (pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
                e2 = (pts[2][0] - pts[1][0], pts[2][1] - pts[1][1])
                l1, l2 = math.hypot(*e1), math.hypot(*e2)
                ang = math.atan2(e1[1], e1[0]) if l1 >= l2 else math.atan2(e2[1], e2[0])
                entry['footprint'] = [[round(px, 1), round(pz, 1)] for px, pz in list(poly.exterior.simplify(0.5).coords)[:-1]]
                entry['model'] = model
                entry['modelSize'] = [round(max(l1, l2), 1), round(min(l1, l2), 1)]
                entry['modelAngle'] = round(ang, 4)
        elif g.geom_type in ('LineString', 'MultiLineString'):
            ln = g if g.geom_type == 'LineString' else max(g.geoms, key=lambda l: l.length)
            # rivers: point on the line nearest to the closest town landmark; bridges: midpoint
            if kind == 'river':
                anchor = {'sungai-tutong': 'pekan-tutong', 'sungai-temburong': 'bangar'}.get(lid)
                ref = next((l for l in landmarks if l['id'] == anchor), None)
                c = ln.interpolate(ln.project(Point(ref['x'], ref['z']))) if ref else ln.interpolate(0.5, normalized=True)
            else:
                c = ln.interpolate(0.5, normalized=True)
            x, z = c.x, c.y
            radius = 120.0 if kind == 'bridge' else 80.0
        else:
            x, z = g.x, g.y
            radius = {'city': 220.0, 'town': 160.0, 'village': 150.0, 'district': 140.0}.get(kind, 60.0)
        la, lo = W.latlon(x, z)
        entry.update({'x': round(x, 1), 'z': round(z, 1), 'lat': round(float(la), 6), 'lon': round(float(lo), 6),
                      'radius': round(radius, 1), 'district': district_of(x, z), 'y': round(height_at(x, z), 1)})
        landmarks.append(entry)
    for (lid, nm, d) in UNVERIFIED:
        landmarks.append({'id': lid, 'name': nm, 'district': d, 'status': 'unverified', 'source': None,
                          'kind': 'unverified', 'description': 'Belum ada data geografi yang disahkan untuk lokasi ini.'})
    log('landmarks', sum(1 for l in landmarks if l['status'] == 'verified'), 'verified')

    # Spawn: on a walkable road ~70 m from the Omar Ali Saifuddien Mosque.
    mosque = next(l for l in landmarks if l['id'] == 'omar-ali-saifuddien-mosque')
    best = None
    mp = Point(mosque['x'], mosque['z'])
    for (cx, cz), items in chunk_roads.items():
        if abs(cx * CHUNK + 500 - mosque['x']) > 1500 or abs(cz * CHUNK + 500 - mosque['z']) > 1500:
            continue
        for e in items:
            if e[1] != 0 or e[0] not in (5, 6, 8, 9):
                continue
            c = e[3]
            for k in range(0, len(c), 2):
                x, z = c[k] / 10 + cx * CHUNK, c[k + 1] / 10 + cz * CHUNK
                d = math.hypot(x - mp.x, z - mp.y)
                if 60 < d < 140 and height_at(x, z) > 0.5:
                    score = abs(d - 80)
                    if best is None or score < best[0]:
                        best = (score, x, z)
    spawn = {'x': round(best[1], 1), 'z': round(best[2], 1), 'facing': round(math.atan2(mp.x - best[1], mp.y - best[2]), 3)}
    log('spawn', spawn)

    # --- Write chunks ---------------------------------------------------------------------------------
    cdir = os.path.join(OUT, 'chunks')
    if os.path.isdir(cdir):
        shutil.rmtree(cdir)
    os.makedirs(cdir, exist_ok=True)
    index = []
    total = 0
    for (cx, cz) in sorted(chunks):
        i, j = cx - cx0, cz - cz0
        hs = H[j * (HN - 1): j * (HN - 1) + HN, i * (HN - 1): i * (HN - 1) + HN]
        lc = LC[j * (LN - 1): j * (LN - 1) + LN, i * (LN - 1): i * (LN - 1) + LN]
        water = []
        for level, p in chunk_water.get((cx, cz), []):
            ox, oz = cx * CHUNK, cz * CHUNK
            p = p.simplify(1.0, preserve_topology=True)
            if p.is_empty or p.geom_type != 'Polygon':
                continue
            rings = [ring_local(list(p.exterior.coords)[:-1], ox, oz)] + [ring_local(list(h.coords)[:-1], ox, oz) for h in p.interiors]
            water.append([q(level), rings])
        data = {
            'v': SCHEMA, 'cx': cx, 'cz': cz, 'size': CHUNK,
            # heights in decimetres, delta-encoded along row-major order (first value absolute)
            'hn': HN, 'h': np.diff(np.round(hs.ravel() * 10).astype(np.int64), prepend=0).tolist(),
            'ln': LN, 'lc': lc.ravel().tolist(),
            'b': chunk_buildings.get((cx, cz), []),
            'r': chunk_roads.get((cx, cz), []),
            'w': water,
            **({'ri': chunk_islands[(cx, cz)]} if chunk_islands.get((cx, cz)) else {}),
        }
        s = json.dumps(data, separators=(',', ':'), ensure_ascii=False)
        with open(os.path.join(cdir, f'{cx}_{cz}.json'), 'w', encoding='utf-8') as f:
            f.write(s)
        total += len(s)
        land_frac = float((lc > 0).mean())
        flags = (1 if data['b'] else 0) | (2 if data['r'] else 0) | (4 if water else 0) | (8 if land_frac > 0 else 0)
        index.append([cx, cz, flags])
    log('wrote chunks', len(index), 'MB', round(total / 1e6, 1))

    # --- Overview map ------------------------------------------------------------------------------------
    def simp_poly(g, tol):
        out = []
        for p in polys(g.simplify(tol, preserve_topology=True)):
            if p.area < tol * tol * 4:
                continue
            out.append([[round(x), round(z)] for x, z in p.exterior.coords])
        return out
    overview = {
        'outline': simp_poly(bn_w, 60),
        'districts': [{'id': k, 'name': n, 'rings': simp_poly(g, 80)} for k, (n, g, _) in dist_w.items()],
        'roads': [],
        'water': simp_poly(water_union, 25) if not water_union.is_empty else [],
        'towns': [],
    }
    major = defaultdict(list)
    for code, seg in major_lines:
        major[code].append(seg)
    for code, segs in major.items():
        merged = shapely.line_merge(unary_union(segs))
        for ln in lines(merged):
            s = ln.simplify(15 if code <= 2 else 25)
            if s.length < 60:
                continue
            overview['roads'].append([code, [[round(x), round(z)] for x, z in s.coords]])
    for r in div:
        if r.get('country') != 'BN' or r['subtype'] != 'locality':
            continue
        g = wkb.loads(r['geometry'])
        x, z = W.pt(g.x, g.y)
        overview['towns'].append([name_of(r), round(x), round(z)])
    with open(os.path.join(OUT, 'metadata', 'overview.json'), 'w', encoding='utf-8') as f:
        json.dump(overview, f, separators=(',', ':'), ensure_ascii=False)

    # District polygons in world coords for gameplay (point-in-polygon), simplified 30 m.
    world = {
        'schema': SCHEMA,
        'generated': time.strftime('%Y-%m-%d'),
        'origin': {'lat': W.lat0, 'lon': W.lon0, 'utmZone': 50, 'source': f'OpenStreetMap {ORIGIN_OSM} (Bandar Seri Begawan)'},
        'chunkSize': CHUNK, 'heightSamples': HN, 'landSamples': LN,
        'bounds': {'minX': round(minx), 'minZ': round(minz), 'maxX': round(maxx), 'maxZ': round(maxz)},
        'chunks': index,
        'districts': [{'id': k, 'name': n, 'source': f'OpenStreetMap {sid}', 'rings': simp_poly(g, 30)} for k, (n, g, sid) in dist_w.items()],
        'landmarks': landmarks,
        'spawn': spawn,
        'attribution': [
            '© OpenStreetMap contributors (ODbL), via Overture Maps Foundation release 2026-11-18.0',
            'Building footprints also from Google Open Buildings (CC BY 4.0 / ODbL) and Microsoft ML Buildings (ODbL) via Overture Maps',
            'Elevation: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA',
            'District boundaries: OpenStreetMap; sub-district boundaries: geoBoundaries (CC BY 4.0)',
        ],
    }
    with open(os.path.join(OUT, 'metadata', 'world.json'), 'w', encoding='utf-8') as f:
        json.dump(world, f, separators=(',', ':'), ensure_ascii=False)
    log('done in', round(time.time() - t0), 's')


if __name__ == '__main__':
    sys.exit(main())
