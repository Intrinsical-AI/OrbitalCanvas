import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
    const args = ['scripts/render.js', input, '--check', '--target', 'video', '--out', output];
    const document = defaultDocument('light');
    document.parameters.planeAngle = Math.PI / 12;
    document.parameters.innerRatio = 0.3;
    writeFileSync(input, JSON.stringify({ ...job, document, preRollFrames: 31 }));
    const result = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));
    expect(result).toMatchObject({
      valid: true,
      job: { ...job, document, layers: ['composite'], preRollFrames: 31 },
      video: { format: 'auto', container: 'webm' },
    });
    writeFileSync(input, JSON.stringify({ ...job, preRollFrame: 31 }));
    const rejected = spawnSync(process.execPath, args, { encoding: 'utf8' });
    expect(rejected.status).toBe(1);
    expect(JSON.parse(rejected.stdout)).toMatchObject({
      valid: false,
      errors: [{ path: '/preRollFrame' }],
    });
    writeFileSync(input, JSON.stringify(job));
    const module = join(dir, 'direction.mjs');
    const withDirection = [...args, '--module', module];
    const missing = spawnSync(process.execPath, withDirection, { encoding: 'utf8' });
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      valid: false,
      errors: [{ path: '/module' }],
    });
    writeFileSync(module, 'throw new Error("Preflight should not import this module.");');
    expect(
      JSON.parse(execFileSync(process.execPath, withDirection, { encoding: 'utf8' }))
    ).toMatchObject({ valid: true });
    const usage = spawnSync(
      process.execPath,
      ['scripts/render.js', input, '--check', '--target', 'typo'],
      { encoding: 'utf8' }
    );
    expect(usage.status).toBe(1);
    expect(JSON.parse(usage.stdout)).toMatchObject({ valid: false, errors: [{ path: '/' }] });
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
