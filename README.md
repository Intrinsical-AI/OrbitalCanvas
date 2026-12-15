# Orbital Canvas

A monochrome editor for generative orbital compositions, built with JavaScript, Vite and
Canvas2D. One 3D simulation has two projections: a perspective orbit camera and a flat XY
view. Switching projection preserves the scene. No backend or external service is required;
fonts and preset previews are bundled locally.

[Open Orbital Canvas](https://intrinsical-ai.github.io/OrbitalCanvas/). GitHub Pages
publishes the tested `dist/` artifact from `main` after the Chromium, Firefox and WebKit checks pass.
The deploy job revalidates the public URLs and checks every file against the build's SHA-256 manifest.

![Desktop editor with the inspector open beside a monochrome composition](docs/images/editor-desktop.png)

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
  projection and appearance. Select the same card again to restart its composition;
  **Variation** changes active numeric parameters while preserving colour, shape and camera.
- **Edit** offers six essential controls and collapsible Form, Motion and Style sections.
  Type numeric values, double-click sliders to reset, or use control/group reset buttons.
  A group reset affects only applicable, enabled advanced controls in that group, never
  the essential controls. Particle colour **Auto** follows the appearance. Chord settings
  other than opacity are disabled while Chord opacity is zero.
- **Generative** opens with a full population and replaces the oldest rings with a fade.
  **Restart introduction** starts from one ring. **Static** uses an exact ring count;
  **Restart composition** rebuilds that fixed population.
- Density, plane tilt, inner hole and spacing update existing rings while preserving phase
  and time. Changing lifecycle or static ring count rebuilds the scene.
- **Safe** caps particles, including fading rings, at 4,000. **Experimental** widens ranges
  and warns above that budget. Returning to Safe clamps values and removes oldest excess
  rings immediately. Glow and particle style also affect rendering cost.
- **Undo / Redo** retain 50 committed edits. Each slider drag, camera gesture or group of
  wheel events is one edit. Automatic orbit, simulation time, trails and preferences are
  outside history: undo and cancellation restore authored values, not the runtime population,
  phase or trail pixels already affected by live previews. **Reset document** restores parameters,
  projection, camera, range and system-aware appearance; preferences and capture choices remain.

During playback, slider and camera gestures let existing trails fade naturally. Theme and
projection changes, recentering, resizing, and scene restarts start with a clean canvas.
While paused, changes to speed, auto-orbit and spawn interval preserve the displayed frame
and its trails. Resizing keeps the previous frame visible until the new size is painted.

The inspector sits beside the artwork from 1024px wide, from 720px wide in landscape,
and in compact landscape from 568px wide and up to 500px high. Other layouts use an
expandable bottom sheet. With the inspector
open from 1024px, the bottom bar centres on the artwork column. From 720px, Undo and Redo live
in the bottom bar; on narrower screens they sit in the inspector header and under More.
**Hide UI** fills the canvas and keeps only the status line, so shortcut actions still confirm.
Show controls fades after a few idle seconds and reappears on pointer or key input; Show
controls or Escape restores the editor. More groups its actions and shows character-shortcut
hints when a hover-capable pointer is present and character shortcuts are enabled. A custom
particle colour below 3:1 contrast against the background is flagged, never changed.
Reduced motion opens a complete, paused scene. In that mode, fresh documents disable auto-orbit;
saved and shared documents preserve the explicit choice for when Play is pressed.

![Mobile editor with the inspector open below the composition](docs/images/editor-mobile.png)

## Gestures and shortcuts

| Key / gesture           | Action                                           |
| ----------------------- | ------------------------------------------------ |
| Space                   | Play / pause outside interactive controls        |
| P                       | Open / close Edit                                |
| 2 / 3                   | Choose projection                                |
| ?                       | Help and preferences                             |
| F / H                   | Full screen / hide or show UI                    |
| R / S                   | Variation / save current PNG                     |
| 0 / double-click canvas | Recenter camera in 3D                            |
| Ctrl/Cmd+Z              | Undo                                             |
| Ctrl/Cmd+Shift+Z        | Redo                                             |
| Ctrl+Y                  | Redo                                             |
| Escape                  | Cancel export, close dialog/panel, or restore UI |
| Drag / swipe canvas     | Orbit in 3D                                      |
| Wheel / pinch canvas    | Zoom in 3D                                       |
| Arrows / + / −          | Orbit / zoom with the canvas focused in 3D       |

In the inspector, Left/Right moves between Presets and Edit. Home/End selects the first or
last tab. Each page keeps its scroll position when switching or closing the inspector. After
the final Undo or Redo, focus moves to the opposite action in the same group. The 3D canvas
description includes the last camera setting and auto-orbit state.
Form controls retain typing and native undo. Open dialogs contain focus and suppress
unrelated shortcuts. Help allows disabling character shortcuts and enabling a performance
readout beside the artwork (FPS and particle count while playing, particle count while paused).
Performance sampling excludes time spent in a background tab. Primary editor controls retain
44px hit areas. Budget warnings change only when crossing the limit.

## Save and share

Edits save locally when committed. A valid version-2 link takes precedence over local storage,
then system-aware defaults. Invalid links open defaults with a message. A confirmed edit
clears the shared hash; no-op and cancelled gestures leave it intact. Leaving or hiding the
page commits a pending gesture; storage failure is announced.

**Share configuration** includes scene parameters, projection, range, appearance and the
current camera pose/motion. It opens the native share sheet, copies to clipboard, or offers a
selectable link. Feedback and the link appear in the editor or the current Capture dialog.
A pending share cannot open a stale fallback or steal focus from a new edit or export.
When focus has moved since the share action, the valid fallback link remains available
without moving focus back to it.
Opening a link restarts the simulation and starts a fresh edit history. In the same tab,
playback and the inspector stay as you left them. Edits from held keys end with the previous
composition. If Capture is exporting video, the latest requested configuration opens as soon as
the export completes, fails or is cancelled. PNG preserves the exact visual frame.

Documents use `orbital-canvas:document:v2`; preferences use
`orbital-canvas:preferences:v2`. Earlier versions have no reader or migration.
If a saved v2 composition contains the former fixed `fadeDuration` value of `1`, opening it
verifies an exact recovery copy before removing that field from the stored document.
An unreadable saved composition opens defaults with a diagnostic. Before replacing it
with a new valid edit, its exact original bytes are retained in a numbered local-storage
key (`orbital-canvas:document:v2:recovery:1`, etc.); if that preservation fails,
the original remains untouched.

### Version-2 configuration links

The URL fragment is a case-sensitive configuration interface; `v=2` is required. For example:

```text
#v=2&view=2d&range=experimental&numPoints=180&planeAngle=45&innerRatio=30&ringSpacing=8&orbit=0
```

All other keys are optional and omitted fields use document defaults. Numeric scene parameters
are finite numbers in display units, clamped and rounded to the step grid for the chosen range.
Camera values are continuous: angles use degrees, yaw wraps, pitch is bounded to ±89°, and zoom
to 0.25–3. The canonical parameter domains, defaults and steps are defined by
[`PARAMETERS`](src/model/parameters.js).

| Keys                                 | Display units or values                           |
| ------------------------------------ | ------------------------------------------------- |
| `view`                               | `2d`, `3d`                                        |
| `range`                              | `safe`, `experimental`                            |
| `appearance`                         | `dark`, `light`                                   |
| `spawn`                              | `generative`, `static`                            |
| `numPoints`, `maxRings`, `ringCount` | Integer counts                                    |
| `planeAngle`, `yaw`, `pitch`         | Degrees                                           |
| `innerRatio`, `ringSpacing`          | Percentages (e.g. `8` means 8%)                   |
| `speed`                              | Radians per second                                |
| `size`, `lineWidth`                  | Logical artwork units                             |
| `chordAlpha`                         | Opacity fraction                                  |
| `circleInterval`, `trailHalfLife`    | Seconds                                           |
| `edgeFrequency`                      | Milliseconds                                      |
| `zoom`                               | Dimensionless camera scale                        |
| `color`                              | `auto` or URL-encoded `#RRGGBB`, e.g. `%23ffffff` |
| `shape`                              | `disc`, `icosahedron`                             |
| `chromaticChords`, `glow`, `orbit`   | `0`, `1`                                          |

Ring fade duration is a fixed engine constant, not a document or link field. Unknown or duplicate keys and malformed values
reject the entire link, naming the invalid field (e.g. `Unknown link parameter "numpoints".`).
An invalid link opens system-aware defaults without overwriting a saved document. Canonical links
generated by Share configuration retain the same version and format.

## Capture

Capture pauses the editor and restores its previous playing/paused state on close. In compact
landscape the preview sits beside the settings and stays visible while you scroll through them.

| Output | Contents                                       | Size and timing                              |
| ------ | ---------------------------------------------- | -------------------------------------------- |
| PNG    | Exact artwork buffer, including trails         | Native artwork size, without editor controls |
| Video  | Fresh simulation with full rings at frame zero | Independent resolution and clock             |

Video sizes are **Screen**, **1920×1080**, **1080×1080**, **1080×1350** (4:5 feed) and
**1080×1920** (Reels, Stories, Status). Screen preserves
aspect ratio without upscaling, capped at a 1920px long side and Full HD pixel count. All
video dimensions are even; resizing the editor does not resize a running export.

Duration is a positive whole number of seconds, at **24 / 30 / 60 / 120 FPS**, defaulting to
6 seconds at 30 FPS. The dialog validates duration as you type and saves valid changes
when you commit the field. It recommends a pixel-frame workload of
`1920 × 1080 × 60 × 30` (at most 120 recommended seconds): full HD recommends 60 seconds
at 30 FPS, 30 seconds at 60 FPS, or 15 seconds at 120 FPS. Longer exports remain available
and cancellable. They may reach the actual encoded-payload limit of **60 MiB**, with a
**64 MiB** final-file guard required by the in-memory output strategy.

**MP4 · H.264 for sharing** targets Telegram, WhatsApp and Instagram. It tries H.264 Main,
then High, then Constrained Baseline. Available encoders and profiles vary by browser
and operating system. This output supports up to 60 FPS for Instagram. Choose Automatic for
120 FPS. Every export places a key frame every 2 seconds. If no profile opens, Capture lists
each rejected configuration and the browser's reason.

Capture repairs known Firefox H.264 configuration records during export. See the [Mozilla
report on AVC metadata](https://bugzilla.mozilla.org/show_bug.cgi?id=2031056#c8).
The app uses the browser's native H.264 encoder. If the browser cannot open an H.264 profile,
choose **Automatic** and convert the resulting video to H.264 for sharing:

```bash
ffmpeg -i orbital-canvas.webm -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart orbital-canvas.mp4
```

**Automatic** tries AVC, AV1, VP9 and VP8; file extensions follow the
actual container. Each candidate encodes and finalizes a real frame at the requested size
and FPS before export. Codec levels and bitrate account for resolution and FPS.

WebCodecs exports run in a temporary worker with OffscreenCanvas, rendering exactly
`duration × fps` frames. Frame zero has time zero; later frames advance by `1/fps`.
Video uses this one worker-based strategy. If no encoder can handle the requested capture,
the dialog reports the reason; PNG remains available. Errors do not switch to another
recording strategy.

Cancel or Escape terminates a worker immediately, including during probes and finalization.
Late messages cannot download files. Success, failure and cancellation release resources
and allow another export. Destroying the app cancels capture without resuming animation.

The Mediabunny patch closes sources after failed finalization while preserving the original
error. Cleanup failures are logged separately. It covers the app's `BufferTarget` pipeline.

## Development and verification

`src/model/` owns the canonical document, parameter domains, presets and authored transactions.
`src/core/` owns geometry, population, timing and budgets. `src/view/` owns the independent
artwork engine, camera, projection and renderer. `src/capture/` owns video policy, the worker
and encoding. `src/ui/` owns DOM controls, layout, scheduling and persistence; panel, sharing and keyboard behavior have dedicated modules. The editor and
capture share the same artwork engine, not their clocks or canvas resources.

The renderer fits a 720-unit logical space to the artwork rectangle. Camera zoom and geometry
are dimensionless. Ring orientation is `seq × planeAngle` modulo a full turn; radial slots
cycle separately. Simulation advances through bounded `dt`, with cached trigonometry and time-based trail
half-life. Spawns are resolved at their scheduled instants; interval edits schedule a new
deadline. Outgoing rings fade from their actual opacity, including rings still appearing.

```bash
npm run lint
npm run format:check
npm test
npm run build
```

Unit tests run serially with one worker. They cover simulation, geometry, authored history,
camera interaction, feedback, persistence, limits and capture failures, including the installed
Mediabunny cleanup patch. DOM controls and user interactions are exercised by browser tests.
Pre-commit runs lint, formatting and tests.

Browser checks require the pinned Playwright browsers, `ffprobe` and `ffmpeg` for strict MP4 decoding.
`npm run smoke -- --project=chromium`
and `npm run visuals` build the current source automatically. To build once and test the same
artifact across browsers:

```bash
npx playwright install chromium firefox webkit
npm run build
npm run smoke:dist -- --project=chromium
npm run smoke:dist -- --project=firefox
npm run smoke:dist -- --project=webkit
npm run visuals:dist
```

The `:dist` scripts serve only the already-built production artifact under a subpath. CI builds once and
runs Chromium, Firefox and WebKit against that artifact, without rebuilding it. Browser checks cover editing, focus,
layouts, sharing, exact PNG pixels, video metadata/frame counts, cancellation and recovery.
Unavailable native encoding is reported explicitly; Chromium must produce a real Automatic
export at 30 FPS. Physical mobile devices still need separate acceptance.

Browser receipts and visual previews are written to `/tmp/orbital-browser-*` (or the directory
selected by `ORBITAL_ARTIFACTS`, which must be outside the repository). `npm run visuals` generates the four preset previews,
desktop and mobile screenshots, and a social cover there. Original artwork lives in `resources/`
and the maintained screenshots in `docs/images/`. Browser runs are separate
from the lightweight local checks above.

## License

[MIT](LICENSE). Made by [MrCabss69](https://github.com/MrCabss69). Maintained in
`Intrinsical-AI/OrbitalCanvas`; original history is retained in the `upstream` remote.

Inter Tight and JetBrains Mono retain SIL Open Font License 1.1. Mediabunny and its changes
retain MPL-2.0. Each production build includes notices, licenses and patched Mediabunny
TypeScript source under `dist/licenses/`, linked from Help.
