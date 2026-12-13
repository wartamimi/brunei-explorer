# Technical implementation plan

## 1. Environment (inspected 2026-12-13)
Node 22, npm 10, Three.js 0.187, Vite 8, TypeScript 5.9 (strict), Vitest 5, Playwright 1.66.
Headless Chrome with SwiftShader for browser tests (software WebGL 2, no GPU).
No physical Android device is available to the build agent: device testing is done by the owner.

## 2. Architecture

```
main.ts -> Game (state machine: menu -> loading -> playing <-> paused, error)
  ├─ Renderer            WebGLRenderer, tone mapping, pixel-ratio cap x dynamic scale
  ├─ SceneManager        scene, camera, LightingManager, active environment
  ├─ GameLoop            rAF, preUpdate (input) -> fixed 60 Hz physics steps -> frame (render)
  ├─ InputManager        merges InputSources -> one InputState per frame
  │    ├─ MobileControls  (touch)      ├─ KeyboardMouseInput (desktop/dev)   └─ gamepad (later)
  ├─ PlayerController    kinematic cylinder vs CollisionWorld (terrain fn, AABBs, ramps)
  ├─ ThirdPersonCamera   orbit + damping + ray-vs-AABB collision
  ├─ Player/CharacterAnimator  rig + motion-state driven pose blending
  ├─ InteractionManager  proximity -> INTERACT prompt
  ├─ PerformanceMonitor  rolling FPS -> render scale
  ├─ QualityManager      presets + capability heuristic
  ├─ AssetManager        GLTF loading, cache, retry, manifest, error -> fallback
  └─ SaveManager         IndexedDB, schema version, sanitise/migrate
```

Key decisions:
- **Custom kinematic controller instead of Rapier** for now: zero dependency, tiny, allocation
  free, deterministic and unit-testable. Revisit Rapier (WASM) in Phase 4/7 when we need
  triangle-mesh collision for imported buildings and vehicle physics, after measuring its
  cost on a mid-range Android phone.
- **Fixed-step physics** (60 Hz, max 5 sub-steps) so movement is frame-rate independent on
  30 FPS phones; edge inputs (jump) are latched until the next physics step.
- **Procedural placeholder character and textures**: milestone 1 needs zero binary assets,
  so the loading path, error handling and performance can be validated first. Replacement
  procedure is in `docs/ASSETS.md`.
- **Static geometry merged per material** (one draw call per material) and **instanced
  vegetation** to keep draw calls low (~40 on the test map).
- **Geographic core ready early**: UTM 50N (Krüger 6th order) verified to < 1 mm against PROJ,
  so Phase 3 data import can start on a tested foundation.
- **Render resolution capped** by preset (1.0 / 1.5 / 2.0 DPR) and scaled down to 60-80 %
  automatically when FPS stays below target.

## 3. Milestone 1 scope (this delivery)
Phases 1 + 2 of the roadmap: foundation and player prototype in a test environment. Explicitly
**not** included: real Brunei geography, landmarks, streaming, NPCs, vehicles, audio,
weather, day/night, map, PWA service worker.

## 4. Validation strategy
- Unit (Vitest): geo projection vs PROJ reference values, chunk math, collision, controller
  physics (walk/run/jump/step/ramp/walls), quality heuristic, dynamic resolution, save sanitising.
- Browser (Playwright, Pixel 7 landscape + portrait emulation): real CDP multi-touch for the
  joystick and camera drag, buttons, camera collision in a corridor, presets, asset failure
  recovery, save/resume, zero console errors.
- Manual (owner): open the HTTPS build on a real Android phone in Chrome and run the
  acceptance checklist in README.

## 5. Next milestone proposal (Phase 3 start)
1. `scripts/import-osm.ts`: fetch an OSM extract for central Bandar Seri Begawan (Overpass or
   Geofabrik), store raw data + licence + date, extract roads/buildings/water.
2. Verified coordinates for the Brunei-Muara landmark list from OSM element ids.
3. DEM tile (Copernicus GLO-30) -> terrain heightfield for the first chunks.
4. Replace TestEnvironment with the first streamed BSB chunks, keep the sandbox as a dev map.
