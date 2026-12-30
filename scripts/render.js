import { RANGE, SHEET_FRAMES } from '../src/capture/output.js';
import { parseJson } from '../src/model/json.js';
import { spawn } from 'node:child_process';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { checkFields, invalid } from '../src/capture/validation.js';
import { prepareRenderJob, RENDER_JOB, TARGET_CONSTRAINTS } from '../src/capture/render-job.js';

const BUILD = fileURLToPath(new URL('../dist', import.meta.url));
const ORIGIN = 'https://orbital.test';
const operations = [
  {
    name: 'check',
    description: 'Validate and resolve a render job without a build or browser.',
    access: 'read',
    scope: 'job',
  },
  {
    name: 'render',
    description: 'Publish a video, preview, master or numbered layers to a new path.',
    access: 'execute',
    scope: 'job',
  },
];
const targets = ['video', 'layers', 'master', 'preview'];
const text = { type: 'string', minLength: 1 };
const requestFields = {
  job: RENDER_JOB,
  target: { enum: targets },
  out: text,
  module: text,
  range: RANGE,
  sheetFrames: SHEET_FRAMES,
};
const schema = 'https://json-schema.org/draft/2020-12/schema';

function describe(operation) {
  const render = operation.name === 'render';
  return {
    ...operation,
    input_schema: {
      $schema: schema,
      type: 'object',
      additionalProperties: false,
      required: render ? ['job', 'target', 'out'] : ['job', 'target'],
      properties: requestFields,
      allOf: TARGET_CONSTRAINTS,
    },
    example_input: {
      job: { width: 640, height: 360, fps: 30, frameCount: 30 },
      target: 'video',
      ...(render ? { out: 'demo.mp4' } : {}),
    },
    output_schema: {
      $schema: schema,
      type: 'object',
      oneOf: [
        {
          required: ['outcome', 'result', 'warnings'],
          properties: {
            outcome: { const: 'success' },
            warnings: {
              type: 'array',
              items: {
                type: 'object',
                required: ['code', 'field', 'count', 'examples'],
                properties: {
                  code: { enum: ['rounded', 'clamped', 'wrapped', 'normalized'] },
                  field: text,
                  count: { type: 'integer', minimum: 1 },
                  examples: { type: 'array', maxItems: 3, items: { type: 'object' } },
                },
              },
            },
            result: render
              ? {
                  type: 'object',
                  required: ['output', 'target'],
                  properties: {
                    output: text,
                    target: { enum: targets },
                    range: RANGE,
                    sheetFrames: SHEET_FRAMES,
                  },
                }
              : {
                  type: 'object',
                  required: ['job'],
                  properties: {
                    job: RENDER_JOB,
                    video: { type: 'object' },
                    range: RANGE,
                    sheetFrames: SHEET_FRAMES,
                  },
                },
          },
        },
        {
          required: ['outcome', 'error'],
          properties: {
            outcome: { enum: ['error', 'conflict', 'uncertain'] },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: text, message: text, path: text },
            },
          },
        },
      ],
    },
  };
}

function readRequest(path) {
  if (path === undefined) return {};
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(
    readFileSync(path === '-' ? 0 : path)
  );
  return parseJson(raw);
}

async function execute(args, controller) {
  const [action, name, flag, path] = args;
  if (action === 'list' && args.length === 1) return { result: { operations } };
  const operation = operations.find((item) => item.name === name);
  if (!operation) throw new Error('Choose an operation from list.');
  if (action === 'schema' && args.length === 2) return { result: describe(operation) };
  if (action !== 'call' || !(args.length === 2 || (args.length === 4 && flag === '--input')))
    throw new Error('Use list, schema NAME or call NAME [--input FILE|-].');
  const data = readRequest(path);
  checkFields(data, Object.keys(requestFields), '');
  if (!targets.includes(data.target)) invalid('/target', `Choose one of: ${targets.join(', ')}.`);
  for (const key of ['module', 'out']) {
    if (
      (key in data || (key === 'out' && name === 'render')) &&
      (typeof data[key] !== 'string' || !data[key])
    )
      invalid('/' + key, 'Expected a path.');
  }
  const { target } = data;
  const output = data.out ? resolve(data.out) : undefined;
  const container = outputContainer(target, output);
  let prepared;
  try {
    prepared = prepareRenderJob(data.job, {
      target,
      container,
      range: data.range,
      sheetFrames: data.sheetFrames,
    });
  } catch (error) {
    if (!/^\/(range|sheetFrames)(\/|$)/.test(error.path))
      error.path = error.path && error.path !== '/' ? '/job' + error.path : '/job';
    throw error;
  }
  const { job, video, warnings, range, sheetFrames } = prepared;
  const selection = {
    ...(data.range !== undefined && { range }),
    ...(sheetFrames && { sheetFrames }),
  };
  const source = await directionSource(data.module);
  if (name === 'check') return { result: { job, video, ...selection }, warnings };
  try {
    await run(
      { job, target, container: video?.container, output, source, range, sheetFrames },
      controller
    );
  } catch (error) {
    error.operational = true;
    throw error;
  }
  return { result: { output, target, ...selection }, warnings };
}

