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

## Phase 3: Bandar Seri Begawan (v0.6.0)
- [x] Data pipeline (Overture Maps OSM-derived layers + Copernicus GLO-30), see docs/WORLD_DATA.md
- [x] Verified landmark coordinates with OSM element ids; 3 unverified landmarks left out
- [x] Terrain, roads with markings, bridges with deck heights, building footprints, rivers/sea, land cover, palms/trees, street lamps
- [x] Procedural approximations of Masjid Omar Ali Saifuddien, Masjid Jame' Asr, Istana Nurul Iman (exterior), Royal Regalia Museum
- [x] Kampong Ayer stilt houses and walkable boardwalks; deep water blocks walking
- [~] Building heights are heuristic where OSM has no height; landmark models are approximations, not authored assets

## Phase 4: World streaming (v0.6.0)
- [x] 1 km chunks, Web Worker fetch + build, 3 LOD rings per quality preset, hysteresis
- [x] Unload + GPU dispose out of range, LRU raw-chunk cache in worker, one upload per frame
- [x] Retry with exponential backoff; game keeps running when a chunk fails (tested with HTTP 500)
- [~] No KTX2/compressed geometry yet; total data 41.6 MB raw (14.6 MB gzip), downloaded per area

## Phase 5: Other districts (v0.6.0)
- [x] Whole country: Brunei-Muara, Tutong, Belait, Temburong from the same pipeline
- [x] District detection from OSM boundaries with dwell time + "Memasuki daerah" banner
- [x] Fast travel to discovered landmarks (safe arrival point search: not in water, not inside buildings)

## Phase 6: Gameplay (v0.6.0)
- [x] Landmark discovery, collection % and exploration % (1 km land chunks visited), discovery log
- [x] Interactive map (pan, pinch/wheel zoom, markers, selection, distance, destination, fast travel, attribution) + minimap
- [~] Navigation: straight-line bearing + distance arrow; no road routing yet
- [~] NPCs: instanced placeholder pedestrians walking footways/boardwalks, greet on INTERACT; no rigged models or crowd AI
- [x] Day/night cycle (stars, lit windows, street lamps), weather (clear/cloudy/rain with GPU rain), procedural ambient audio (rain, wind, insects)
- [x] Photo mode (orbit, time, weather, FOV, exposure, PNG capture)
- [x] Save schema v2 with migration from v1 (progress, time, weather, destination)
- [ ] Real-device FPS measurement on low-end and mid-range Android

## Visual upgrade (v0.6.1)
- [x] Synthesised texture sets: terrain splatting by land cover + slope rock, 7 facade styles with ground-floor shopfronts, 4 roof types, worn asphalt, pavers, boardwalk planks
- [x] Sky dome with procedural clouds; sky re-rendered into an environment map (Medium/High) so water, glass and metal reflect it; analytic sky reflections on Low
- [x] Water ripples in world space (two scales, distance fade), rain ripples, wet darker/glossier surfaces in the rain
- [x] Randomly lit windows at night, base ambient occlusion on walls, fuller swaying tree crowns
- [x] Lighter shader path for Low (explicit-LOD sampling, 2-layer terrain blend, no env map)
- [ ] Real-device check of the new shaders (emulation only: Low dropped from ~27 to ~19 FPS in SwiftShader, Medium/High unchanged)

## Real-world look (v0.6.2)
- [x] Ground colour from a cloud-free Sentinel-2 median composite (2024-2025), streamed per chunk; synthesised ground layers add close-range detail
- [x] Trees follow ESA WorldCover 10 m tree cover (real forest edges, clearings, mangroves)
- [x] Roofs: OSM roof:shape / roof:colour where mapped (few in Brunei), otherwise roof colour classified from Sentinel-2 (approximate); hip roofs on house-sized footprints, gabled / skillion / pyramidal when tagged
- [x] Roads: lane markings from width and one-way direction, raised pavements with kerbs in towns, grass islands on detected roundabouts
- [x] Landmarks: arched verandahs, tiered minarets, crescent finials, 29 domes on Jame' Asr, floodlighting at night (still procedural approximations)
- [ ] Real-device check (SwiftShader emulation: Low about 15 FPS vs 17 before at the spawn view; Medium unchanged)

## Phase 7: Vehicles
- [ ] One drivable vehicle, enter/exit, vehicle camera; then more types

## Phase 8: Optimisation and release
- [ ] Android device matrix, memory, PWA install (service worker), HTTPS deploy + CDN, save verification
