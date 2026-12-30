# Orbital Canvas

A monochrome editor for generative orbital compositions, built with JavaScript, Vite and
Canvas2D. Explore one simulation with a perspective camera or a flat XY view. Export it
from the editor or direct it frame by frame from a local render job. Fonts and preset
previews are bundled locally.

[Open Orbital Canvas](https://intrinsical-ai.github.io/OrbitalCanvas/). GitHub Pages
publishes the tested `dist/` artifact from `main` after the Chromium, Firefox and WebKit checks pass.
The deploy job revalidates the public URLs and checks every file against the build's SHA-256 manifest.

![Desktop editor with the inspector open beside a monochrome composition](docs/images/editor-desktop.png)

Inspired by [Geometría Aurea](https://instagram.com/geometria_aurea/).

## Run locally

Use Node.js 24 and npm. With nvm, run `nvm use` to select the version in `.nvmrc`.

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
  **Restart composition** rebuilds that fixed population. Set **Ring fade** in Motion to
  control the transition duration. Zero makes births and evictions immediate. A ring
  already fading keeps its current transition duration. Editing **Spawn interval**
  starts a fresh interval at the time of the edit.
- **Style** offers a disc, triangle, square, diamond, a cluster at the twelve vertices of
  an icosahedron, and a rotating wireframe icosahedron. Enable **Keep chords visible**
  in Motion to connect adjacent available points when the automatic pattern would draw no chords.
- Density, plane tilt, inner hole and spacing update existing rings while preserving phase
  and time. Changing lifecycle or static ring count rebuilds the scene.
- **Safe** caps particles, including fading rings, at 4,000. **Experimental** widens ranges
  and warns above that budget. Returning to Safe clamps values and removes oldest excess
  rings immediately. Glow and particle style also affect rendering cost.
- **Experimental** also enables Free flight in the 3D scene settings. Enter from the
  current orbit view, then look and move through the scene. Return to Orbital to recover the
  orbital pose. Free flight suspends automatic orbit. Type a position, angle or zoom
  and press Enter to apply it or Escape to discard the unfinished edit.
- **Undo / Redo** retain 50 committed edits. Each slider drag, camera gesture or group of
  wheel events is one edit. Automatic orbit, simulation time, trails and preferences are
  outside history: undo and cancellation restore authored values, not the runtime population,
  phase or trail pixels already affected by live previews. **Reset document** restores parameters,
  projection, camera, range and system-aware appearance; preferences and capture choices remain.

During playback, slider and camera gestures let existing trails fade naturally. Theme and
projection changes, recentering, resizing, and scene restarts start with a clean canvas.
While paused, changes to speed, auto-orbit, ring fade and spawn interval preserve the displayed frame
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

| Key / gesture           | Action                                                                     |
| ----------------------- | -------------------------------------------------------------------------- |
| Space                   | Play / pause outside interactive controls                                  |
| P                       | Open / close Edit                                                          |
| 2 / 3                   | Choose projection                                                          |
| ?                       | Help and preferences                                                       |
| F / H                   | Full screen / hide or show UI                                              |
| R / S                   | Variation / save current PNG outside Free flight controls                  |
| 0 / double-click canvas | Recenter camera in 3D                                                      |
| Ctrl/Cmd+Z              | Undo                                                                       |
| Ctrl/Cmd+Shift+Z        | Redo                                                                       |
| Ctrl+Y                  | Redo                                                                       |
| Escape                  | Cancel export, close dialog/panel, or restore UI                           |
| Drag / swipe canvas     | Orbit or look around in 3D                                                 |
| Two-finger drag         | Pan in Free flight                                                         |
| Wheel / pinch canvas    | Zoom in 3D with an unmodified wheel or a touchscreen pinch                 |
| Arrows / + / −          | Turn / zoom with the canvas focused in 3D                                  |
| W/S, A/D, Q/E           | Move forward/back, left/right, down/up with the Free flight canvas focused |

With the Free flight canvas focused, **S** moves backwards. Use **Capture** to save a PNG.
Disabling character shortcuts also disables the flight keys. Arrows and zoom still work.

Use Presets and Edit in the bottom bar to open or switch inspector pages. Each page keeps its
scroll position. Escape or pressing the active button closes the inspector and restores focus
to that button. Escape in a numeric field first restores its previous value. After
the final Undo or Redo, focus moves to the opposite action in the same group. The 3D canvas
description includes the last camera setting and auto-orbit state.
Form controls retain typing and native undo. Open dialogs contain focus and suppress
unrelated shortcuts. Help allows disabling character shortcuts and enabling a performance
readout beside the artwork (FPS and particle count while playing, particle count while paused).
Performance sampling excludes time spent in a background tab. Primary editor controls retain
44px hit areas. Budget warnings change only when crossing the limit.

## Save and share

Edits save locally when committed. A valid configuration link takes precedence over local storage,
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

Documents use `orbital-canvas:document:v2` and preferences use
`orbital-canvas:preferences:v2`. Opening a saved composition or link performs zero writes.
An unreadable saved composition opens defaults with a diagnostic. When an edit would
replace a document or preferences that could not be read or normalized without loss,
the editor verifies an exact copy of the original under a numbered recovery key
such as `orbital-canvas:document:v2:recovery:1`. If the copy fails, the editor blocks the save.

### Configuration links

The URL fragment is case sensitive and requires the `v=2` marker. For example:

```text
#v=2&view=2d&range=experimental&numPoints=180&planeAngle=45&innerRatio=30&ringSpacing=8&orbit=0
```

All other keys are optional and omitted fields use document defaults. Numeric scene parameters
are finite numbers in display units, clamped and rounded to the step grid for the chosen range.
Camera angles use degrees in links. Orbital yaw wraps, pitch is bounded to ±89°, and zoom
to 0.25–3. Free flight wraps all three angles and offers optical zoom from 0.1 to 8. The
canonical parameter domains, defaults and steps are defined by
[`PARAMETERS`](src/model/parameters.js).

| Keys                                                   | Display units or values                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `view`                                                 | `2d`, `3d`                                                          |
| `range`                                                | `safe`, `experimental`                                              |
| `appearance`                                           | `dark`, `light`                                                     |
| `spawn`                                                | `generative`, `static`                                              |
| `numPoints`, `maxRings`, `ringCount`                   | Integer counts                                                      |
| `planeAngle`, `yaw`, `pitch`                           | Degrees                                                             |
| `freeYaw`, `freePitch`, `roll`                         | Degrees                                                             |
| `mode`                                                 | `orbit`, `free` (Experimental)                                      |
| `x`, `y`, `z`                                          | Free camera position in world units                                 |
| `innerRatio`, `ringSpacing`                            | Percentages (e.g. `8` means 8%)                                     |
| `speed`                                                | Radians per second                                                  |
| `size`, `lineWidth`                                    | Logical artwork units                                               |
| `chordAlpha`                                           | Opacity fraction                                                    |
| `circleInterval`, `trailHalfLife`, `fadeDuration`      | Seconds                                                             |
| `edgeFrequency`                                        | Milliseconds                                                        |
| `zoom`, `freeZoom`                                     | Dimensionless camera scale                                          |
| `color`                                                | `auto` or URL-encoded `#RRGGBB`, e.g. `%23ffffff`                   |
| `shape`                                                | `disc`, `icosahedron`, `triangle`, `square`, `diamond`, `wireframe` |
| `chromaticChords`, `continuousChords`, `glow`, `orbit` | `0`, `1`                                                            |

Unknown or duplicate keys and malformed values reject the entire link and identify the
invalid field. An invalid link opens system-aware defaults and leaves the saved document intact.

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

Enter a duration in seconds that resolves to whole frames, or specify an exact positive
frame count at **24 / 30 / 60 / 120 FPS**. The summary shows both units, rounding only the
displayed seconds. For a cut of 1,829 frames at 60 FPS the last visible index is 1,828.
When a duration cannot be expressed as whole frames, Capture keeps the seconds value and
offers the nearest positive whole-frame choices and their exact durations. The default is
6 seconds at 30 FPS. The dialog validates duration as you type and saves valid changes
when you commit the field. Press Escape while editing to restore the last confirmed
frame count. Press Escape again to close Capture. The dialog recommends a pixel-frame workload of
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

Editor video exports run in a temporary worker with OffscreenCanvas and WebCodecs. Each
frame is drawn at `index / fps`. The automatic chord period uses the integer frame index
and FPS, so a change every 200 ms at 60 FPS lands on frame 12. If no encoder can handle
the requested capture, the dialog reports the reason and PNG remains available.

Cancel or Escape terminates a worker immediately, including during probes and finalization.
Late messages cannot download files. Success, failure and cancellation release resources
and allow another export. Destroying the app cancels capture without resuming animation.

The Mediabunny patch closes sources after failed finalization while preserving the original
error. Cleanup failures are logged separately. It covers the app's `BufferTarget` pipeline.

## Render a directed sequence

The local CLI runs the production build in headless Chromium and uses the same fixed-step
frame renderer as Capture. Install the pinned browser with `npx playwright install chromium`.
Run `npm run build` before the first render and after changing the engine or switching
revisions. The CLI reuses `dist/` for each render. The `master` target also requires FFmpeg on PATH.

```bash
npm run --silent render -- list
npm run --silent render -- schema render
jq '{target:"video",out:"piece.mp4",job:.}' piece.json > request.json
npm run --silent render -- call check --input request.json
npm run --silent render -- call render --input request.json
jq '{target:"layers",out:"passes",module:"direction.mjs",job:.}' piece.json | node scripts/render.js call render --input -
jq '{target:"master",out:"piece.mkv",job:.}' piece.json | node scripts/render.js call render --input -
```

To try a complete example, run the following from the project root after building.

```bash
node scripts/render.js call check --input docs/directed-preview.json
node scripts/render.js call render --input docs/directed-preview.json
```

[The example](docs/directed-preview.json) follows a camera turn and switches connections
between frames 59 and 60. Expect one `wrapped` warning for the final yaw of 4.25 radians.
The turn continues across π and the camera stores the equivalent orientation in its
usual interval. Compare frames 59 and 60 in `orbit-review/sheet.png` and watch
`orbit-review/preview.mp4`. To render the same interval at full resolution, change
`target` to `master`, remove `sheetFrames`, and choose a new `.mkv` output.

**Copy render job** exports the composition, dimensions, FPS and frame count.
Use it as `job` in the request, preserving the model units. If clipboard access
fails, copy the JSON from the displayed field. The examples use jq to wrap that JSON.

`check` validates the job without reading `dist/`, starting a browser or encoder,
importing a direction module or creating an output. It checks that `module` exists.
Video defaults to MP4 when `out` is absent. A `.webm` path selects WebM.
Each invocation prints one JSON response. Read `result.job` after a check,
`result.output` after a render or `error.path` for the invalid field in the request
(for example, `/job/fps`).
Exit 0 means success, 2 invalid input and 1 a failed, interrupted or conflicting render.
Check the destination before retrying an interrupted render.

- **Video** exports the opaque `composite` only. It uses the Capture codec probes,
  even-dimension limit and memory guards. MP4 requests H.264 through 60 FPS and allows
  AV1 at 120 FPS. WebM tries VP9 then VP8.
- **Preview** writes a new directory containing `preview.mp4` (through 60 FPS) or
  `preview.webm` (120 FPS) and `sheet.png`. It draws the composite once at the original FPS,
  fitting it to a 640-pixel long edge with even dimensions. Up to twelve evenly spaced
  frames are labelled with their original indices. For specific frames, set `sheetFrames`
  on the request to one to twelve strictly increasing indices inside the output range.
  Preview uses the video memory guards. Audio and final editing are external.
- **Layers** writes indexed PNGs such as `passes/edges/000000.png`. By default it exports
  `background`, `particles` and `edges`. Set `layers` to choose from those names and
  `composite`. Particles and edges have transparent backgrounds and separate trails.
- **Master** streams a lossless FFV1/BGRA Matroska file. It uses the composite by default.
  Set `"layers": ["particles"]` or `"layers": ["edges"]` to export a master with alpha.

Create the parent directory first and choose an unused output path. A successful render
publishes the finished file or set of layers. Ctrl+C cancels the job. Layers and master
write progressively and can exceed the in-memory video limits. Allow disk space for the
entire output and memory for each requested canvas.

### Rendering a range

Set `"range": { "start": 210, "end": 340 }` alongside `job` to output frames 210
through 339. Omit it for all visible frames. Start and end are integers satisfying
`0 <= start < end <= job.frameCount`. Validation still covers the full score.
The renderer advances and draws from the beginning of pre-roll, including any direction
callbacks, so trails, births and camera motion match a full run. It stops before `end`.
A late cut still pays for that prefix. PNG filenames and direction indices stay absolute.
Video and master timestamps start at zero. `check` reports the selected video length
separately from the original `job.frameCount`.

### Job and direction module

Save this example as `piece.json`:

```json
{
  "width": 1080,
  "height": 1920,
  "fps": 60,
  "frameCount": 1829,
  "preRollFrames": 120,
  "population": "intro",
  "document": {
    "rangeMode": "experimental",
    "parameters": { "numPoints": 144, "fadeDuration": 0.4 }
  },
  "events": [{ "at": 1.5, "patch": { "parameters": { "planeAngle": 0.35 } } }],
  "births": [-1, 0, 0.47619047619047616, 0.9523809523809523]
}
```

The document uses model units, including radians for scene and camera angles, fractions
for opacity and ratios, and milliseconds for `edgeFrequency`. Omitted fields use the editor's
defaults. For Free flight, set `rangeMode` to `experimental` and supply a camera such as
`{ "mode": "free", "z": 4, "freePitch": 0.1, "freeZoom": 1.2 }`.

An event uses exactly one time coordinate, either `"frame": 56` for an integer frame
or `"at": 0.941` for seconds relative to the first visible frame. Seconds can land
between frames. For births use seconds or frame objects, for example
`"births": [{ "frame": -1 }, 0, 0.47619047619047616, { "frame": 56 }]`.
At one instant, the renderer samples the tracks first, then applies explicit edits
in declaration order, then processes births. An explicit `births` list controls the generative scene completely,
including silence when the list is empty. Omit it for periodic births. For 126 BPM use
birth times calculated as `i * 10 / 21` seconds, which bypass the slider's 0.1 s grid.
Timed edits can change the camera, style and live parameters. Set the spawn mode and
static population in the initial document. A timed range change that would clamp the
static population would restart the scene, so choose a starting count supported by both ranges.

Pre-roll draws hidden frames before index zero to prepare the simulation and trails.
`population` selects `full` or `intro` for the starting generative population. All outputs use
visible indices from zero through `frameCount - 1`. Schedule events and births between
`-preRollFrames / fps` and `(frameCount - 1) / fps`, inclusive.

### Precision and tracks

Jobs default to `"precision": "grid"`, using the editor steps. For example, a
`trailHalfLife` of 0.004 seconds rounds to zero. Set `"precision": "continuous"` inside
`job` to keep fractional values throughout the initial document, events and curve samples.
Both modes enforce bounds, integer point and ring counts, and camera constraints.
The editor, presets and saved documents keep their usual steps.

Both `check` and `render` return `warnings` grouped by field and adjustment
(`rounded`, `clamped`, `wrapped` or `normalized`). Each group includes a count
and up to three examples with requested and effective values. Counts cover authored
values, including keys and implicit range changes, even when the effective value
stays the same. Intermediate samples are not enumerated. The returned job keeps
its authored events and keys so it can be rendered again.

A track specifies one field, an interpolation and one or more keys. Key frames
must strictly increase and can include negative pre-roll indices. Multiple segments
on an axis must have disjoint frame spans. To cut sharply, end one segment on
frame 55 and start another on frame 56. Outside each span the track stops writing.
Its last value persists until an edit or another source of motion changes it.

- `step` holds the previous key, `linear` interpolates at constant speed and
  `smooth` uses monotone cubic Hermite interpolation with zero endpoint and reversal
  velocities. The renderer interpolates authored values before applying the job's precision.
- Use `yaw`, `pitch`, `zoom`, `x`, `y`, `z`, `freeYaw`, `freePitch`, `roll` or
  `freeZoom`, each prefixed with `camera.`. Angles interpolate as written in radians,
  including full turns, before camera wrapping. A yaw track controls orbit yaw while
  active. Automatic orbit can resume after the last key.
- Use `parameters.` with `planeAngle`, `innerRatio`, `speed`, `size`, `lineWidth`,
  `chordAlpha` or `trailHalfLife`. A sampled speed applies to the next time interval.
  Use events for discrete edits such as projection or appearance.
- Set `job.edgeStride` for an initial connection pattern or use a `step` track with
  field `edgeStride`. A positive integer selects the stride and a key value of `null`
  restores automatic connections. A direction module can override the stride for a
  single frame. Validation checks the integer ahead of time. The upper limit depends
  on the participating points when chords are drawn, so a runtime error includes the
  affected frame index.

### Direction modules

Use a trusted local ES module for direction. Its default export runs in Chromium after each
simulation step and before drawing. The function can be async. Its argument contains
`index`, `time`, `simulationTime`, `document` and `points`. During pre-roll, `index` and
`time` are negative. `simulationTime` starts at zero for the first simulated frame.
Read `points` during the callback to obtain a detached list of native positions, in ring
creation order and then particle order. The native ID is `ringSequence:particleIndex`.
Returning a `points` array replaces the positions for this drawing only. Each point has a
unique string or numeric `id`, finite `x`, `y`, `z`, and `opacity` between zero and one.
Array order controls the chords.

```js
export default function direct({ index, points }) {
  const visible = points.filter(({ opacity }) => opacity > 0);
  if (visible.length < 2) return {};
  const edgeStride = index < 120 ? 16 : 8;
  return { edgeStride: Math.min(edgeStride, visible.length - 1) };
}
```

`edgeStride` counts positions with positive opacity before camera clipping. With `n` such
points, choose an integer from 1 to `n - 1`. For example, on 144 points, strides 16 and 8
trace 16 cycles of 9 and 8 cycles of 18 without resetting the scene. Fewer than two points
produce no chords. Omit the stride for the automatic pattern. A returned `background`,
`particles` or `edges` boolean can suppress that drawing operation for the current frame.
Existing trails still decay. Transparent passes use float16 canvases when available.
On 8-bit canvases, small fades are grouped and faint residual pixels can remain.

In JavaScript with OffscreenCanvas, import
[`renderFrames(job, direct?, options?)`](src/capture/render-frames.js) and use `for await` to consume
`{ index, time, simulationTime, canvases }`. Finish reading each requested canvas before
advancing the iterator, since the renderer reuses the same canvas for subsequent frames.
Use `renderFrames(job, undefined, { range: { start: 210, end: 340 } })` for a slice
with absolute `index`, `time` and `simulationTime` values.

## Development and verification

`src/model/` owns the canonical document, parameter domains, presets and authored transactions.
`src/core/` owns geometry, population, timing and budgets. `src/view/` owns the independent
artwork engine, camera, projection and renderer. `src/capture/` owns frame scheduling, video
policy, the worker and encoding. `src/ui/` owns DOM controls, layout, playback and persistence.
`scripts/render.js` orchestrates headless Chromium and local output files.

The renderer fits a 720-unit logical space to the artwork rectangle. Camera zoom and geometry
are dimensionless. Ring orientation is `seq × planeAngle` modulo a full turn; radial slots
cycle separately. Simulation advances through bounded `dt`, with cached trigonometry and time-based trail
half-life. Spawns are resolved at their scheduled instants; interval edits schedule a new
deadline. Outgoing rings fade from their actual opacity, including rings still appearing.

```bash
npm run lint
npm run typecheck
npm run format:check
npm test
npm run build
```

Unit tests run serially with one worker. They cover simulation, geometry, authored history,
camera interaction, feedback, persistence, limits and capture failures, including the installed
Mediabunny cleanup patch. DOM controls and user interactions are exercised by browser tests.
Pre-commit runs lint, formatting and tests.

Browser checks require the pinned Playwright browsers, `ffprobe` and `ffmpeg` for decoding
and lossless master verification.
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
Chromium also runs the CLI, including a 1,829-frame WebM, transparent pre-roll and
pixel comparison between FFV1 and the corresponding PNG sequence.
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
