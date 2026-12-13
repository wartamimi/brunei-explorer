# Asset and dataset register

Every asset or dataset that ships must be listed here **and** in `public/assets/manifest.json`
(machine-readable) with source, licence and date.

## Current assets (v0.1.0)

No external assets or datasets are used. Everything is generated in code:

| Item | Where | Type | Licence |
| --- | --- | --- | --- |
| Player character | `src/player/Player.ts` | Procedural primitives (placeholder) | Project original |
| Grass, asphalt, paving, facade, roof, wood textures | `src/world/ProceduralTextures.ts` | Canvas-generated (placeholder) | Project original |
| Palm trees | `src/world/TestEnvironment.ts` | Procedural instanced mesh (placeholder) | Project original |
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

## Geographic data (Phase 3+)
Record per dataset: name, provider, URL, licence, retrieval date, area, processing steps.
- OpenStreetMap: ODbL 1.0, attribution "© OpenStreetMap contributors" must be shown in-game.
- Elevation: Copernicus DEM GLO-30 (check current licence terms and attribution text before use).
