# World data (Phases 3-5)

The playable Brunei is generated offline by `scripts/pipeline/` and shipped as static JSON
under `public/world/`. The browser never downloads raw datasets.

## Sources (pinned)

| Dataset | Used for | Licence / attribution |
| --- | --- | --- |
| Overture Maps release `2026-11-18.0` (divisions, transportation, base water/land/land_use/infrastructure, buildings) | Country + district borders, roads and bridges, rivers/sea, land cover, building footprints, landmark geometry | OSM-derived layers: © OpenStreetMap contributors, ODbL 1.0. Buildings also include Google Open Buildings (CC BY 4.0 / ODbL) and Microsoft ML Buildings (ODbL). |
| Copernicus DEM GLO-30 (AWS open data, tiles N04-N05 E114-E115) | Terrain heights | © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA |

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
```

## Coordinate system

UTM zone 50N (EPSG:32650), origin at OSM node `n1699083598` (Bandar Seri Begawan,
4.8895453 N, 114.9417574 E). World axes: +X east, -Z north, +Y up, metres.

## Output format

- `metadata/world.json`: origin, chunk size (1000 m), chunk index `[cx, cz, flags]`
  (flags: 1 buildings, 2 roads, 4 water, 8 land), district rings, landmarks, spawn, attribution.
- `metadata/overview.json`: simplified outline, districts, major roads, water, town names (map/minimap).
- `chunks/<cx>_<cz>.json` (6,785 files, about 41.6 MB raw / 14.6 MB gzip in total, loaded on demand):
  33x33 heights (delta-encoded decimetres), 17x17 land cover, buildings `[kind, heightDm, ringDm, name?]`,
  roads `[class, isBridge, widthDm, coords, name?]` (bridges carry explicit deck heights),
  water `[levelDm, rings]`. Coordinates are integer decimetres relative to the chunk origin.

## What is verified and what is approximated

| Item | Status |
| --- | --- |
| Landmark positions (31) | **Verified**: OSM element id recorded per landmark in `world.json` |
| Serasa Beach, Batang Duri, Ulu Temburong National Park | **Unverified**: no matching OSM element found; not placed in the world or on the map |
| Building footprints | From data (OSM / ML footprints) |
| Building heights | OSM `height`/`building:levels` where present; otherwise a **heuristic** from footprint area and type |
| Terrain | Copernicus DSM smoothed with a minimum filter to remove tree canopy; still approximate in forest |
| Landmark 3D models (Omar Ali Saifuddien, Jame' Asr, Istana Nurul Iman, Royal Regalia Museum) | **Procedural approximations** placed on the verified footprint and orientation; not survey or photogrammetry models |
| Other landmarks (Kampong Ayer, Yayasan, Gadong, beaches, towns, ...) | Rendered from the generic data (footprints, stilt houses, boardwalks, roads); marked by discovery points |
| Kampong Ayer | Stilt houses (buildings over water) and boardwalks (footway bridges) come from the data |

## Runtime

`ChunkManager` streams chunks in a Web Worker (fetch + geometry build), with three LOD rings
per quality preset, at most one chunk uploaded per frame, LRU cache in the worker, and
exponential backoff retry on failed requests. Collision (building prisms, bridge/boardwalk
decks, water polygons) exists only for LOD 0 chunks around the player.
