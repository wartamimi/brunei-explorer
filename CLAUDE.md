# CLAUDE.md: Brunei Explorer permanent development rules

Brunei Explorer is a browser-based 3D open-world exploration game of Brunei Darussalam.
Primary target: **Chrome on Android, landscape**. Stack: TypeScript (strict) + Three.js + Vite.
The full product spec lives in `docs/SPEC.md`; the plan in `docs/IMPLEMENTATION_PLAN.md`;
milestones in `docs/ROADMAP.md`.

## Commands

```bash
npm install
npm run dev          # dev server on LAN (open from phone: http://<pc-ip>:5173)
npm run build        # tsc --noEmit + vite build -> dist/
npm test             # Vitest unit tests (tests/unit)
npm run test:e2e     # Playwright, Pixel 7 emulation + real CDP touch (tests/e2e)
npm run validate     # all of the above
```
Playwright uses its own Chromium; set `CHROME_PATH=/usr/bin/google-chrome` to use a system Chrome.
Headless runs use SwiftShader (software WebGL), so FPS numbers from CI are NOT device performance.

## Non-negotiable rules

1. Build a real playable game, never a static showcase. Every milestone must be playable.
2. Modular architecture: one responsibility per file, follow the folder layout in `src/`.
   No giant files. Systems talk through small typed interfaces.
3. Strict TypeScript (`strict`, `noUncheckedIndexedAccess`). No `any`. No new runtime
   dependency without a written reason in the PR (bundle size matters on mobile).
4. Android first: test touch controls, landscape layout, safe areas, low-end preset.
5. No allocations in per-frame code paths (reuse vectors/objects). Dispose GPU resources
   when unloading anything.
6. Never load the whole country at once. Real-world content goes through the chunk
   streaming system (Phase 4) using `GeographicCoordinates.ts` (UTM 50N).
7. **Never invent geographic coordinates.** Landmark coordinates come only from a cited
   source (OSM element id or official dataset) via the pipeline (`LANDMARKS` in
   `scripts/pipeline/build_world.py` -> `public/world/metadata/world.json`) with
   `status: 'verified'` and `source`. Unknown = no coordinates + `status: 'unverified'`.
8. Clearly label placeholder vs verified content in code, UI text and docs.
9. Licences: only original, CC0 or properly licensed assets. Record every asset and dataset
   (source, licence, date) in `docs/ASSETS.md` and `public/assets/manifest.json`.
   No GTA V assets. No extraction from Google Maps/Earth. OSM data requires ODbL attribution.
10. Important landmarks must not ship as placeholder cubes in a release.
11. Every asset load must have a fallback and error path (see `AssetManager`), never an
    uncaught rejection or a frozen loading screen.
12. Quality presets (LOW/MEDIUM/HIGH) gate every expensive feature. New effects must have a
    LOW-preset behaviour (off or cheaper).
13. Do not claim FPS numbers or device support that were not measured on a real device.

## Definition of done (per milestone)

Feature implemented; `npm run build` clean; unit + Playwright tests pass; mobile controls
work; feature exercised in the running game; asset loading + error path works; performance
impact noted (draw calls / triangles from the FPS overlay, real-device FPS when available);
README + roadmap + docs updated. A running dev server is not evidence of done.

## Code map (v0.6.0)

- `src/core/` Game (state machine + orchestration), GameLoop (fixed-step), Renderer,
  SceneManager, AssetManager
- `src/input/` device-agnostic `InputState`; `KeyboardMouseInput` (desktop dev)
- `src/ui/` MobileControls (joystick, camera drag, pinch, buttons), MainMenu, LoadingScreen,
  SettingsMenu, HUD
- `src/player/` PlayerController (kinematic), PlayerCollision (`CollisionWorld`), Player
  (procedural rig), CharacterAnimator, ThirdPersonCamera
- `src/world/` WorldManager (real Brunei: metadata, collision, water, landmarks, walk paths),
  ChunkManager (streaming/LOD/retry), `chunk.worker.ts` + ChunkBuilder (pure geometry build),
  ChunkTypes, HeightField, WorldMaterials, VegetationModels, LandmarkModels (procedural
  approximations), DistrictTracker, TestEnvironment (`?world=test` sandbox), GeographicCoordinates
- `src/environment/` LightingManager (`applyAtmosphere`), DayNightManager, WeatherManager, AudioEnvironment
- `src/gameplay/` ExplorationTracker (discovery, collection %, exploration %)
- `src/navigation/` NavigationManager (straight-line guidance)
- `src/npc/` NPCManager (instanced pedestrians)
- `src/ui/` also MapScreen, MiniMap, MapRenderer, PhotoMode
- `scripts/pipeline/` offline world data build (see docs/WORLD_DATA.md)
- `src/performance/` QualityManager (presets + detection), PerformanceMonitor (dynamic resolution)
- `src/save/` IndexedDB Database + SaveManager (validated, recoverable saves)

Debug hook for tests/devices: `window.__BRUNEI__.debug()`, `.teleport(x,y,z,facing)`,
`.fastTravel(id)`, `.setTime(h)`, `.setWeather(k)`, `.setDestination(id)`, `.setCamera(yaw,pitch,dist)`.
Add `?assetTest=missing` to the URL to exercise asset error recovery.

## Conventions

- World axes: +X east, -Z north, +Y up, 1 unit = 1 metre.
- UI text in Bahasa Melayu (Brunei), code and docs in English.
- Keep `docs/ROADMAP.md` checkboxes and README "Status" in sync after each milestone.
