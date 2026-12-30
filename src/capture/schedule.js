import { applyFields, fieldChanges } from '../model/document.js';
import { checkFields, invalid, errorPath } from './validation.js';
import { checkFrame, trackSampler } from './tracks.js';

export function schedule(job, tracks, report) {
  const { events, births, document, fps, preRollFrames, frameCount, precision } = job;
  const start = -preRollFrames / fps,
    end = (frameCount - 1) / fps;
  function seconds(at, path) {
    if (!Number.isFinite(at) || at < start || at > end)
      invalid(path, 'Event time is outside the simulated frames.');
    return at;
  }
  function frameTime(frame, path) {
    checkFrame(frame, preRollFrames, frameCount, path);
    return frame / fps;
  }
  const edits = events.map((event, index) => {
    const path = '/events/' + index;
    checkFields(event, ['at', 'frame', 'patch'], path);
    if (Object.hasOwn(event, 'frame') === Object.hasOwn(event, 'at'))
      invalid(path, 'Choose exactly one of at or frame.');
    const at = Object.hasOwn(event, 'frame')
      ? frameTime(event.frame, path + '/frame')
      : seconds(event.at, path + '/at');
    return { index, at, patch: event.patch };
  });
  edits.sort((a, b) => a.at - b.at);

  // Validate in playback order, visiting keys and the last sample before each
  // range change. Never walk the duration of a job just to run check.
  const projected = structuredClone(document);
  const sample = trackSampler(tracks);
  const frames = new Map();
  for (const [field, segments] of tracks) {
    if (field === 'edgeStride') continue;
    const [group, key] = field.split('.');
    for (const { keys } of segments)
      for (const { frame, value } of keys) {
        if (!frames.has(frame)) frames.set(frame, {});
        const patch = frames.get(frame);
        (patch[group] ??= {})[key] = value;
      }
  }
  if (frames.size) {
    for (const { at, patch } of edits) {
      if (patch?.rangeMode !== undefined) {
        const f = Math.round(at * fps);
        const frame = f / fps > at ? f - 1 : f;
        if (!frames.has(frame)) frames.set(frame, {});
      }
    }
  }
  const points = [...frames.keys()].sort((a, b) => a - b);
  let next = 0;
  function projectThrough(until) {
    while (next < points.length && points[next] / fps <= until) {
      const frame = points[next++];
      const { patch } = sample(frame);
      if (!patch) continue;
      const changes = fieldChanges(projected, patch, precision);
      applyFields(projected, changes, 'after');
      // Other axes can have interpolated samples here. Count only authored keys.
      report.inspect(projected, frames.get(frame), [], { source: 'tracks', frame });
    }
  }
  for (const { index, at, patch } of edits) {
    projectThrough(at);
    const path = '/events/' + index + '/patch';
    let changes;
    try {
      changes = fieldChanges(projected, patch, precision);
    } catch (error) {
      invalid(errorPath(path, error), `Event ${index}: ${error.message}`);
    }
    const fixedPopulation = projected.parameters.spawnMode === 'static';
    const rebuild = changes.find(
      ({ group, key }) =>
        group === 'parameters' && (key === 'spawnMode' || (fixedPopulation && key === 'ringCount'))
    );
    if (rebuild)
      invalid(
        path,
        `Event ${index} changes ${rebuild.key} and would restart the scene. Set the population in the initial document.`
      );
    applyFields(projected, changes, 'after');
    const nearest = Math.round(at * fps);
    report.inspect(projected, patch, changes, {
      event: index,
      at,
      frame: nearest / fps < at ? nearest + 1 : nearest,
    });
  }
  projectThrough(Infinity);
  /** @type {Array<{at: number, patch: object, birth?: never} | {at: number, birth: true, patch?: never}>} */
  const queue = edits.map(({ at, patch }) => ({ at, patch }));
  for (const [index, birth] of (births ?? []).entries()) {
    const path = '/births/' + index;
    const byFrame = typeof birth === 'object' && birth !== null;
    if (byFrame) checkFields(birth, ['frame'], path);
    const at = byFrame ? frameTime(birth.frame, path + '/frame') : seconds(birth, path);
    queue.push({ at, birth: true });
  }
  // Stable sort preserves declaration order and puts births after simultaneous edits.
  return queue.sort((a, b) => a.at - b.at);
}
