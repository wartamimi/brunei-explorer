# Roadmap

Status legend: [x] done and tested, [~] partially, [ ] not started.

## Phase 1: Foundation (milestone 1, v0.1.0)
- [x] Vite + TypeScript (strict) + Three.js 0.187
- [x] Renderer (WebGL 2, ACES Filmic, sRGB, shadows by preset, capped pixel ratio)
- [x] Fixed-step game loop, pauses when tab hidden
- [x] Main menu, loading screen with progress + retry on failure
- [x] Quality presets LOW/MEDIUM/HIGH + auto-detect + dynamic resolution scaling
- [x] IndexedDB save (settings + position), corrupted-save recovery, autosave
- [~] Android browser compatibility: verified in Chrome Android **emulation** only; real-device test pending

## Phase 2: Player prototype (milestone 1, v0.1.0)
- [x] Procedural placeholder character (to be replaced by a licensed rigged GLB)
- [x] Procedural animations: idle, walk, run, jump, fall, landing
- [x] Kinematic controller: camera-relative movement, acceleration, run, jump (coyote + buffer), gravity, step-up, ramps, wall slide
- [x] Third-person camera: damping, rotation, pitch limits, zoom (pinch/wheel/CAM presets), collision, auto-recentre
- [x] Touch controls: floating joystick, right-side drag, pinch zoom, RUN/JUMP/INTERACT/MAP/CAMERA
- [x] Test environment (tropical sandbox with buildings, stairs, ramp, crates, corridor, canal + bridge, palms)
- [x] Interaction prompt + info panel (test kiosk)
- [ ] Real-device FPS measurement on low-end + mid-range Android

## Phase 3: Bandar Seri Begawan
- [ ] OSM import script (ODbL attribution), verified landmark coordinates
- [ ] Terrain from licensed DEM (e.g. Copernicus GLO-30), roads, building footprints
- [ ] Sultan Omar Ali Saifuddien Mosque landmark model (original), Kampong Ayer, waterfront

## Phase 4: World streaming
- [~] Chunk addressing math (tested); [ ] loading/unloading, LOD, caching, background workers

## Phase 5: Other districts
- [ ] Tutong, Belait, Temburong; district transitions; geographic navigation

## Phase 6: Gameplay
- [ ] NPCs, landmark discovery log, map + minimap, navigation, photo mode, weather, day/night, audio

## Phase 7: Vehicles
- [ ] One drivable vehicle, enter/exit, vehicle camera; then more types

## Phase 8: Optimisation and release
- [ ] Android device matrix, memory, PWA install (service worker), HTTPS deploy + CDN, save verification
