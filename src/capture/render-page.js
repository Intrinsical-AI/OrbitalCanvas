import { contactSheet } from './contact-sheet.js';
import { renderPreparedFrames } from './render-frames.js';
import { encodeVideo } from './video.js';
import { prepareRenderJob } from './render-job.js';

/**
 * @typedef {{
 *   job: Parameters<typeof prepareRenderJob>[0],
 *   target: 'video' | 'layers' | 'master' | 'preview',
 *   range?: {start:number,end:number},
 *   sheetFrames?:number[],
 *   container?: string,
 *   moduleUrl?: string
 * }} RenderRequest
 */
const host =
  /** @type {Window & {
   *   orbitalRender?: (request: RenderRequest) => Promise<void>,
   *   orbitalWrite?: (bytes: Uint8Array, index?: number, layer?: string) => Promise<void>
   * }} */ (window);

/**
 * The CLI hosts this page in an isolated Chromium context. Await every write
 * before recycling the canvases or asking the scene for another frame.
 */
host.orbitalRender = async ({ job, target, container, moduleUrl, range, sheetFrames }) => {
  const direct = moduleUrl ? (await import(/* @vite-ignore */ moduleUrl)).default : undefined;
  if (moduleUrl && typeof direct !== 'function')
    throw new Error('The direction module must export a default function.');

  const prepared = prepareRenderJob(job, { target, container, range, sheetFrames });
  if (target === 'video' || target === 'preview') {
    const sheet = prepared.sheetFrames && contactSheet(prepared.video, prepared.sheetFrames);
    const video = await encodeVideo(prepared, { direct, onFrame: sheet?.add });
    if (video.extension !== prepared.video.container)
      throw new Error('The encoder returned an unexpected container.');
    await host.orbitalWrite(new Uint8Array(video.buffer));
    if (sheet) await host.orbitalWrite(await sheet.png(), 0, 'sheet');
    return;
  }
  for await (const { index, canvases } of renderPreparedFrames(prepared, direct)) {
    for (const [layer, canvas] of Object.entries(canvases)) {
      const png = await canvas.convertToBlob({ type: 'image/png' });
      await host.orbitalWrite(new Uint8Array(await png.arrayBuffer()), index, layer);
    }
  }
};
