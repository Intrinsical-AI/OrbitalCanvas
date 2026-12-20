import { spawnSync } from 'node:child_process';
import {
  readFileSync,
  openSync,
  closeSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { prepareRenderJob } from '../src/capture/render-job.js';
import { defaultDocument } from '../src/model/document.js';

const job = { width: 64, height: 128, fps: 60, frameCount: 2 };

it('validates preflight without a browser or output, preserving the captured model units', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbital-check-'));
  try {
    const input = join(dir, 'capture.json');
    const output = join(dir, 'render.webm');
    const args = ['scripts/render.js', 'call', 'check', '--input', input];
    const request = { target: 'video', out: output, job };
    const document = defaultDocument('light');
    document.parameters.planeAngle = Math.PI / 12;
    document.parameters.innerRatio = 0.3;
    writeFileSync(
      input,
      JSON.stringify({ ...request, job: { ...job, document, preRollFrames: 31 } })
    );
    function invoke(raw) {
      const stdout = join(dir, 'reply.json');
      const fd = openSync(stdout, 'w');
      if (raw !== undefined) writeFileSync(input, raw);
      const source = raw === undefined ? 'ignore' : openSync(input, 'r');
      try {
        const run = spawnSync(
          process.execPath,
          raw === undefined ? args : [...args.slice(0, -1), '-'],
          { stdio: [source, fd, 'ignore'] }
        );
        if (run.error) throw run.error;
        return { status: run.status, reply: JSON.parse(readFileSync(stdout, 'utf8')) };
      } finally {
        if (typeof source === 'number') closeSync(source);
        closeSync(fd);
        rmSync(stdout);
      }
    }
    const { reply } = invoke();
    expect(reply).toMatchObject({
      outcome: 'success',
      result: {
        job: { ...job, document, layers: ['composite'], preRollFrames: 31 },
        video: { format: 'auto', container: 'webm' },
      },
    });
    const module = join(dir, 'direction.mjs');
    for (const [data, path] of [
      [{ ...request, job: { ...job, preRollFrame: 31 } }, '/job/preRollFrame'],
      [{ ...request, job: null }, '/job'],
      [{ ...request, job: { ...job, width: 63 } }, '/job/width'],
      [{ ...request, job: { ...job, height: 1940 } }, '/job/height'],
      [
        { ...request, job: { ...job, document: { parameters: { speedx: 1 } } } },
        '/job/document/parameters/speedx',
      ],
      [
        { ...request, job: { ...job, events: [{ at: 0, patch: { camera: { zoom: false } } }] } },
        '/job/events/0/patch/camera/zoom',
      ],
      [
        { ...request, job: { ...job, document: { parameters: { shape: 'bad' } } } },
        '/job/document/parameters/shape',
      ],
      [{ ...request, job: { ...job, fps: 12 } }, '/job/fps'],
      [{ ...request, job: { ...job, events: [{ 'a/b~c': true }] } }, '/job/events/0/a~1b~0c'],
      [{ ...request, out: 'job.mkv' }, '/out'],
      [{ ...request, x: true }, '/x'],
      [{ ...request, module }, '/module'],
      [{ ...request, target: 'typo' }, '/target'],
      [[], '/'],
    ]) {
      writeFileSync(input, JSON.stringify(data));
      const rejected = invoke();
      expect(rejected.status).toBe(2);
      expect(rejected.reply).toMatchObject({ outcome: 'error', error: { path } });
    }
    writeFileSync(module, 'throw new Error("Preflight should not import this module.");');
    expect(invoke(JSON.stringify({ ...request, module })).reply.outcome).toBe('success');
    for (const raw of [
      '{"target":"master","target":"video"}',
      '{"target":1e999}',
      '{"\\ud800":1,"\\ud800":2}',
      '{"out":"\\udfff"}',
    ]) {
      const bad = invoke(raw);
      expect(bad.status).toBe(2);
      expect(bad.reply.error.message).toMatch(/Duplicate|finite|Unicode/);
      expect(bad.reply.error.message.isWellFormed()).toBe(true);
    }
    expect(readdirSync(dir).sort()).toEqual(['capture.json', 'direction.mjs']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('rejects stray event fields and separates video constraints from layer dimensions', () => {
  expect(() =>
    prepareRenderJob({ ...job, events: [{ at: 0, patch: {}, parameters: {} }] })
  ).toThrow(expect.objectContaining({ path: '/events/0/parameters' }));
  const oddDimensions = { ...job, width: 63, height: 2050 };
  expect(prepareRenderJob(oddDimensions, { target: 'layers' }).job).toMatchObject({
    ...oddDimensions,
    layers: ['background', 'particles', 'edges'],
  });
  expect(() => prepareRenderJob(oddDimensions, { target: 'video' })).toThrow(/Full HD/);
  expect(() =>
    prepareRenderJob({ ...job, layers: ['composite', 'edges'] }, { target: 'master' })
  ).toThrow(/one layer/);
});

it('checks implicit static rebuilds in playback order and keeps the initial document intact', () => {
  const events = [
    { at: 1 / 60, patch: { rangeMode: 'safe' } },
    { at: 0, patch: { rangeMode: 'experimental' } },
  ];
  const document = {
    rangeMode: 'experimental',
    parameters: { spawnMode: 'static', ringCount: 48 },
  };
  expect(() => prepareRenderJob({ ...job, document, events })).toThrow(
    expect.objectContaining({
      path: '/events/0/patch',
      message: expect.stringContaining('ringCount'),
    })
  );
  expect(
    prepareRenderJob({
      ...job,
      document: { ...document, parameters: { ...document.parameters, ringCount: 28 } },
      events,
    })
  ).toMatchObject({
    job: { document: { rangeMode: 'experimental' }, events },
    queue: [events[1], events[0]],
  });
});

it('allows population fields in a timed patch if their values leave the scene intact', () => {
  const document = { parameters: { spawnMode: 'static', ringCount: 2 } };
  const events = [{ at: 0, patch: document }];
  expect(prepareRenderJob({ ...job, document, events }).queue).toEqual(events);
});
