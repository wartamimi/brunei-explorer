# Extract one Overture Maps theme/type for a bbox from the public S3 bucket (no credentials).
# Usage: python3 fetch_overture.py <theme> <type> <out.parquet> xmin ymin xmax ymax [columns]
# Overture data licences: ODbL for OSM-derived layers (buildings, transportation, base), CDLA-Permissive-2.0 for others.
RELEASE = '2026-11-18.0'
import pyarrow.fs as pafs, pyarrow.dataset as ds, pyarrow.parquet as pq, os, sys, time
theme, typ, out = sys.argv[1], sys.argv[2], sys.argv[3]
xmin, ymin, xmax, ymax = map(float, sys.argv[4:8])
cols = sys.argv[8].split(',') if len(sys.argv) > 8 else None
fs = pafs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'))
path = f'overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={typ}/'
d = ds.dataset(path, filesystem=fs, format='parquet')
f = (ds.field('bbox', 'xmin') < xmax) & (ds.field('bbox', 'xmax') > xmin) & (ds.field('bbox', 'ymin') < ymax) & (ds.field('bbox', 'ymax') > ymin)
t0 = time.time()
tbl = d.to_table(filter=f, columns=cols)
pq.write_table(tbl, out)
print(theme, typ, tbl.num_rows, 'rows', round(time.time() - t0), 's', file=sys.stderr)