async function assertAbsent(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw Object.assign(new Error('The output already exists: ' + path), { code: 'EEXIST' });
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
    { signal: controller.signal, stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true }
  );
  let spawnError;
  child.stdin.on('error', () => {
    // The write callback handles pipe errors together with ffmpeg's diagnosis.
  });
  child.on('error', (error) => (spawnError = error));
  const done = new Promise((resolve, reject) => {
    child.once('close', (code, killedBy) => {
      if (code === 0) resolve();
      else if (spawnError?.code === 'ENOENT')
        reject(new Error('FFmpeg is required for the master target and was not found on PATH.'));
      else reject(spawnError ?? new Error(`FFmpeg exited with ${killedBy ?? code}.`));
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
    invalid('/out', 'Choose an .mp4 or .webm output for the video target.');
  if (target === 'master' && container !== undefined && container !== 'mkv')
    invalid('/out', 'Choose an .mkv output for the master target.');
  return target === 'video' ? (container ?? 'mp4') : undefined;
}

async function directionSource(module) {
  if (!module) return null;
  const source = await realpath(module).catch(() => null);
  if (!source || !['.js', '.mjs'].includes(extname(source)) || !(await lstat(source)).isFile())
    invalid('/module', 'Choose an existing .js or .mjs direction module.');
  return source;
}

async function run({ job, target, container, output, source, range, sheetFrames }, controller) {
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
    const directoryOutput = target === 'layers' || target === 'preview';
    if (directoryOutput) await mkdir(stage);
    browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false });
    signal.throwIfAborted();
    const page = await browser.newPage();
    await page.route('**/*', (route) => routeAsset(route, build, source && dirname(source)));
    const write = async (data, index, layer) => {
      signal.throwIfAborted();
      if (!(data instanceof Uint8Array)) throw new Error('Invalid frame bytes from Chromium.');
      if (target === 'video' || target === 'preview') {
        const file =
          target === 'video'
            ? stage
            : join(stage, layer === 'sheet' ? 'sheet.png' : 'preview.' + container);
        await writeFile(file, data, { signal, flag: 'wx' });
        return;
      }
      if (
        !Number.isSafeInteger(index) ||
        index < range.start ||
        index >= range.end ||
        !job.layers.includes(layer)
      )
        throw new Error('Invalid frame index or layer from Chromium.');
      if (target === 'master') {
        master ??= startMaster(stage, job.fps, controller);
        await master.write(data);
        return;
      }
      const directory = join(stage, layer);
      if (index === range.start) await mkdir(directory);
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
      range,
      sheetFrames,
    });
    await master?.finish();
    signal.throwIfAborted();
    await publish(stage, output, directoryOutput);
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
  const cancel = () => controller.abort(new Error('Render cancelled.'));
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  try {
    const { result, warnings = [] } = await execute(process.argv.slice(2), controller);
    console.log(JSON.stringify({ outcome: 'success', result, warnings }));
  } catch (error) {
    const outcome = controller.signal.aborted
      ? 'uncertain'
      : error.code === 'EEXIST'
        ? 'conflict'
        : 'error';
    const detail = {
      code: error.code ?? (error.operational ? 'render_failed' : 'invalid_input'),
      message: error.message,
      path: error.path ?? '/',
    };
    console.log(JSON.stringify({ outcome, error: detail }));
    console.error(error.message);
    process.exitCode = error.operational || controller.signal.aborted ? 1 : 2;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}
