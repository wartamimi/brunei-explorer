# Asset and dataset register

Every asset or dataset that ships must be listed here **and** in `public/assets/manifest.json`
(machine-readable) with source, licence and date.

## Current assets (v0.6.2)

No external image, model or sound files are used. Visuals and audio are generated in code;
the only external inputs are the open geographic datasets listed under "Geographic data".

| Item | Where | Type | Licence |
| --- | --- | --- | --- |
| Player character | `src/player/Player.ts` | Procedural primitives (placeholder) | Project original |
| Test-sandbox textures (grass, asphalt, paving, facade, roof, wood) | `src/world/ProceduralTextures.ts` | Canvas-generated (placeholder) | Project original |
| Palm trees | `src/world/TestEnvironment.ts` | Procedural instanced mesh (placeholder) | Project original |
| Broadleaf trees (lumpy multi-blob crowns, wind sway in shader), street lamps | `src/world/VegetationModels.ts`, `src/world/WorldShaders.ts` | Procedural instanced mesh (placeholder) | Project original |
| Landmark models (Omar Ali Saifuddien, Jame' Asr, Istana Nurul Iman, Royal Regalia) | `src/world/LandmarkModels.ts` | Procedural approximation on verified OSM footprint (arcades, minarets, domes and finials hand-built from general public knowledge; not surveyed, no photo or Google data used; placeholder for authored models) | Project original |
| Pedestrians | `src/npc/NPCManager.ts` | Instanced primitives (placeholder) | Project original |
| World textures: 5 ground layers (grass, forest floor, sand, urban ground, rock), 7 facade styles (plaster, shophouse, glass curtain wall, apartment, timber stilt house, metal cladding, civic arches), 4 roof types (corrugated metal, clay tile, concrete, rusty zinc), asphalt, paving, concrete, boardwalk, water ripples, cloud noise | `src/world/TextureSynth.ts` (pixels), `src/world/WorldTextures.ts` (GPU) | Synthesised in code at start-up (tileable fBm noise) | Project original |
| World shading: terrain splatting, facade styles + lit windows, roofs, water, wet surfaces, tree wind | `src/world/WorldShaders.ts` | three.js material shader patches | Project original |
| Ambient audio (rain, wind, insects) | `src/environment/AudioEnvironment.ts` | WebAudio synthesis | Project original |
| Sky (gradient, sun, procedural clouds) + environment reflections | `src/environment/SkyDome.ts`, `LightingManager.ts` (three.js `PMREMGenerator`) | Shader | Project original / MIT (three.js) |
| App icon | `public/icons/icon.svg` | Vector | Project original |

## Placeholder replacement procedures

### Player character
1. Obtain a rigged humanoid GLB that is original or CC0/compatible licence (e.g. made in
   Blender, or a CC0 pack such as Quaternius); target < 15k triangles, 1 material, 1024 px
   texture, animations: Idle, Walk, Run, Jump, Fall, Land.
2. Optimise: `gltf-transform optimize in.glb out.glb --texture-compress ktx2` (Draco or meshopt).
3. Put it at `public/assets/models/player.glb` and register in `public/assets/manifest.json`:
   `"player": { "path": "assets/models/player.glb", "licence": "...", "source": "..." }`.
4. `Game.tryLoadCharacterModel` already loads it and falls back to the procedural rig if it
   fails. Replace `CharacterAnimator` with an `AnimationMixer` driver keyed on `MotionState`.
5. Add a row to the table above.

### Textures
The world textures are synthesised (TextureSynth), so no image licences apply. To use
photographic CC0 textures instead (e.g. ambientCG, Poly Haven), keep the same layer order and
tile sizes (ground 8 m, facade 1 bay x 2 floors with the alpha material mask, roof 4 m), ship
them as KTX2 (Basis) and record them here with URL + licence. Those hosts were not reachable
from the build container when v0.6.1 was made.

## Geographic data (v0.6.0)
Full details, processing and verification status: [WORLD_DATA.md](WORLD_DATA.md).
Attribution is shown in-game at the bottom of the map screen (from `world.json`).

| Dataset | Provider / URL | Licence | Retrieved | Area |
| --- | --- | --- | --- | --- |
| Overture Maps `2026-11-18.0` (OSM-derived layers) | s3://overturemaps-us-west-2/release/2026-11-18.0 | ODbL 1.0 (© OpenStreetMap contributors) | 2026-12-13 | Brunei bbox 114.0-115.4 E, 4.0-5.1 N |
| Overture buildings: Google Open Buildings, Microsoft ML Buildings | same release | CC BY 4.0 / ODbL; ODbL | 2026-12-13 | same |
| Copernicus DEM GLO-30 | https://copernicus-dem-30m.s3.amazonaws.com | Copernicus DEM licence (free, attribution: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA) | 2026-12-13 | N04-N05, E114-E115 |
| Sentinel-2 L2A (collection sentinel-2-c1-l2a) | https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com | Copernicus Sentinel data, free and open (attribution: contains modified Copernicus Sentinel data 2024-2025) | 2026-12-14 | MGRS 50N KK/KL/LK/LL, 49N HE/HF; cloud-free median, 20 m |
| ESA WorldCover 10 m v200 (2021) | https://esa-worldcover.s3.eu-central-1.amazonaws.com | CC BY 4.0 (© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium) | 2026-12-14 | tile N03E114 |

### Replacing a procedural landmark model
1. Author an original model (or licence one) at real scale, origin at footprint centre, long axis on +X.
2. Export GLB (< 40k triangles for mobile), add to `public/assets/models/` and `public/assets/manifest.json`.
3. Load it in `WorldManager.buildLandmarks` instead of `buildLandmarkModel` (keep the procedural one as fallback).
