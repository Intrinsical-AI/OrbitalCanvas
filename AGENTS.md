# Orbital Canvas

- Use Node.js 24 and npm; install from `package-lock.json` with `npm ci`. The pinned
  Mediabunny cleanup patch runs during installation. Do not change dependencies casually.
- `src/model/` owns the document, parameters and authored history; `src/core/` owns
  simulation; `src/view/` owns projection and rendering; `src/capture/` owns worker
  encoding; `src/ui/` owns browser interaction and persistence. Preserve those boundaries.
- Preserve the artistic inventory in `resources/`, the preset definitions and any local
  recordings. Visual tests generate receipts outside the repository, not replacement assets.
- Run `npm run lint`, `npm run format:check`, `npm test`, and `npm run build`.
- `npm run smoke -- --project=chromium` builds current source before browser checks.
  Once built, `npm run smoke:dist -- --project=chromium` tests that exact artifact;
  use the same command for Firefox and WebKit, sequentially. CI uses the `:dist` entry points.
- `npm run visuals` builds and generates previews; `npm run visuals:dist` reuses the artifact.
  Keep browser outputs in `/tmp` or another directory outside the repo (`ORBITAL_ARTIFACTS`).
- Distinguish a passing unit/build gate from actual browser and physical-device acceptance.
  See [README.md](README.md) for product contracts and verification details.
