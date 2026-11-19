# Orbital Canvas

A monochrome editor for generative orbital compositions, built with JavaScript, Vite and
Canvas2D. One 3D simulation has two projections: a perspective orbit camera and a flat XY
view. Switching projection preserves the scene. No backend or external service is required;
fonts and preset previews are bundled locally.

![Desktop editor](resources/interface.png)

Inspired by [Geometría Aurea](https://instagram.com/geometria_aurea/).

## Run locally

Use Node.js 24 and npm:

```bash
npm ci
npm run dev
```

`npm run build` produces `dist/` for any static host, including subdirectory deployments.
Build installs need development dependencies and install scripts: `npm ci` checks the exact
Mediabunny **1.51.0** pin and applies its tracked cleanup patch. Review the patch and rerun
unit and browser checks before changing that dependency. A deployed `dist/` needs no npm.

## Edit a composition

- **Presets** provides four complete starting points. Applying one preserves camera,
  projection and appearance. **Reapply** restores the last chosen preset; **Variation**
  changes active numeric parameters while preserving colour, shape and camera.
- **Edit** offers six essential controls and collapsible Form, Motion and Style sections.
  Type numeric values, double-click sliders to reset, or use control/group reset buttons.
  Particle colour **Auto** follows the appearance.
- **Generative** opens with a full population and replaces the oldest rings with a fade.
  **Restart introduction** starts from one ring. **Static** uses an exact ring count.
- Density, plane tilt, inner hole and spacing update existing rings while preserving phase
  and time. Changing lifecycle or static ring count rebuilds the scene.
- **Safe** caps particles, including fading rings, at 4,000. **Experimental** widens ranges
  and warns above that budget. Returning to Safe clamps values and removes oldest excess
  rings immediately. Glow and particle style also affect rendering cost.
- **Undo / Redo** retain 50 committed edits. Each slider drag, camera gesture or group of
  wheel events is one edit. Automatic orbit, simulation time, trails and preferences are
  outside history. Restoring defaults preserves preferences and capture choices.

The inspector sits beside the artwork on desktop and becomes an expandable bottom sheet on
smaller screens. **Hide UI** fills the canvas; Show controls or Escape restores the editor.
Reduced motion opens a complete, paused scene. In that mode, fresh documents disable auto-orbit;
saved and shared documents preserve the explicit choice for when Play is pressed.

![Mobile editor](resources/interface-mobile.png)

## Gestures and shortcuts

| Key / gesture           | Action                                           |
| ----------------------- | ------------------------------------------------ |
| Space                   | Play / pause outside interactive controls        |
| P                       | Open / close Edit                                |
| 2 / 3                   | Choose projection                                |
| ?                       | Help and preferences                             |
| F / H                   | Full screen / hide or show UI                    |
| R / S                   | Variation / save current PNG                     |
| 0 / double-click canvas | Recenter camera                                  |
| Ctrl/Cmd+Z              | Undo                                             |
| Ctrl/Cmd+Shift+Z        | Redo                                             |
| Escape                  | Cancel export, close dialog/panel, or restore UI |
| Drag / swipe canvas     | Orbit in 3D                                      |
| Wheel / pinch canvas    | Zoom in 3D                                       |
| Arrows / + / −          | Orbit / zoom with the canvas focused in 3D       |

Form controls retain typing and native undo. Open dialogs contain focus and suppress
unrelated shortcuts. Help allows disabling character shortcuts and enabling FPS diagnostics.
Touch targets are at least 44px.

## Save and share

Edits save locally when committed. A valid version-2 link takes precedence over local storage,
then system-aware defaults. Invalid links open defaults with a message. The first edit clears
the shared hash. Leaving or hiding the page commits a pending gesture; storage failure is
announced.

**Share configuration** includes scene parameters, projection, range, appearance and the
current camera pose/motion. It opens the native share sheet, copies to clipboard, or offers a
selectable link. Opening a link restarts the simulation; PNG preserves the exact visual frame.

Documents use `orbital-canvas:document:v2`; preferences use
`orbital-canvas:preferences:v2`. Earlier formats have no reader or migration.

## Capture

Capture pauses the editor and restores its previous playing/paused state on close.

| Output | Contents                                       | Size and timing                              |
| ------ | ---------------------------------------------- | -------------------------------------------- |
| PNG    | Exact artwork buffer, including trails         | Native artwork size, without editor controls |
| Video  | Fresh simulation with full rings at frame zero | Independent resolution and clock             |

Video sizes are **Screen**, **1920×1080**, **1080×1080**, **1080×1350** (4:5 feed) and
**1080×1920** (Reels, Stories, Status). Screen preserves
aspect ratio without upscaling, capped at a 1920px long side and Full HD pixel count. All
video dimensions are even; resizing the editor does not resize a running export.

Duration is **1–120 integer seconds**, at **24 / 30 / 60 / 120 FPS**, defaulting to 6 seconds
at 30 FPS. The pixel-frame budget is `1920 × 1080 × 60 × 30`: full HD allows 60 seconds at
30 FPS, 30 seconds at 60 FPS, or 15 seconds at 120 FPS. The dialog shows the current limit.
Encoded payload is limited to **60 MiB**, with a **64 MiB** final-file guard.

**MP4 · H.264 for sharing** targets Telegram, WhatsApp and Instagram. It tries H.264 Main,
then High, then Constrained Baseline — the only profile the OpenH264 software encoder used by
Firefox and Chromium on Linux provides — and reports failure without changing codecs. It
allows up to 60 FPS, Instagram's limit; 120 FPS needs Automatic. Every export places a key
frame every 2 seconds. When no profile can be opened, the error lists each rejected configuration and the
browser's reason.

Not every browser can encode H.264: Firefox on Linux, for example, may report the codec as
supported and then fail to open its encoder. The app does not bundle its own H.264 encoder
(licensing and patents). In that case export from a Chromium-based browser or Safari, or
choose **Automatic** and convert the result for Telegram, WhatsApp or Instagram:

```bash
ffmpeg -i orbital-canvas.webm -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart orbital-canvas.mp4
```

**Automatic** tries AVC, AV1, VP9 and VP8; file extensions follow the
actual container. Each candidate encodes and finalizes a real frame at the requested size
and FPS before export. Codec levels and bitrate account for resolution and FPS.

WebCodecs exports run in a temporary worker with OffscreenCanvas, rendering exactly
`duration × fps` frames. Frame zero has time zero; later frames advance by `1/fps`.
If worker encoding is unavailable before export starts, Automatic can use MediaRecorder in
real time. Its frame count can vary under load; hiding the tab cancels that capture.
Errors after encoding starts are reported without changing strategies.

Cancel or Escape terminates a worker immediately, including during probes and finalization.
Late messages cannot download files. Success, failure and cancellation release resources
and allow another export. Destroying the app cancels capture without resuming animation.

The Mediabunny patch closes sources after failed finalization while preserving the original
error. Cleanup failures are logged separately. It covers the app's `BufferTarget` pipeline.

## Development and verification

`src/core/` owns configuration, ring geometry, spawning and budgets. `src/view/` owns camera,
projection, viewport and rendering. `src/ui/` owns editor transactions, controls, persistence
and capture. `src/main.js` creates the app and disposes it during hot reload.

The renderer fits a 720-unit logical space to the artwork rectangle. Camera zoom and geometry
are dimensionless. Ring orientation is `seq × planeAngle` modulo a full turn; radial slots
cycle separately. Simulation advances through `dt`, with cached trigonometry and time-based
trail half-life; ring spawning and fades do not depend on step size.

```bash
npm run lint
npm run format:check
npm test
npm run build
```

Unit tests run serially with one worker. They cover simulation, geometry, controls, history,
persistence, limits and capture failures, including the installed Mediabunny cleanup patch.
Pre-commit runs lint, formatting and tests.

Browser checks require the pinned Playwright browsers, `ffprobe`, `ffmpeg` and a build:

```bash
npx playwright install chromium firefox webkit
npm run smoke
npm run smoke:firefox
npm run smoke:webkit
npm run visuals
```

CI builds once and runs Chromium, Firefox and WebKit against that artifact. Browser checks
cover editing, focus, layouts, sharing, PNG, detached video, cancellation and recovery. Cases
requiring unavailable native APIs report explicit skips. Evidence is saved to the printed
temporary directory. Physical mobile devices still need separate acceptance.

`npm run visuals` regenerates preset previews and desktop/mobile screenshots. Review generated
assets before committing. Browser runs are separate from the lightweight local checks above.

## License

[MIT](LICENSE). Made by [MrCabss69](https://github.com/MrCabss69). Maintained in
`Intrinsical-AI/OrbitalCanvas`; original history is retained in the `upstream` remote.

Inter Tight and JetBrains Mono retain SIL Open Font License 1.1. Mediabunny and its changes
retain MPL-2.0. Each production build includes notices, licenses and patched Mediabunny
TypeScript source under `dist/licenses/`, linked from Help.
