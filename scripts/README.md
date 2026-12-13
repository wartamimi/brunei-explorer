# scripts/

World build pipeline (spec section 11). Planned for Phase 3/4, not implemented yet:

| Script | Purpose | Phase |
| --- | --- | --- |
| `import-osm.ts` | Download/parse OpenStreetMap extracts for Brunei (ODbL), record source + date | 3 |
| `build-world.ts` | Terrain from DEM, roads, building footprints -> meshes | 3 |
| `generate-chunks.ts` | Split world into versioned chunk GLBs + metadata | 4 |
| `validate-assets.ts` | Check asset manifest, licences, sizes, KTX2/Draco | 3 |
