# Asset and dataset register

Every asset or dataset that ships must be listed here **and** in `public/assets/manifest.json`
(machine-readable) with source, licence and date.

## Current assets (v0.6.0)

No external image, model or sound files are used. Visuals and audio are generated in code;
the only external inputs are the open geographic datasets listed under "Geographic data".

| Item | Where | Type | Licence |
| --- | --- | --- | --- |
| Player character | `src/player/Player.ts` | Procedural primitives (placeholder) | Project original |
| Grass, asphalt, paving, facade, roof, wood textures | `src/world/ProceduralTextures.ts` | Canvas-generated (placeholder) | Project original |
| Palm trees | `src/world/TestEnvironment.ts` | Procedural instanced mesh (placeholder) | Project original |
| Broadleaf trees, street lamps | `src/world/VegetationModels.ts` | Procedural instanced mesh (placeholder) | Project original |
| Landmark models (Omar Ali Saifuddien, Jame' Asr, Istana Nurul Iman, Royal Regalia) | `src/world/LandmarkModels.ts` | Procedural approximation on verified OSM footprint (placeholder for authored models) | Project original |
| Pedestrians | `src/npc/NPCManager.ts` | Instanced primitives (placeholder) | Project original |
| Facade, window glow, concrete, asphalt, ground detail, water normal textures | `src/world/ProceduralTextures.ts` | Canvas-generated | Project original |
| Ambient audio (rain, wind, insects) | `src/environment/AudioEnvironment.ts` | WebAudio synthesis | Project original |
| Sky | three.js `Sky` example (Preetham model) | Shader | MIT (three.js) |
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
Replace canvas textures with KTX2 (Basis) textures from CC0 sources (e.g. ambientCG,
Poly Haven), recorded here with URL + licence.

## Geographic data (v0.6.0)
Full details, processing and verification status: [WORLD_DATA.md](WORLD_DATA.md).
Attribution is shown in-game at the bottom of the map screen (from `world.json`).

| Dataset | Provider / URL | Licence | Retrieved | Area |
| --- | --- | --- | --- | --- |
| Overture Maps `2026-11-18.0` (OSM-derived layers) | s3://overturemaps-us-west-2/release/2026-11-18.0 | ODbL 1.0 (© OpenStreetMap contributors) | 2026-12-13 | Brunei bbox 114.0-115.4 E, 4.0-5.1 N |
| Overture buildings: Google Open Buildings, Microsoft ML Buildings | same release | CC BY 4.0 / ODbL; ODbL | 2026-12-13 | same |
| Copernicus DEM GLO-30 | https://copernicus-dem-30m.s3.amazonaws.com | Copernicus DEM licence (free, attribution: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA) | 2026-12-13 | N04-N05, E114-E115 |

### Replacing a procedural landmark model
1. Author an original model (or licence one) at real scale, origin at footprint centre, long axis on +X.
2. Export GLB (< 40k triangles for mobile), add to `public/assets/models/` and `public/assets/manifest.json`.
3. Load it in `WorldManager.buildLandmarks` instead of `buildLandmarkModel` (keep the procedural one as fallback).
