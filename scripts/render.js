import { spawn } from 'node:child_process';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { prepareRenderJob } from '../src/capture/render-job.js';

const BUILD = fileURLToPath(new URL('../dist', import.meta.url));
const ORIGIN = 'https://orbital.test';
const USAGE = `npm run render -- <job.json> --target video|layers|master --out <path> [--module <direction.mjs>]

npm run --silent render -- <job.json> --target video|layers|master --check [--out <path>] [--module <direction.mjs>]

Rendering requires npm run build and a new output path. --check prints the effective JSON job
without a build or browser. For video without an output path, it checks MP4.
  video   Opaque composite in an .mp4 or .webm file
  layers  Directory of numbered PNGs for each selected layer
  master  One layer in a lossless .mkv file (requires FFmpeg)

The optional direction module runs in Chromium for each simulated frame.`;

function parseCommand(args) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      target: { type: 'string' },
      out: { type: 'string' },
      module: { type: 'string' },
      check: { type: 'boolean' },
    },
  });
  if (values.help) return null;
  if (
    positionals.length !== 1 ||
    (!values.out && !values.check) ||
    !['video', 'layers', 'master'].includes(values.target)
  )
    throw new Error(USAGE);
  return {
    input: resolve(positionals[0]),
    target: values.target,
    output: values.out ? resolve(values.out) : undefined,
    check: Boolean(values.check),
    module: values.module ? resolve(values.module) : undefined,
  };
}

async function assertAbsent(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(`The output already exists: ${path}`);
}

function localAsset(path, root) {
  const child = relative(root, path);
  return child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child);
}

async function routeAsset(route, build, moduleDirectory) {
  const url = new URL(route.request().url());
  if (url.origin !== ORIGIN) return route.abort();
  const [, scope, ...parts] = url.pathname.split('/');
  const root = scope === 'build' ? build : scope === 'module' ? moduleDirectory : null;
  if (!root || !parts.length) return route.abort();
  let path;
  try {
    path = await realpath(join(root, ...parts.map(decodeURIComponent)));
  } catch {
    return route.fulfill({ status: 404 });
  }
  if (!localAsset(path, root)) return route.abort();
  const javascript = ['.js', '.mjs'].includes(extname(path));
  await route.fulfill({ path, ...(javascript && { contentType: 'text/javascript' }) });
}

function startMaster(file, fps, controller) {
  const child = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-n',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-c:v',
      'png',
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'ffv1',
      '-level',
      '3',
      '-pix_fmt',
      'bgra',
      '-fps_mode',
      'passthrough',
      '-f',
      'matroska',
      file,
    ],
    { signal: controller.signal, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }
  );
  let stderr = '';
  let spawnError;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text) => (stderr = (stderr + text).slice(-4096)));
  child.stdin.on('error', () => {
    // The write callback handles pipe errors together with ffmpeg's diagnosis.
  });
  child.on('error', (error) => (spawnError = error));
  const done = new Promise((resolve, reject) => {
    child.once('close', (code, killedBy) => {
      if (code === 0) resolve();
      else if (spawnError?.code === 'ENOENT')
        reject(new Error('FFmpeg is required for the master target and was not found on PATH.'));
      else
        reject(spawnError ?? new Error(stderr.trim() || `FFmpeg exited with ${killedBy ?? code}.`));
    });
  });
  // An async direction callback may still be waiting when the writer fails.
  void done.catch((error) => controller.abort(error));
  return {
    async write(bytes) {
      try {
        await new Promise((resolve, reject) => {
          child.stdin.write(bytes, (error) => (error ? reject(error) : resolve()));
        });
      } catch (error) {
        await done;
        throw error;
      }
    },
    async finish() {
      child.stdin.end();
      await done;
    },
    async close() {
      if (child.exitCode === null && !child.killed) child.kill();
      await done.catch(() => {});
    },
  };
}

async function publish(staged, output, directory) {
  if (!directory) {
    // Creating a hard link is atomic and refuses an existing path, including a symlink.
    await link(staged, output);
    return;
  }
  // Reserve the directory only after all layers have completed. rename then
  // installs the whole tree in one step and refuses to replace a non-empty directory.
  await mkdir(output);
  try {
    await rename(staged, output);
  } catch (error) {
    await rmdir(output).catch(() => {});
    throw error;
  }
}

