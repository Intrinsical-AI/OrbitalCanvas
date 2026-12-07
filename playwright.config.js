import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright clears its outputDir at startup. Always use a fresh child outside the repo,
// even when the caller supplies an artifact root; never target the artistic inventory.
const artifactRoot = resolve(process.env.ORBITAL_ARTIFACTS ?? tmpdir());
const relativeRoot = relative(fileURLToPath(new URL('.', import.meta.url)), artifactRoot);
if (
  !relativeRoot ||
  (!isAbsolute(relativeRoot) && relativeRoot !== '..' && !relativeRoot.startsWith('..' + sep))
)
  throw new Error('ORBITAL_ARTIFACTS must point outside the repository.');
const runId = process.env.ORBITAL_TEST_RUN_ID ?? `${process.pid}-${Date.now()}`;
if (!/^\d+-\d+$/.test(runId)) throw new Error('Invalid artifact run identifier.');
process.env.ORBITAL_TEST_RUN_ID = runId;
const outputDir = join(artifactRoot, `orbital-browser-${runId}`);
const baseURL = 'http://127.0.0.1:4173/acceptance/subpath/';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 150000,
  expect: { timeout: 20000 },
  outputDir,
  reporter: [['line'], ['json', { outputFile: join(outputDir, 'summary.json') }]],
  use: {
    baseURL,
    viewport: { width: 1100, height: 700 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    acceptDownloads: true,
    screenshot: 'only-on-failure',
    trace: { mode: 'retain-on-failure', screenshots: false, snapshots: false },
  },
  projects: ['chromium', 'firefox', 'webkit'].map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
  webServer: {
    command:
      'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --base /acceptance/subpath/',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
