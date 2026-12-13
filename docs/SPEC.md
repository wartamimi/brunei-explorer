# Brunei Explorer Web Edition: master specification (condensed)

Condensed from the project owner's master specification (2026-12-13). When in doubt, the
owner's original wording wins; ask in the project thread.

- **Type:** 3D open-world exploration game. **Platform:** Android mobile browser (Chrome).
- **Tech:** Three.js + WebGL 2, TypeScript, Vite. Third-person camera.
- **World:** Brunei Darussalam, all four districts, with real geographic references.
- **Visual direction:** high-quality realistic open-world look, inspired by the atmosphere of
  GTA V, using only original/licensed assets.
- **Deployment:** static HTTPS hosting + CDN for assets.

## Priorities
1. Real geographic references. 2. Realistic 3D visuals. 3. Smooth on Android phones.
4. Extensible open-world systems. 5. Modular, maintainable code. 6. Playable in-browser, no install.

## Gameplay
- **Player:** third-person walk/run/jump; idle/walk/run/jump/landing animations; rotation;
  camera-relative movement; collision; ground detection.
- **Android controls:** left virtual joystick, right camera drag, RUN, JUMP, INTERACT, MAP,
  CAMERA buttons. Input abstraction for future keyboard/gamepad.
- **Camera:** smooth follow, damping, collision/obstacle avoidance (never through walls),
  rotation, zoom, adjustable sensitivity; landscape primary, portrait supported.
- **Exploration:** free roam, landmark discovery, location info, interactive objects, world
  map, minimap, coordinates, distance indicators, exploration progress, save/resume.

## World
Districts and priority locations:
- **Brunei-Muara:** Bandar Seri Begawan, Sultan Omar Ali Saifuddien Mosque, Kampong Ayer,
  Yayasan Sultan Haji Hassanal Bolkiah Complex, Taman Mahkota Jubli Emas, Royal Regalia
  Museum, Istana Nurul Iman (exterior), Gadong, Kiulap, The Mall Gadong, Jame' Asr Hassanil
  Bolkiah Mosque, Jerudong, Jerudong Park, Muara, Serasa Beach, Rimba.
- **Tutong:** Pekan Tutong, Pantai Seri Kenangan, Sungai Tutong, rural areas, rainforest, highways.
- **Belait:** Kuala Belait, Seria, Panaga, Sungai Liang, Labi, coast, oil & gas areas (public views).
- **Temburong:** Bangar, Batang Duri, Ulu Temburong National Park, Sungai Temburong, rainforest, Canopy Walkway.

All landmarks need correct coordinates, editable via config. Never claim buildings are
accurately reconstructed before assets and references exist.

## Architecture
- Geographic system: lat/lon as source of truth, UTM Zone 50N projection, local world origin,
  district boundaries, tested conversion utilities.
- Chunk streaming: configurable chunk size (start 500 m), active/neighbour/distant/unloaded,
  load/unload/preload, cache, loading progress, error recovery.
- LOD 0-3, frustum culling, instancing, occlusion where needed, texture compression.

## Visuals
WebGLRenderer (WebGL 2), PBR, ACES Filmic, shadows, AO approximation, environment lighting,
fog/haze, realistic sky, sun direction, dynamic lighting, light reflections.
Presets LOW / MEDIUM / HIGH with device detection and manual override.
Environment: tropical vegetation, palms, rainforest, rivers, coast, beaches, hills, roads,
sidewalks, street lights, signs, buildings. Weather: sunny, cloudy, light/heavy rain.
Day/night: morning, afternoon, sunset, night. All with low-end reductions.

## Other systems
- **NPCs:** pedestrians/tourists/visitors; idle, paths, random destinations, simple avoidance,
  basic interaction; pooling and distance-based activation.
- **Vehicles (incremental):** sedan, SUV, motorcycle, bus, boat; enter/exit, steering,
  acceleration, braking, reverse, camera switch, audio, basic traffic. First version: one drivable vehicle.
- **Tourism:** landmark info (name, description, district, coordinates, image ref, discovered),
  INTERACT near landmarks, collection, discovery log, exploration %, photo mode.
- **Map:** full-screen map, minimap, player/landmark markers, district boundaries, zoom, pan,
  destination, distance. Must be tied to world coordinates.
- **Audio:** city/forest/birds/river/rain ambience, footsteps, vehicles, UI; spatial audio;
  start only after user interaction.
- **Save (IndexedDB):** position, rotation, district, discoveries, progress, settings,
  graphics/audio, last played; autosave, manual save, resume, migration, corrupt-save recovery.

## Data & assets
OSM, public datasets, official open data; Copernicus DEM or similarly licensed elevation;
original Blender / CC0 / licensed GLB / procedural models. Validate data; attribute sources.
No GTA V assets; no Google Maps/Earth extraction. Pipeline: collect -> convert coordinates ->
terrain -> roads -> footprints -> 3D buildings -> landmarks -> collision -> optimise -> GLB ->
compress textures -> package chunks.

## Mobile performance targets
30 FPS on supported low-end, 45-60 FPS on capable devices (not promised before device
testing). Dynamic resolution, capped render resolution, texture memory management, NPC
limits, chunk loading, KTX2, optimised GLB, few draw calls, no per-frame allocations,
proper disposal, performance fallback mode.

## Workflow rules
Implementation plan first; CLAUDE.md with permanent rules; roadmap; one milestone at a time;
build + tests after meaningful changes; README updated per milestone; asset manifest; record
dataset source + licence; explicit documented placeholders; never present mockups as finished.

## First release acceptance test (section 20)
Opens in Chrome Android; main menu works; Play starts; 3D renders; player visible; walk; run;
jump; camera follows; touch camera rotation; joystick; no major camera clipping; recovers
from asset errors; performance settings work; deployable over HTTPS; no fatal console errors.
