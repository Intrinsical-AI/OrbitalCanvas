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

function invokeCli(dir, args, raw) {
  const input = join(dir, 'capture.json');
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
    const invoke = (raw) => invokeCli(dir, args, raw);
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

it('reports grid collisions without flooding the CLI and keeps precision opt-in', () => {
  const values = {
    parameters: {
      trailHalfLife: 0.004,
      planeAngle: 1.51,
      innerRatio: 0.233,
      lineWidth: 2.26,
      speed: 1.27,
      size: 5.1,
      numPoints: 7.6,
    },
  };
  const input = {
    ...job,
    document: values,
    events: Array.from({ length: 6 }, () => ({ frame: 1, patch: values })),
  };
  const grid = prepareRenderJob(input);
  expect(grid.job.document.parameters).toMatchObject({
    trailHalfLife: 0,
    innerRatio: 0.23,
    numPoints: 8,
  });
  expect(grid.warnings).toContainEqual(
    expect.objectContaining({
      field: 'parameters.trailHalfLife',
      code: 'rounded',
      count: 7,
      examples: [
        { source: 'document', requested: 0.004, effective: 0 },
        ...[0, 1].map((event) => ({ event, at: 1 / 60, frame: 1, requested: 0.004, effective: 0 })),
      ],
    })
  );
  const precise = prepareRenderJob({ ...input, precision: 'continuous' });
  expect(precise.job.document.parameters).toMatchObject({ ...values.parameters, numPoints: 8 });
  expect(precise.warnings.map((w) => w.field)).toEqual(['parameters.numPoints']);
  expect(prepareRenderJob(precise.job).job).toEqual(precise.job);
});

it('bounds continuous values and explains implicit changes when switching range', () => {
  const { job: resolved, warnings } = prepareRenderJob({
    ...job,
    precision: 'continuous',
    document: {
      rangeMode: 'experimental',
      parameters: { size: 11.2, innerRatio: 1 },
      camera: { mode: 'free', zoom: 5 },
    },
    events: [{ frame: 1, patch: { rangeMode: 'safe' } }],
  });
  expect(resolved.document.parameters.innerRatio).toBe(0.95);
  expect(warnings).toContainEqual(
    expect.objectContaining({ field: 'camera.zoom', code: 'clamped' })
  );
  expect(warnings).toContainEqual(
    expect.objectContaining({
      field: 'parameters.size',
      examples: [
        expect.objectContaining({ frame: 1, implicit: true, requested: 11.2, effective: 7 }),
      ],
    })
  );
  expect(warnings).toContainEqual(
    expect.objectContaining({ field: 'camera.mode', code: 'normalized' })
  );
});

it('combines seconds and frame schedules without quantizing fractional times', () => {
  const patch = { camera: { zoom: 1.75 } };
  const input = {
    ...job,
    preRollFrames: 2,
    events: [
      { frame: 1, patch },
      { frame: -2, patch },
      { at: 1 / 60, patch: {} },
    ],
    births: [{ frame: 1 }, -1 / 120, { frame: 0 }],
  };
  const { queue, job: resolved } = prepareRenderJob(input);
  expect(queue).toEqual([
    { at: -2 / 60, patch },
    { at: -1 / 120, birth: true },
    { at: 0, birth: true },
    { at: 1 / 60, patch },
    { at: 1 / 60, patch: {} },
    { at: 1 / 60, birth: true },
  ]);
  input.births[0].frame = 0;
  expect(resolved.births[0]).toEqual({ frame: 1 });
});

const track = {
  field: 'camera.pitch',
  interpolation: 'smooth',
  keys: [
    { frame: 0, value: 0 },
    { frame: 1, value: 1 },
  ],
};
it.each([
  [{ precision: 'raw' }, '/precision'],
  [{ events: [{ at: 0, frame: 0, patch: {} }] }, '/events/0'],
  [{ events: [{ patch: {} }] }, '/events/0'],
  [{ events: [{ frame: 0.1, patch: {} }] }, '/events/0/frame'],
  [{ events: [{ frame: -1, patch: {} }] }, '/events/0/frame'],
  [{ births: [{ frame: 2 }] }, '/births/0/frame'],
  [{ edgeStride: 0 }, '/edgeStride'],
  [{ tracks: [{ ...track, field: 'parameters.numPoints' }] }, '/tracks/0/field'],
  [{ tracks: [{ ...track, field: 'edgeStride' }] }, '/tracks/0/interpolation'],
  [
    { tracks: [{ ...track, field: 'edgeStride', interpolation: 'step' }] },
    '/tracks/0/keys/0/value',
  ],
  [{ tracks: [{ ...track, keys: [] }] }, '/tracks/0/keys'],
  [{ tracks: [{ ...track, keys: [{ frame: 0, value: null }] }] }, '/tracks/0/keys/0/value'],
  [{ tracks: [{ ...track, keys: [track.keys[0], track.keys[0]] }] }, '/tracks/0/keys/1/frame'],
  [{ tracks: [track, track] }, '/tracks/1/keys'],
  [{ tracks: [{ ...track, keys: [{ frame: 2, value: 2 }] }] }, '/tracks/0/keys/0/frame'],
])('rejects invalid authored input at %s', (changes, path) => {
  expect(() => prepareRenderJob({ ...job, ...changes })).toThrow(expect.objectContaining({ path }));
});

it('validates keys at the active range without expanding a long score', () => {
  const length = 1_000_000_000;
  const { warnings, queue } = prepareRenderJob({
    ...job,
    frameCount: length,
    precision: 'continuous',
    document: { rangeMode: 'experimental' },
    tracks: [
      {
        field: 'parameters.size',
        interpolation: 'linear',
        keys: [
          { frame: 0, value: 8 },
          { frame: length - 1, value: 11 },
        ],
      },
    ],
    events: [{ frame: 1, patch: { rangeMode: 'safe' } }],
  });
  expect(queue).toHaveLength(1);
  expect(warnings[0]).toMatchObject({ field: 'parameters.size', count: 2 });
  expect(warnings[0].examples[1]).toMatchObject({ frame: length - 1, effective: 7 });
});

it('checks previews, output selections, error paths and schema without a browser', () => {
  function cli(args, request) {
    const dir = mkdtempSync(join(tmpdir(), 'orbital-range-'));
    try {
      return invokeCli(dir, ['scripts/render.js', ...args], JSON.stringify(request)).reply;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const schema = cli(['schema', 'render']).result.input_schema;
  expect(schema.properties.target.enum).toContain('preview');
  expect(schema.properties.job.properties.tracks.items.properties.field.enum).toContain(
    'camera.roll'
  );
  const request = {
    target: 'preview',
    job: {
      ...job,
      width: 1080,
      height: 1920,
      frameCount: 200,
      events: [{ frame: 42, patch: { parameters: { trailHalfLife: 0.004 } } }],
    },
    range: { start: 42, end: 90 },
  };
  const check = (patch) => cli(['call', 'check', '--input', '-'], { ...request, ...patch });
  const reply = check({});
  expect(reply.result.video).toMatchObject({
    width: 360,
    height: 640,
    frameCount: 48,
    container: 'mp4',
  });
  expect(reply.result.sheetFrames).toHaveLength(12);
  expect(reply.result.sheetFrames.at(-1)).toBe(89);
  expect(reply.warnings[0].examples[0]).toMatchObject({ frame: 42, effective: 0 });
  expect(check({ range: { start: 42, end: 43 } }).result.sheetFrames).toEqual([42]);
  expect(check({ sheetFrames: [42, 42] }).error.path).toBe('/sheetFrames/1');
  expect(check({ sheetFrames: [90] }).error.path).toBe('/sheetFrames/0');
  expect(check({ target: 'master', sheetFrames: [42] }).error.path).toBe('/sheetFrames');
  expect(check({ range: { start: 0, end: 201 } }).error.path).toBe('/range/end');
  expect(check({ range: { start: 2, end: 2 } }).error.path).toBe('/range/end');
  expect(check({ range: { start: -1, end: 1 } }).error.path).toBe('/range/start');
  expect(
    check({ job: { ...job, events: [{ frame: 2, patch: {} }] }, range: undefined }).error.path
  ).toBe('/job/events/0/frame');
});

it('counts only authored keys when another axis has a key between them', () => {
  const { warnings } = prepareRenderJob({
    ...job,
    frameCount: 3,
    tracks: [
      {
        field: 'parameters.lineWidth',
        interpolation: 'linear',
        keys: [
          { frame: 0, value: 1 },
          { frame: 2, value: 1.1 },
        ],
      },
      { field: 'camera.pitch', interpolation: 'smooth', keys: [{ frame: 1, value: 0.5 }] },
    ],
  });
  expect(warnings).toEqual([]);
});
