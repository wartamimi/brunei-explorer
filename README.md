# Brunei Explorer: Web Edition

3D open-world exploration of Brunei Darussalam that runs in the browser, built for
**Chrome on Android (landscape)** with TypeScript, Three.js and Vite.

> **Status: v0.6.2 (Phases 1-6 + visual upgrade + real-world look).** Walk the whole of Brunei Darussalam, built from open
> geographic data (OpenStreetMap via Overture Maps, Copernicus DEM, Sentinel-2 ground colour, ESA WorldCover tree cover): Bandar Seri Begawan,
> Kampong Ayer boardwalks, all four districts, streamed in 1 km chunks. Discover landmarks,
> use the map, minimap, destination guidance and fast travel, with day/night, weather, ambient
> pedestrians and a photo mode. Landmark 3D models are **procedural approximations** and most
> building heights are estimated (see [docs/WORLD_DATA.md](docs/WORLD_DATA.md)). Performance
> has only been tested in Android **emulation**, not on a real phone yet.
>
> The milestone 1 sandbox is still available at `?world=test`.

Live build (GitHub Pages): https://wartamimi.github.io/brunei-explorer/

## Controls

| Android (touch) | Desktop (dev) | Action |
| --- | --- | --- |
| Left half: drag (floating joystick) | WASD / arrows | Walk (camera-relative) |
| RUN button (toggle) | Shift (hold) | Run |
| JUMP | Space | Jump |
| Right half: drag | Mouse drag | Rotate camera |
| Right half: pinch | Mouse wheel | Zoom camera |
| CAM | C | Cycle camera distance |
| INTERACT | E | Interact (landmarks, greet pedestrians) |
| MAP (or tap minimap) | M | Map: markers, destination, fast travel, discovery log |
| FOTO (top right) | | Photo mode (orbit, time, weather, zoom, save PNG) |
| II (top right) | | Pause, save, settings (weather, time flow, sound, minimap), quit |

## Run locally

```bash
npm install
npm run dev        # then open http://<your-pc-ip>:5173 on your phone (same Wi-Fi)
npm run build      # production build in dist/
npm run preview    # serve dist/ on :4173
```

## Test

```bash
npm test                  # unit tests (Vitest)
npx playwright install chromium
npm run test:e2e          # browser tests: Pixel 7 emulation, real CDP touch events
```

## Deploy (HTTPS static hosting)

`dist/` is a fully static site with relative paths, so it works on any HTTPS static host or
sub-path. On every push to `main`, `.github/workflows/deploy.yml` builds, runs unit and
browser tests, and deploys to GitHub Pages (repo Settings -> Pages -> Source: GitHub Actions).
Other hosts: upload `dist/` to Netlify, Cloudflare Pages, Firebase Hosting or an S3 + CDN bucket.

## Graphics quality

| | LOW | MEDIUM | HIGH |
| --- | --- | --- | --- |
| Shadows | off | 1024 PCF soft | 2048 PCF soft |
| Max pixel ratio | 1.0 | 1.5 | 2.0 |
| Sky / env lighting | gradient + hemisphere | physical sky + IBL | physical sky + IBL |
| Vegetation density | 35 % | 70 % | 100 % |
| Antialias | off | off | on |
| Streaming rings LOD0 / LOD1 / LOD2 | 300 / 650 / 1000 m | 450 / 1000 / 1600 m | 650 / 1400 / 2400 m |
| Pedestrians / rain particles | 6 / 1200 | 12 / 2500 | 20 / 4500 |

AUTO picks a preset from GPU, RAM and core count. Dynamic resolution lowers the render scale
(down to 60-80 %) when FPS stays under target. Turn on "Tunjuk FPS" in settings to see FPS,
frame time, draw calls and triangles.

## Milestone 1 acceptance checklist (spec section 20)

Automated = Playwright on Chrome with Android Pixel 7 emulation (SwiftShader, no GPU).
**Real-device column must be filled in by testing on an actual Android phone.**

| Check | Automated | Real device |
| --- | --- | --- |
| Game opens in Chrome Android | ✅ emulated | ⬜ |
| Main menu works / Play starts game | ✅ | ⬜ |
| 3D environment renders, player visible | ✅ (+ screenshots) | ⬜ |
| Walk / run / jump | ✅ | ⬜ |
| Camera follows, rotates with touch | ✅ | ⬜ |
| Joystick works (incl. multi-touch with camera drag) | ✅ | ⬜ |
| No major camera clipping (corridor test) | ✅ | ⬜ |
| Recovers from asset loading errors (`?assetTest=missing`) | ✅ | ⬜ |
| Performance settings work | ✅ | ⬜ |
| HTTPS deployment | GitHub Pages workflow | ⬜ |
| No fatal console errors | ✅ | ⬜ |
| FPS on low-end / mid-range phone | not measurable headless | ⬜ |

## Phases 3-6 acceptance (automated, emulated)

`tests/e2e/world.spec.ts`: spawn in Bandar Seri Begawan on loaded ground with no console
errors; walking on real terrain; landmark collision; fast travel to Belait streams the new
area and unloads the old one; failing chunk requests are retried without breaking the game;
discovery banner + save/resume persistence; map + attribution + destination guidance;
fast-travel lock for undiscovered landmarks; time/weather; photo capture; pedestrians;
new settings. Real-device FPS is still **not measured**.

## Project layout

See [CLAUDE.md](CLAUDE.md) for the code map and permanent development rules,
[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) for architecture,
[docs/ASSETS.md](docs/ASSETS.md) for asset licences and placeholder replacement,
[docs/SPEC.md](docs/SPEC.md) for the condensed product spec.

## Data and licences

Map data © OpenStreetMap contributors (ODbL), via Overture Maps Foundation release
2026-11-18.0; building footprints also from Google Open Buildings (CC BY 4.0 / ODbL) and
Microsoft ML Buildings (ODbL). Elevation: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and
© Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA.
Ground colour: contains modified Copernicus Sentinel data 2024-2025 (Sentinel-2 L2A).
Attribution is shown in-game on the map screen. All models, textures and sounds are
generated in code. Details: [docs/WORLD_DATA.md](docs/WORLD_DATA.md), [docs/ASSETS.md](docs/ASSETS.md).
