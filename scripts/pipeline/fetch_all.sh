#!/usr/bin/env bash
# Fetch every source dataset for Brunei into .cache/geo (not committed).
# Overture Maps release is pinned for reproducibility.
set -euo pipefail
OUT=.cache/geo
mkdir -p "$OUT"
BBOX="114.0 4.0 115.4 5.1"
P="python3 scripts/pipeline/fetch_overture.py"
$P divisions division_area "$OUT/div_area.parquet" 113.9 3.9 115.5 5.2
$P divisions division "$OUT/div.parquet" 113.9 3.9 115.5 5.2
$P transportation segment "$OUT/roads.parquet" $BBOX
$P base water "$OUT/water.parquet" $BBOX
$P base land_use "$OUT/landuse.parquet" $BBOX
$P base land "$OUT/land.parquet" $BBOX
$P base infrastructure "$OUT/infra.parquet" $BBOX
$P buildings building "$OUT/buildings.parquet" $BBOX id,geometry,names,height,num_floors,class,subtype,sources,bbox
bash scripts/pipeline/fetch_dem.sh "$OUT"
