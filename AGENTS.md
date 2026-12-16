# Orbital Canvas

- Use Node.js 24 and npm; install from `package-lock.json` with `npm ci`. The pinned
  Mediabunny cleanup patch runs during installation. Do not change dependencies casually.
- `src/model/` owns the document, parameters and authored history. `src/core/` owns
  simulation and `src/view/` owns projection and rendering. `src/capture/` shares frame
  scheduling and video encoding between the editor worker and the CLI. Keep filesystem
  and FFmpeg work in `scripts/render.js`, browser interaction and persistence in `src/ui/`.
- Preserve the artistic inventory in `resources/`, the preset definitions and any local
  recordings. Visual tests generate receipts outside the repository, not replacement assets.
- Run `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm test`, and
  `npm run build`.
- `npm run smoke -- --project=chromium` builds current source before browser checks.
  Once built, `npm run smoke:dist -- --project=chromium` tests that exact artifact;
  use the same command for Firefox and WebKit, sequentially. CI uses the `:dist` entry points.
  Chromium also exercises the CLI. The browser suite uses `ffmpeg` and `ffprobe` on PATH.
- `npm run visuals` builds and generates previews; `npm run visuals:dist` reuses the artifact.
  Keep browser outputs in `/tmp` or another directory outside the repo (`ORBITAL_ARTIFACTS`).
- Distinguish a passing unit/build gate from actual browser and physical-device acceptance.
  See [README.md](README.md) for product contracts and verification details.
