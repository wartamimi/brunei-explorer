#!/usr/bin/env bash
# Downloads Copernicus DEM GLO-30 tiles covering Brunei from the AWS Open Data registry.
# Licence: Copernicus DEM (free and open, attribution required). See docs/ASSETS.md.
set -euo pipefail
OUT=${1:-.cache/geo}
mkdir -p "$OUT"
for t in N04_00_E114 N04_00_E115 N05_00_E114 N05_00_E115; do
  f="Copernicus_DSM_COG_10_${t}_00_DEM"
  [ -f "$OUT/$f.tif" ] || curl -sSf -o "$OUT/$f.tif" "https://copernicus-dem-30m.s3.amazonaws.com/$f/$f.tif"
done
echo "DEM tiles in $OUT"
