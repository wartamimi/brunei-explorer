"""List Sentinel-2 L2A scenes for the Brunei MGRS tiles with their cloud cover.

Source: Element 84 Earth Search mirror of Copernicus Sentinel-2 L2A (COG) on AWS Open Data,
bucket e84-earth-search-sentinel-data, collection sentinel-2-c1-l2a.
Output: .cache/s2/scenes.json  [{tile, id, prefix, cloud, nodata}]
"""
import json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

BUCKET = "https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com"
# MGRS tiles over Brunei (zone 50; the far west of Belait lies in zone 49 tiles HE/HF)
TILES = ["50NKK", "50NKL", "50NLK", "50NLL", "49NHE", "49NHF"]
YEARS = [2024, 2025]

def ls(prefix):
    out, token = [], None
    while True:
        url = f"{BUCKET}/?list-type=2&delimiter=/&prefix={prefix}" + (f"&continuation-token={urllib.parse.quote(token)}" if token else "")
        x = urllib.request.urlopen(url, timeout=60).read().decode()
        out += re.findall(r"<Prefix>([^<]+)</Prefix>", x)[1:] if "<CommonPrefixes>" in x else []
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", x)
        if not m: return out
        token = m.group(1)

import urllib.parse
scenes = []
for t in TILES:
    for y in YEARS:
        for month in ls(f"sentinel-2-c1-l2a/{t[:2]}/{t[2]}/{t[3:]}/{y}/"):
            for s in ls(month):
                scenes.append({"tile": t, "prefix": s.rstrip("/"), "id": s.rstrip("/").split("/")[-1]})
print(len(scenes), "scenes", file=sys.stderr)

def meta(s):
    try:
        d = json.load(urllib.request.urlopen(f"{BUCKET}/{s['prefix']}/{s['id']}.json", timeout=60))
        s["cloud"] = d["properties"].get("eo:cloud_cover", 100)
        s["nodata"] = d["properties"].get("s2:nodata_pixel_percentage", 100)
    except Exception as e:
        s["cloud"], s["nodata"] = 100, 100
    return s

with ThreadPoolExecutor(16) as ex:
    scenes = list(ex.map(meta, scenes))
json.dump(scenes, open(".cache/s2/scenes.json", "w"), indent=0)
for t in TILES:
    best = sorted([s for s in scenes if s["tile"] == t and s["nodata"] < 50], key=lambda s: s["cloud"])[:8]
    print(t, [(s["id"][11:19], round(s["cloud"], 1)) for s in best])
