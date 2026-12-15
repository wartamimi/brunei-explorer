# World data (Phases 3-5)

The playable Brunei is generated offline by `scripts/pipeline/` and shipped as static JSON
under `public/world/`. The browser never downloads raw datasets.

## Sources (pinned)

| Dataset | Used for | Licence / attribution |
| --- | --- | --- |
| Overture Maps release `2026-11-18.0` (divisions, transportation, base water/land/land_use/infrastructure, buildings) | Country + district borders, roads and bridges, rivers/sea, land cover, building footprints, landmark geometry | OSM-derived layers: © OpenStreetMap contributors, ODbL 1.0. Buildings also include Google Open Buildings (CC BY 4.0 / ODbL) and Microsoft ML Buildings (ODbL). |
| Copernicus DEM GLO-30 (AWS open data, tiles N04-N05 E114-E115) | Terrain heights | © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA |
| Sentinel-2 L2A, collection `sentinel-2-c1-l2a` (Element 84 Earth Search mirror on AWS Open Data), MGRS tiles 50N KK/KL/LK/LL and 49N HE/HF, 2024-2025 | Real ground colour (cloud-free median composite, 20 m) | Free and open Copernicus data: "Contains modified Copernicus Sentinel data 2024-2025" |

Why Overture instead of the OSM API: the build environment cannot reach openstreetmap.org,
Overpass or Geofabrik. Overture's OSM-derived records keep the original OSM element id
(e.g. `w45840473`), so every landmark in `world.json` still cites its OSM source.
Overture *places* (Meta/Microsoft POIs) are **not** used for coordinates.

Building counts in the Overture extract for Brunei: Google Open Buildings 119,584,
Microsoft ML 102,214, OpenStreetMap 82,793. After clipping to Brunei land: 194,296.

## Rebuild

```bash
pip install -r scripts/pipeline/requirements.txt
bash scripts/pipeline/fetch_all.sh        # downloads into .cache/geo (not committed)
python3 scripts/pipeline/build_world.py   # writes public/world/
# satellite ground colour (after build_world, which rewrites world.json):
python3 scripts/pipeline/s2_scenes.py     # list scenes + cloud cover -> .cache/s2/scenes.json
python3 scripts/pipeline/s2_composite.py  # cloud-masked median (SCL) of the clearest 12 scenes per tile
python3 scripts/pipeline/s2_tiles.py      # public/world/sat/<cx>_<cz>.webp + world.json flag 16
# tree cover (also after build_world, which rewrites the chunks):
python3 scripts/pipeline/wc_fetch.py      # ESA WorldCover 10 m -> .cache/wc
python3 scripts/pipeline/wc_chunks.py     # chunk field "tc"
```

Order matters: `s2_composite.py` and `fetch_overture.py ... buildings_attr` before `build_world.py`
(it reads roof attributes and samples roof colours from the composite), then `s2_tiles.py` and
`wc_chunks.py`, which patch the files `build_world.py` writes.
`buildings_attr.parquet` comes from `fetch_overture.py buildings building .cache/geo/buildings_attr.parquet 114.0 4.0 115.4 5.1 id,height,num_floors,min_height,min_floor,roof_shape,roof_height,roof_direction,roof_orientation,roof_color,roof_material,facade_color,facade_material,is_underground,has_parts,sources`.

The composite uses the scene classification layer (SCL) to keep only vegetation, bare soil,
water and unclassified pixels, then takes a per-pixel median. Pixels cloudy in every scene
are filled from coarser levels. Zone 49 tiles are warped onto the zone 50 grid.
No Google Maps / Google Earth imagery is used anywhere.

## Coordinate system

UTM zone 50N (EPSG:32650), origin at OSM node `n1699083598` (Bandar Seri Begawan,
4.8895453 N, 114.9417574 E). World axes: +X east, -Z north, +Y up, metres.

## Output format

- `metadata/world.json`: origin, chunk size (1000 m), chunk index `[cx, cz, flags]`
  (flags: 1 buildings, 2 roads, 4 water, 8 land, 16 satellite image), district rings, landmarks, spawn,
  attribution, and a `satellite` block.
- `sat/<cx>_<cz>.webp`: 64x64 Sentinel-2 colour per land chunk (15.6 m per pixel, row 0 = north edge).
  `SatelliteLayer` streams them into one toroidal 1024x1024 texture (slot = chunk mod 16) that the
  terrain shader samples by world position; the synthesised ground layers add close-range detail.
- `metadata/overview.json`: simplified outline, districts, major roads, water, town names (map/minimap).
- `chunks/<cx>_<cz>.json` (6,785 files, about 41.6 MB raw / 14.6 MB gzip in total, loaded on demand):
  33x33 heights (delta-encoded decimetres), 17x17 land cover, buildings `[kind, heightDm, ringDm, name?]`,
  roads `[class, flags (1 bridge, 2 one-way), widthDm, coords, name?]` (bridges carry explicit deck heights),
  water `[levelDm, rings]`, optional building attributes `{rs, rc, rm, rh, fc}` after the name,
  optional `tc` tree cover (25x25 cells) and `ri` roundabout islands `[xDm, zDm, rDm]`. Coordinates are integer decimetres relative to the chunk origin.

## What is verified and what is approximated

| Item | Status |
| --- | --- |
| Landmark positions (31) | **Verified**: OSM element id recorded per landmark in `world.json` |
| Serasa Beach, Batang Duri, Ulu Temburong National Park | **Unverified**: no matching OSM element found; not placed in the world or on the map |
| Building footprints | From data (OSM / ML footprints) |
| Building heights | OSM `height`/`building:levels` where present; otherwise a **heuristic** from footprint area and type |
| Roof shape / colour | OSM `roof:shape`, `roof:colour`, `roof:material` where tagged (only ~30 buildings inside Brunei); otherwise colour **classified from the Sentinel-2 pixel** at the building (approximate, a 20 m pixel mixes roof and surroundings) and a hip roof **assumed** for house-sized rectangular footprints |
| Ground colour | Sentinel-2 composite, 20 m; building footprints filled from their surroundings |
| Trees | Placement follows ESA WorldCover 2021 tree cover per 40 m cell; individual trees are random within the cell |
| One-way roads | Overture access restriction "denied heading backward" (OSM `oneway=yes`); one-way major roads drawn about two lanes wide |
| Roundabouts | **Detected by shape** (small near-circular faces between roads with no buildings inside); not from an OSM tag |
| Terrain | Copernicus DSM smoothed with a minimum filter to remove tree canopy; still approximate in forest |
| Landmark 3D models (Omar Ali Saifuddien, Jame' Asr, Istana Nurul Iman, Royal Regalia Museum) | **Procedural approximations** placed on the verified footprint and orientation; not survey or photogrammetry models |
| Other landmarks (Kampong Ayer, Yayasan, Gadong, beaches, towns, ...) | Rendered from the generic data (footprints, stilt houses, boardwalks, roads); marked by discovery points |
| Kampong Ayer | Stilt houses (buildings over water) and boardwalks (footway bridges) come from the data |

## Runtime

`ChunkManager` streams chunks in a Web Worker (fetch + geometry build), with three LOD rings
per quality preset, at most one chunk uploaded per frame, LRU cache in the worker, and
exponential backoff retry on failed requests. Collision (building prisms, bridge/boardwalk
decks, water polygons) exists only for LOD 0 chunks around the player.
