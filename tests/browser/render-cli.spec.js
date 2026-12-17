import { expect, test } from '@playwright/test';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
function command(input, target, out, module) {
  const request = join(dirname(input), '..', 'request.json');
  writeFileSync(
    request,
    JSON.stringify({ job: JSON.parse(readFileSync(input, 'utf8')), target, out, module })
  );
  return ['scripts/render.js', 'call', 'render', '--input', request];
}

const job = {
  document: {
    view: '2d',
    parameters: { shape: 'disc', trailHalfLife: 0 },
  },
  width: 64,
  height: 64,
  fps: 60,
  frameCount: 31,
};

async function fixture(info, settings = {}) {
  const directory = info.outputPath('render');
  await mkdir(directory, { recursive: true });
  const input = join(directory, 'job.json');
  await writeFile(input, JSON.stringify({ ...job, ...settings }));
  return { directory, input };
}

async function probe(path, frames, codecs, { alpha = false } = {}) {
  const { stdout, stderr } = await execute('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=codec_name,pix_fmt,width,height,avg_frame_rate:frame=best_effort_timestamp_time',
    '-of',
    'json',
    path,
  ]);
  expect(stderr).toBe('');
  const report = JSON.parse(stdout);
  expect(codecs).toContain(report.streams[0].codec_name);
  expect(report.streams[0]).toMatchObject({
    width: job.width,
    height: job.height,
    avg_frame_rate: '60/1',
    ...(alpha && { pix_fmt: 'bgra' }),
  });
  expect(report.frames).toHaveLength(frames);
  for (const [index, frame] of report.frames.entries())
    expect(Math.abs(Number(frame.best_effort_timestamp_time) - index / job.fps)).toBeLessThan(
      0.001
    );
}

test('CLI emits exact MP4 and WebM frame counts without overwriting outputs', async ({
  browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'The CLI uses Chromium.');
  const { directory, input } = await fixture(info, { frameCount: 1829 });
  const webmPath = join(directory, 'directed.webm');
  await execute(process.execPath, command(input, 'video', webmPath));
  await probe(webmPath, 1829, ['vp9', 'vp8']);

  const mp4Path = join(directory, 'directed.mp4');
  await writeFile(input, JSON.stringify(job));
  const mp4Command = command(input, 'video', mp4Path);
  const reply = await execute(process.execPath, mp4Command);
  expect(JSON.parse(reply.stdout)).toMatchObject({
    outcome: 'success',
    result: { output: mp4Path, target: 'video' },
  });
  await probe(mp4Path, 31, ['h264']);
  const firstOutput = await readFile(mp4Path);
  await expect(execute(process.execPath, mp4Command)).rejects.toThrow(/output already exists/);
  expect(await readFile(mp4Path)).toEqual(firstOutput);
});

async function pixels(...inputArgs) {
  const { stdout, stderr } = await execute(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      ...inputArgs,
      '-f',
      'rawvideo',
      '-threads',
      '1',
      '-pix_fmt',
      'rgba',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 }
  );
  expect(stderr).toHaveLength(0);
  return stdout;
}

test('CLI directions drive independent PNG layers and a lossless alpha master', async ({
  browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'The CLI uses Chromium.');
  const { directory, input } = await fixture(info, { layers: ['particles', 'edges'] });
  const module = join(directory, 'direction.mjs');
  await writeFile(
    join(directory, 'positions.mjs'),
    `export const points = (index) => [-1, 1].map((sign) => ({
      id: String(sign), x: sign * (0.25 + index / 180), y: 0, z: 0, opacity: 0.5
    }));`
  );
  await writeFile(
    module,
    `import { points } from './positions.mjs';
    export default ({ index }) => ({ points: points(index), edgeStride: 1 });`
  );
  const layersPath = join(directory, 'layers');
  const layerCommand = command(input, 'layers', layersPath, module);
  await execute(process.execPath, layerCommand);
  expect((await readdir(layersPath)).sort()).toEqual(['edges', 'particles']);
  for (const layer of ['edges', 'particles']) {
    const files = (await readdir(join(layersPath, layer))).sort();
    expect(files).toHaveLength(31);
    expect([files[0], files.at(-1)]).toEqual(['000000.png', '000030.png']);
  }
  await expect(execute(process.execPath, layerCommand)).rejects.toThrow(/output already exists/);

  await writeFile(input, JSON.stringify({ ...job, layers: ['particles'] }));
  const masterPath = join(directory, 'master.mkv');
  await execute(process.execPath, command(input, 'master', masterPath, module));
  await probe(masterPath, 31, ['ffv1'], { alpha: true });

  const fromMaster = await pixels('-i', masterPath);
  const fromPng = await pixels('-framerate', '60', '-i', join(layersPath, 'particles', '%06d.png'));
  expect(fromMaster.equals(fromPng)).toBe(true);
  const bytesPerFrame = job.width * job.height * 4;
  expect(fromPng).toHaveLength(bytesPerFrame * 31);
  const first = fromPng.subarray(0, bytesPerFrame);
  const last = fromPng.subarray(-bytesPerFrame);
  expect(first[3]).toBe(0);
  expect(first.some((alpha, index) => index % 4 === 3 && alpha > 0 && alpha < 255)).toBe(true);
  expect(first.equals(last)).toBe(false);
});