function outputContainer(target, output) {
  const container = output ? extname(output).slice(1).toLowerCase() : undefined;
  if (target === 'video' && container !== undefined && !['mp4', 'webm'].includes(container))
    throw new Error('Choose an .mp4 or .webm output for the video target.');
  if (target === 'master' && container !== undefined && container !== 'mkv')
    throw new Error('Choose an .mkv output for the master target.');
  return target === 'video' ? (container ?? 'mp4') : undefined;
}

async function directionSource(module) {
  if (!module) return null;
  const source = await realpath(module).catch(() => null);
  if (!source || !['.js', '.mjs'].includes(extname(source)) || !(await lstat(source)).isFile())
    throw Object.assign(new Error('Choose an existing .js or .mjs direction module.'), {
      path: '/module',
    });
  return source;
}

async function run({ job, target, container, output, source }, controller) {
  const { signal } = controller;
  await assertAbsent(output);
  const build = await realpath(BUILD).catch(() => null);
  if (!build || !(await lstat(join(build, 'render.html')).catch(() => null))?.isFile())
    throw new Error('Run npm run build to prepare the editor and renderer.');
  const moduleUrl = source ? `${ORIGIN}/module/${encodeURIComponent(basename(source))}` : null;
  const { chromium } = await import('@playwright/test');
  const digits = Math.max(6, String(job.frameCount - 1).length);

  const temp = await mkdtemp(join(dirname(output), '.orbital-render-'));
  const stage = join(temp, 'output');
  let browser;
  let master;
  let pending;
  const closeBrowser = () => {
    void browser?.close().catch(() => {});
  };
  signal.addEventListener('abort', closeBrowser, { once: true });
  try {
    signal.throwIfAborted();
    if (target === 'layers') await mkdir(stage);
    browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false });
    signal.throwIfAborted();
    const page = await browser.newPage();
    await page.route('**/*', (route) => routeAsset(route, build, source && dirname(source)));
    const write = async (data, index, layer) => {
      signal.throwIfAborted();
      if (!(data instanceof Uint8Array)) throw new Error('Invalid frame bytes from Chromium.');
      if (target === 'video') {
        await writeFile(stage, data, { signal, flag: 'wx' });
        return;
      }
      if (!Number.isSafeInteger(index) || index < 0 || !job.layers.includes(layer))
        throw new Error('Invalid frame index or layer from Chromium.');
      if (target === 'master') {
        master ??= startMaster(stage, job.fps, controller);
        await master.write(data);
        return;
      }
      const directory = join(stage, layer);
      if (index === 0) await mkdir(directory);
      const filename = String(index).padStart(digits, '0') + '.png';
      await writeFile(join(directory, filename), data, { signal, flag: 'wx' });
    };
    await page.exposeFunction('orbitalWrite', (...args) => (pending = write(...args)));
    await page.goto(`${ORIGIN}/build/render.html`);
    await page.evaluate((request) => globalThis.orbitalRender(request), {
      job,
      target,
      container,
      moduleUrl,
    });
    await master?.finish();
    signal.throwIfAborted();
    await publish(stage, output, target === 'layers');
  } catch (error) {
    throw signal.aborted ? signal.reason : error;
  } finally {
    signal.removeEventListener('abort', closeBrowser);
    try {
      await master?.close();
    } finally {
      await browser?.close().catch(() => {});
      await pending?.catch(() => {});
      await rm(temp, { recursive: true, force: true });
    }
  }
}

if (import.meta.main) {
  const controller = new AbortController();
  const args = process.argv.slice(2);
  const separator = args.indexOf('--');
  const checking = (separator < 0 ? args : args.slice(0, separator)).includes('--check');
  const cancel = (name) => {
    if (controller.signal.aborted) return;
    process.exitCode = name === 'SIGINT' ? 130 : 143;
    controller.abort(new Error('Render cancelled.'));
  };
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  try {
    const command = parseCommand(args);
    if (!command) console.log(USAGE);
    else {
      const container = outputContainer(command.target, command.output);
      const input = JSON.parse(
        await readFile(command.input, { encoding: 'utf8', signal: controller.signal })
      );
      const { job, video } = prepareRenderJob(input, { target: command.target, container });
      const source = await directionSource(command.module);
      if (command.check) console.log(JSON.stringify({ valid: true, job, video }, null, 2));
      else {
        await run({ ...command, job, container, source }, controller);
        console.log(command.output);
      }
    }
  } catch (error) {
    if (checking)
      console.log(
        JSON.stringify(
          { valid: false, errors: [{ path: error.path ?? '/', message: error.message }] },
          null,
          2
        )
      );
    else console.error(error.path ? `${error.path}: ${error.message}` : error.message);
    process.exitCode ||= 1;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}
