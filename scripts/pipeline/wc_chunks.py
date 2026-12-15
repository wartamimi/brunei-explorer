"""Add a tree-cover grid from ESA WorldCover to every land chunk (run after build_world.py).

Input : .cache/wc/worldcover.npy + worldcover.json (wc_fetch.py), public/world/chunks/*.json
Output: chunk field "tc": TC*TC characters, row-major (z rows from the north edge, x columns),
        one per 40 m cell:  '0'..'9' = tree cover 0..90 %+ (WorldCover tree, shrub counts half),
        'a'..'j' = the same for mangrove-dominated cells.
Licence: ESA WorldCover 10 m 2021 v200, CC BY 4.0.
"""
import json, os, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CH = os.path.join(ROOT, 'public', 'world', 'chunks')
WORLD = os.path.join(ROOT, 'public', 'world', 'metadata', 'world.json')
TC = 25                       # 25 x 25 cells of 40 m
ATTRIB = 'Tree cover: © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0)'

wc = np.load(os.path.join(ROOT, '.cache', 'wc', 'worldcover.npy'))
g = json.load(open(os.path.join(ROOT, '.cache', 'wc', 'worldcover.json')))
ox, oy = g['originUtm']; px = g['px']
tree = (wc == 10).astype(np.float32) + 0.5 * (wc == 20)
mang = (wc == 95).astype(np.float32)
world = json.load(open(WORLD))
k = 1000.0 / px / TC          # source pixels per cell (4)
done = 0
for cx, cz, flags in world['chunks']:
    if not flags & 8:
        continue
    p = os.path.join(CH, f'{cx}_{cz}.json')
    col0 = (ox + cx * 1000.0 - g['utmWest']) / px
    row0 = (g['utmNorth'] - (oy - cz * 1000.0)) / px
    r0 = int(round(row0)); c0 = int(round(col0)); n = int(round(TC * k))
    if r0 < 0 or c0 < 0 or r0 + n > wc.shape[0] or c0 + n > wc.shape[1]:
        continue
    t = tree[r0:r0 + n, c0:c0 + n].reshape(TC, int(k), TC, int(k)).mean(axis=(1, 3))
    m = mang[r0:r0 + n, c0:c0 + n].reshape(TC, int(k), TC, int(k)).mean(axis=(1, 3))
    cover = np.minimum(t + m, 1.0)
    lvl = np.clip(np.round(cover * 9), 0, 9).astype(int)
    s = ''.join(chr((97 if mm > tt else 48) + v) for v, tt, mm in zip(lvl.ravel(), t.ravel(), m.ravel()))
    with open(p, encoding='utf-8') as f:
        d = json.load(f)
    d['tc'] = s
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(d, f, separators=(',', ':'), ensure_ascii=False)
    done += 1
world['treeCover'] = {'cells': TC, 'source': 'ESA WorldCover 10 m 2021 v200'}
world['attribution'] = [a for a in world['attribution'] if not a.startswith('Tree cover')] + [ATTRIB]
with open(WORLD, 'w', encoding='utf-8') as f:
    json.dump(world, f, separators=(',', ':'), ensure_ascii=False)
print(done, 'chunks with tree cover', file=sys.stderr)