test('transparent composite and particle passes fade through long pre-roll at 120 FPS', async ({
  browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'The CLI uses Chromium.');
  const { directory, input } = await fixture(info, {
    document: {
      view: '2d',
      rangeMode: 'experimental',
      parameters: { shape: 'disc', size: 12, trailHalfLife: 3 },
    },
    width: 96,
    height: 96,
    fps: 120,
    preRollFrames: 3600,
    frameCount: 1,
    layers: ['particles', 'composite'],
  });
  const module = join(directory, 'fade.mjs');
  await writeFile(
    module,
    `export default ({ index }) => ({
    background: false,
    edges: false,
    points: [-3600, -360].includes(index)
      ? [{ id: 1, x: index === -3600 ? -0.56 : 0.56, y: 0, z: 0, opacity: 1 }]
      : []
  });`
  );
  const output = join(directory, 'passes');
  await execute(process.execPath, command(input, 'layers', output, module));
  for (const layer of ['particles', 'composite']) {
    const data = await pixels('-i', join(output, layer, '000000.png'));
    const alpha = (x) => data[(48 * 96 + x) * 4 + 3];
    expect(alpha(24)).toBe(0);
    expect(Math.abs(alpha(72) - 128)).toBeLessThanOrEqual(6);
  }
});

test('CLI cancellation clears staging after writing at least one layer frame', async ({
  browserName,
}, info) => {
  test.skip(
    browserName !== 'chromium' || process.platform === 'win32',
    'Tests Chromium and POSIX signal delivery.'
  );
  const { directory, input } = await fixture(info, { layers: ['particles'] });
  const module = join(directory, 'wait-after-first-frame.mjs');
  await writeFile(
    module,
    'export default async ({ index }) => { if (index > 0) await new Promise(() => {}); };'
  );
  const output = join(directory, 'layers');
  const child = spawn(process.execPath, command(input, 'layers', output, module), {
    stdio: 'ignore',
  });
  const completion = once(child, 'close');
  try {
    await expect
      .poll(async () => {
        const staging = (await readdir(directory)).find((name) =>
          name.startsWith('.orbital-render-')
        );
        if (!staging) return false;
        const frames = await readdir(join(directory, staging, 'output', 'particles')).catch(
          () => []
        );
        return frames.includes('000000.png');
      })
      .toBe(true);
    child.kill('SIGTERM');
    await expect(completion).resolves.toEqual([1, null]);
    expect((await readdir(directory)).sort()).toEqual(['job.json', 'wait-after-first-frame.mjs']);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await completion.catch(() => {});
  }
});

test('CLI reports a full disk and discards a partial FFV1 master', async ({
  browserName,
}, info) => {
  test.skip(
    browserName !== 'chromium' || process.platform !== 'linux',
    'Uses Chromium and /dev/full.'
  );
  const { directory, input } = await fixture(info);
  const bin = join(directory, 'bin');
  await mkdir(bin);
  // Receive a real frame through the FFmpeg pipe, then simulate an output write failure.
  await writeFile(
    join(bin, 'ffmpeg'),
    '#!/bin/sh\nfor output do :; done\nprintf partial > "$output"\ndd bs=1 count=1 of=/dev/full\n',
    { mode: 0o700 }
  );
  const output = join(directory, 'master.mkv');
  const module = join(directory, 'wait-after-first-frame.mjs');
  await writeFile(
    module,
    'export default ({ index }) => index > 0 ? new Promise(() => {}) : undefined;'
  );
  await expect(
    execute(process.execPath, command(input, 'master', output, module), {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LC_ALL: 'C' },
      timeout: 30000,
    })
  ).rejects.toThrow(/No space left on device/);
  expect((await readdir(directory)).sort()).toEqual([
    'bin',
    'job.json',
    'wait-after-first-frame.mjs',
  ]);
});

test('CLI publication leaves an empty output directory created during rendering intact', async ({
  browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'The CLI uses Chromium.');
  const { directory, input } = await fixture(info, { layers: ['particles'], frameCount: 2 });
  const module = join(directory, 'hold-frame.mjs');
  await writeFile(
    module,
    `export default async ({ index }) => {
      if (index === 0) return;
      while (!(await fetch(new URL('./resume', import.meta.url))).ok)
        await new Promise((resolve) => setTimeout(resolve, 50));
    };`
  );
  const output = join(directory, 'layers');
  const child = execFile(process.execPath, command(input, 'layers', output, module));
  const completion = once(child, 'close');
  try {
    await expect
      .poll(async () =>
        (await readdir(directory)).some((name) => name.startsWith('.orbital-render-'))
      )
      .toBe(true);
    await mkdir(output);
    await writeFile(join(directory, 'resume'), '');
    await expect(completion).resolves.toEqual([1, null]);
    expect(await readdir(output)).toEqual([]);
    expect((await readdir(directory)).some((name) => name.startsWith('.orbital-render-'))).toBe(
      false
    );
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await completion.catch(() => {});
  }
});
