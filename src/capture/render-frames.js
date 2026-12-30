import { trackSampler } from './tracks.js';
import { checkFields } from './validation.js';
import { applyFields, fieldChanges } from '../model/document.js';
import { Artwork } from '../view/artwork.js';
import { PASS_LAYERS, prepareRenderJob } from './render-job.js';

async function drawingOptions(direct, { scene, document }, index, time, simulationTime) {
  let points;
  const sampledAt = scene.time;
  const options = await direct({
    index,
    time,
    simulationTime,
    document: structuredClone(document),
    get points() {
      if (points) return points;
      if (sampledAt !== scene.time) throw new Error('Read points during their direction callback.');
      points = [];
      scene.forEachParticle((position, ring, particle) => {
        points.push({ id: `${ring.seq}:${particle}`, ...position, opacity: ring.opacity });
      });
      return points;
    },
  });
  if (options === undefined) return;
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new TypeError('Direction must return drawing options or undefined.');
  for (const key of Object.keys(options)) {
    if (key === 'points' || key === 'edgeStride') continue;
    if (!PASS_LAYERS.includes(key)) throw new Error(`Unknown drawing option "${key}".`);
    if (typeof options[key] !== 'boolean') throw new TypeError(`${key} must be a boolean.`);
  }
  return options;
}

/**
 * Canvas contents are valid until the consumer requests the next frame.
 * @param {import('./render-job.js').RenderJobInput} job
 * @param {Function} [direct]
 * @param {{range?: {start:number, end:number}}} [options]
 */
export async function* renderFrames(job, direct, options = {}) {
  checkFields(options, ['range'], '/options');
  yield* renderPreparedFrames(prepareRenderJob(job, options), direct);
}

export async function* renderPreparedFrames({ job, queue, tracks, range }, direct, videoContext) {
  const { fps, preRollFrames, population, layers, births, precision } = job;
  const document = structuredClone(job.document);
  const { width, height } = videoContext?.canvas ?? job;
  const total = preRollFrames + range.end;
  const sample = tracks.size ? trackSampler(tracks) : undefined;
  let edgeStride = job.edgeStride;
  const start = -preRollFrames / fps;
  if (typeof OffscreenCanvas !== 'function') throw new Error('OffscreenCanvas is unavailable.');
  const canvases = {};
  const targets = {};
  for (const layer of layers) {
    const transparent = Boolean(direct) || layer === 'particles' || layer === 'edges';
    const context =
      videoContext ??
      new OffscreenCanvas(width, height).getContext('2d', {
        alpha: transparent,
        ...(transparent && { colorType: 'float16' }),
        willReadFrequently: true,
      });
    if (!context) throw new Error('Canvas rendering is unavailable.');
    canvases[layer] = context.canvas;
    targets[layer] = context;
  }
  Object.freeze(canvases);
  const artwork = new Artwork(document, targets[layers[0]], { width, height, dpr: 1 }, population);
  if (births !== undefined) artwork.scene.disablePeriodicBirths();

  const advanceTo = (target, spawnAtEnd = true) => {
    artwork.advance(Math.max(0, target - artwork.scene.time), false, spawnAtEnd);
  };
  const edit = (patch) => {
    const changes = fieldChanges(document, patch, precision);
    applyFields(document, changes, 'after');
    artwork.update(changes);
  };
  let next = 0;
  for (let k = 0; k < total; k++) {
    const index = k - preRollFrames;
    const time = index / fps;
    const simulationTime = k / fps;
    const values = sample?.(index);
    if (values?.stride !== undefined) edgeStride = values.stride ?? undefined;
    let patch = values?.patch;
    // Integrate fractional events first. On a frame boundary curves set the
    // pose, explicit accents override it, then births see the final values.
    while (patch || queue[next]?.at <= time) {
      const at = queue[next]?.at <= time ? queue[next].at : time;
      const onFrame = patch && at === time;
      const boundary = onFrame ? simulationTime : Math.min(simulationTime, at - start);
      advanceTo(boundary, false);
      if (onFrame) {
        edit(patch);
        patch = undefined;
      }
      while (queue[next]?.at === at) {
        const event = queue[next++];
        if (event.birth) artwork.scene.spawn();
        else edit(event.patch);
      }
      advanceTo(boundary);
    }
    advanceTo(simulationTime);

    try {
      const directed =
        direct && (await drawingOptions(direct, artwork, index, time, simulationTime));
      artwork.paint(k === 0 ? 0 : 1 / fps, k === 0, {
        edgeStride,
        ...directed,
        time: simulationTime,
        edgePeriod: Math.floor((k * 1000) / (fps * document.parameters.edgeFrequency)),
        targets,
      });
    } catch (error) {
      throw new Error(`Frame ${index}: ${error.message}`, { cause: error });
    }
    if (index >= range.start) yield { index, time, simulationTime, canvases };
  }
}
