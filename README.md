# Brunei Explorer: Web Edition

3D open-world exploration of Brunei Darussalam that runs in the browser, built for
**Chrome on Android (landscape)** with TypeScript, Three.js and Vite.

> **Status: v0.1.0, milestone 1 (playable prototype).** You control a 3D character with touch
> controls and a third-person camera in a tropical **test environment**. This is not yet a map
> of Brunei: Bandar Seri Begawan with real geographic data starts in Phase 3
> (see [docs/ROADMAP.md](docs/ROADMAP.md)).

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
| INTERACT | E | Interact (try the blue kiosk) |
| MAP | M | Map (placeholder message until Phase 6) |
| II (top right) | | Pause, save, settings, quit |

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

## Project layout

See [CLAUDE.md](CLAUDE.md) for the code map and permanent development rules,
[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) for architecture,
[docs/ASSETS.md](docs/ASSETS.md) for asset licences and placeholder replacement,
[docs/SPEC.md](docs/SPEC.md) for the condensed product spec.

## Data and licences

v0.1.0 uses no external assets or geographic datasets; all visuals are generated in code.
Future map data from OpenStreetMap is © OpenStreetMap contributors (ODbL).
