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

/** Canvas contents are valid until the consumer requests the next frame. */
export async function* renderFrames(job, direct, videoContext) {
  yield* renderPreparedFrames(prepareRenderJob(job), direct, videoContext);
}

export async function* renderPreparedFrames({ job, queue }, direct, videoContext) {
  const { width, height, fps, frameCount, document, preRollFrames, population, layers, births } =
    job;
  const total = preRollFrames + frameCount;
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
  let next = 0;
  for (let k = 0; k < total; k++) {
    const index = k - preRollFrames;
    const time = index / fps;
    const simulationTime = k / fps;
    while (next < queue.length && queue[next].at <= time) {
      const { at } = queue[next];
      const boundary = Math.min(simulationTime, at - start);
      advanceTo(boundary, false);
      do {
        const event = queue[next++];
        if (event.birth) artwork.scene.spawn();
        else {
          const changes = fieldChanges(document, event.patch);
          applyFields(document, changes, 'after');
          artwork.update(changes);
        }
      } while (queue[next]?.at === at);
      advanceTo(boundary);
    }
    advanceTo(simulationTime);

    try {
      const directed =
        direct && (await drawingOptions(direct, artwork, index, time, simulationTime));
      artwork.paint(k === 0 ? 0 : 1 / fps, k === 0, {
        ...directed,
        time: simulationTime,
        edgePeriod: Math.floor((k * 1000) / (fps * document.parameters.edgeFrequency)),
        targets,
      });
    } catch (error) {
      throw new Error(`Frame ${index}: ${error.message}`, { cause: error });
    }
    if (index >= 0) yield { index, time, simulationTime, canvases };
  }
}
