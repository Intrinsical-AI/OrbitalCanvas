import {
  test,
  expect,
  openEditor,
  editPanel,
  selectableShare,
  storedDocument,
  INTERACTION_LINK,
} from './helpers.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';

const LIGHTWEIGHT = INTERACTION_LINK + '&trailHalfLife=0';
const probeFile = promisify(execFile);
const capture = (page) => page.locator('#captureDialog');
const errorField = (page) => page.locator('#captureError');
const exportButton = (page) => page.locator('#exportButton');
const unavailable = (message) =>
  /No working worker video encoder|H\.264\/MP4 encoding is unavailable/.test(message);

// Batch form changes across the browser boundary; each still fires the real UI handler.
async function chooseCapture(page, values) {
  await page.evaluate((values) => {
    for (const [id, value] of Object.entries(values)) {
      const field = document.getElementById(id);
      field.value = String(value);
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, values);
}
async function openVideo(page, { fps = 30, format = 'auto' } = {}) {
  await page.setViewportSize({ width: 480, height: 480 });
  await openEditor(page, LIGHTWEIGHT);
  await page.locator('#captureButton').click();
  await chooseCapture(page, {
    captureType: 'video',
    videoFormatInput: format,
    fpsInput: fps,
    resolutionInput: 'screen',
    durationInput: 1,
  });
  await expect(exportButton(page)).toBeEnabled();
  const summary = await page.locator('#captureSummary').textContent();
  const [, width, height] = summary.match(/^(\d+) × (\d+)/);
  return { width: Number(width), height: Number(height), fps, frameCount: fps, format };
}

function trackDownload(page) {
  let download;
  page.once('download', (file) => {
    download = file;
  });
  return () => download;
}
async function waitResult(page, downloaded, required = false) {
  await expect
    .poll(
      async () => (downloaded() ? 'download' : (await errorField(page).textContent()) || 'pending'),
      { timeout: 60000 }
    )
    .not.toBe('pending');
  const download = downloaded();
  if (!download) {
    const message = await errorField(page).textContent();
    if (unavailable(message) && !required) test.skip(true, message);
    throw new Error(message || 'Capture did not produce a file.');
  }
  await expect(exportButton(page)).toBeEnabled();
  return download;
}

async function receipt(download, spec, testInfo, label) {
  const extension = download.suggestedFilename().split('.').at(-1);
  expect(['mp4', 'webm']).toContain(extension);
  const file = testInfo.outputPath(label + '.' + extension);
  await download.saveAs(file);
  const { stdout, stderr } = await probeFile(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-count_frames',
      '-show_entries',
      'stream=codec_name,width,height,avg_frame_rate,nb_read_frames,pix_fmt,color_range,profile,duration:format=duration,format_name',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8', timeout: 120000 }
  );
  const result = JSON.parse(stdout);
  expect(stderr.trim(), 'ffprobe decoding errors').toBe('');
  await testInfo.attach(label + '-ffprobe', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  });
  const stream = result.streams[0];
  expect([stream.width, stream.height]).toEqual([spec.width, spec.height]);
  expect(Number(stream.nb_read_frames)).toBe(spec.frameCount);
  const [num, den] = stream.avg_frame_rate.split('/').map(Number);
  expect(num / den).toBeCloseTo(spec.fps, 2);
  const duration = Number(result.format.duration ?? stream.duration);
  expect(Number.isFinite(duration)).toBe(true);
  expect(Math.abs(duration - spec.frameCount / spec.fps)).toBeLessThanOrEqual(1 / spec.fps + 0.005);
  if (spec.format === 'share') {
    expect(extension).toBe('mp4');
    expect(stream.codec_name).toBe('h264');
    // A native encoder can mark 8-bit 4:2:0 as limited-range or full-range.
    expect(['yuv420p', 'yuvj420p']).toContain(stream.pix_fmt);
  } else
    expect(extension === 'mp4' ? ['h264', 'av1'] : ['vp9', 'vp8']).toContain(stream.codec_name);
  if (extension === 'mp4') {
    await probeFile(
      'ffmpeg',
      [
        '-v',
        'error',
        '-xerror',
        '-err_detect',
        'explode',
        '-i',
        file,
        '-map',
        '0:v:0',
        '-f',
        'null',
        '-',
      ],
      { timeout: 30000 }
    );
    if (stream.codec_name === 'h264')
      await probeFile(
        'ffmpeg',
        [
          '-v',
          'error',
          '-xerror',
          '-i',
          file,
          '-c:v',
          'copy',
          '-bsf:v',
          'trace_headers',
          '-f',
          'null',
          '-',
        ],
        { timeout: 30000 }
      );
  }

  console.log(
    `${label}: ${stream.codec_name} ${stream.width}×${stream.height} ${stream.nb_read_frames} frames at ${num / den} FPS (${duration} s)`
  );
  return stream;
}

test('PNG keeps the exact frame after motion edits and Capture releases its preview', async ({
  page,
}, testInfo) => {
  await openEditor(page, LIGHTWEIGHT.replace('trailHalfLife=0', 'trailHalfLife=0.38'));
  await editPanel(page);
  await page.locator('#playButton').click();
  const original = await page.locator('#canvas').evaluate(async (canvas) => {
    for (let frame = 0; frame < 8; frame++) await new Promise(requestAnimationFrame);
    const png = canvas.toDataURL('image/png');
    const speed = document.getElementById('speedControl');
    speed.value = '1.5';
    speed.dispatchEvent(new Event('input', { bubbles: true }));
    speed.dispatchEvent(new Event('change', { bubbles: true }));
    const interval = document.getElementById('circleIntervalControl');
    interval.value = '1.7';
    interval.dispatchEvent(new Event('input', { bubbles: true }));
    interval.dispatchEvent(new Event('change', { bubbles: true }));
    const fade = document.getElementById('fadeDurationControl');
    fade.value = '0.35';
    fade.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('captureButton').click();
    return { width: canvas.width, height: canvas.height, png };
  });
  await expect(capture(page)).toBeVisible();
  expect((await storedDocument(page)).parameters).toMatchObject({
    speed: 1.5,
    circleInterval: 1.7,
    fadeDuration: 0.35,
  });
  await expect(page.locator('#captureSummary')).toHaveText(
    `${original.width} × ${original.height} · native PNG`
  );
  const pending = page.waitForEvent('download');
  await exportButton(page).click();
  const download = await pending;
  await expect(page.locator('#exportStatus')).toHaveText(
    /^Download started: orbital-canvas-.*\.png$/
  );
  const file = testInfo.outputPath('exact-frame.png');
  await download.saveAs(file);
  const actual = 'data:image/png;base64,' + (await readFile(file)).toString('base64');
  // Compare decoded pixels rather than PNG metadata/compression choices.
  const equal = await page.evaluate(
    async ({ actual, original }) => {
      async function pixels(url) {
        const image = new Image();
        image.src = url;
        await image.decode();
        const c = document.createElement('canvas');
        c.width = image.naturalWidth;
        c.height = image.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.drawImage(image, 0, 0);
        return {
          width: c.width,
          height: c.height,
          pixels: ctx.getImageData(0, 0, c.width, c.height).data,
        };
      }
      const a = await pixels(actual),
        b = await pixels(original.png);
      if (a.width !== b.width || a.height !== b.height) return false;
      return a.pixels.every((value, index) => value === b.pixels[index]);
    },
    { actual, original }
  );
  expect(equal).toBe(true);
  await page.locator('#captureClose').click();
  await expect(capture(page)).toBeHidden();
  await expect
    .poll(() => page.locator('#capturePreview').evaluate((c) => [c.width, c.height]))
    .toEqual([1, 1]);
  await expect(page.locator('#playButton')).toHaveText('Pause');
});

test('capture previews remain display-sized, preferences persist separately, and workload recommendations do not block export', async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 560 });
  await openEditor(page);
  await page.locator('#captureButton').click();
  await chooseCapture(page, {
    captureType: 'video',
    resolutionInput: 'portrait',
    videoFormatInput: 'auto',
  });
  const preview = await page.evaluate(() => {
    const c = document.getElementById('capturePreview');
    return {
      w: c.width,
      h: c.height,
      rect: c.getBoundingClientRect().height,
      summary: document.getElementById('captureSummary').textContent,
    };
  });
  expect(preview.summary).toContain('1080 × 1920');
  expect(preview.w).toBeLessThan(1080);
  expect(preview.h).toBeLessThan(1920);
  expect(preview.h).toBeLessThanOrEqual(Math.ceil(preview.rect) + 1);
  await chooseCapture(page, { resolutionInput: 'landscape', fpsInput: 120 });
  const duration = page.locator('#durationInput');
  const savedDuration = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('orbital-canvas:preferences:v2')).capture.duration
    );
  await duration.fill('0');
  await expect(duration).toHaveAttribute('aria-invalid', 'true');
  await expect(duration).toHaveAttribute('aria-errormessage', 'captureError');
  await expect(errorField(page)).toContainText('seconds');
  await expect(exportButton(page)).toBeDisabled();
  await duration.fill('16');
  await expect(duration).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('#captureError')).toHaveText('');
  await expect(page.locator('#captureSummary')).toContainText('recommended up to 15 s');
  await expect(page.locator('#captureSummary')).toContainText('longer export may take time');
  await expect(duration).toBeFocused();
  await expect(exportButton(page)).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  expect(await savedDuration()).toBe(6);
  await duration.blur();
  expect(await savedDuration()).toBe(16);
  await duration.fill('15');
  await duration.blur();
  const saved = await page.evaluate(() => ({
    disabled: document.getElementById('exportButton').disabled,
    doc: localStorage.getItem('orbital-canvas:document:v2'),
    preferences: JSON.parse(localStorage.getItem('orbital-canvas:preferences:v2')),
  }));
  expect(saved.disabled).toBe(false);
  expect(saved.doc).toBeNull();
  expect(saved.preferences.capture).toEqual({
    format: 'auto',
    resolution: 'landscape',
    fps: 120,
    duration: 15,
  });
  await page.locator('#captureClose').click();
  await expect(capture(page)).toBeHidden();
  await page.locator('#captureButton').click();
  await expect(page.locator('#durationInput')).toHaveValue('15');
});

test('Capture restores the previous playing state', async ({ page }) => {
  await openEditor(page);
  await page.locator('#playButton').click();
  await expect(page.locator('#playButton')).toHaveText('Pause');
  await page.locator('#captureButton').click();
  await expect(page.locator('#playButton')).toHaveText('Play');
  // Closing and reopening in the same event turn must not lose the original playback state.
  await page.evaluate(() => {
    document.getElementById('captureClose').click();
    document.getElementById('captureButton').click();
  });
  await expect(capture(page)).toBeVisible();
  await expect(page.locator('#playButton')).toHaveText('Play');
  await page.keyboard.press('Escape');
  await expect(capture(page)).toBeHidden();
  await expect(page.locator('#playButton')).toHaveText('Pause');
  await expect(page.locator('#captureButton')).toBeFocused();
});

for (const fps of [24, 30, 60, 120]) {
  test(`real deterministic Automatic export at ${fps} FPS`, async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium' && fps !== 30,
      'The full frame-rate matrix runs on Chromium; other engines exercise 30 FPS.'
    );
    const spec = await openVideo(page, { fps });
    const downloaded = trackDownload(page);
    await exportButton(page).click();
    await receipt(
      await waitResult(page, downloaded, testInfo.project.name === 'chromium' && fps === 30),
      spec,
      testInfo,
      `auto-${fps}`
    );
  });
}

test('real Sharing export is H.264 MP4 when a native encoder is available', async ({
  page,
}, testInfo) => {
  const spec = await openVideo(page, { format: 'share' });
  const downloaded = trackDownload(page);
  await exportButton(page).click();
  await receipt(await waitResult(page, downloaded), spec, testInfo, 'sharing');
});

test('real editor export honours 31 frames at 60 FPS', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'The 60 FPS receipt runs on Chromium.');
  const spec = await openVideo(page, { fps: 60 });
  await chooseCapture(page, { durationUnit: 'frames', durationInput: 31 });
  const downloaded = trackDownload(page);
  await exportButton(page).click();
  await receipt(
    await waitResult(page, downloaded, true),
    { ...spec, frameCount: 31 },
    testInfo,
    'exact-31'
  );
});

for (const format of ['share', 'auto']) {
  test(`missing Worker reports ${format} unavailable without a substitute or download`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'Worker', { value: undefined, configurable: true });
    });
    await openVideo(page, { format });
    const downloaded = trackDownload(page);
    await exportButton(page).click();
    await expect(errorField(page)).toContainText(
      format === 'share' ? 'H.264/MP4 encoding is unavailable' : 'No working worker video encoder'
    );
    await expect(exportButton(page)).toBeEnabled();
    await expect(page.locator('#videoFormatInput')).toHaveValue(format);
    await expect(page.locator('#cancelExportButton')).toBeHidden();
    expect(downloaded()).toBeUndefined();
    await page.locator('#captureType').selectOption('png');
    await expect(exportButton(page)).toBeEnabled();
  });
}

test('Capture owns share feedback and a started export invalidates any pending fallback', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () =>
          window.testHoldShare
            ? new Promise((_resolve, reject) => {
                window.testRejectShare = () => reject(new Error('Clipboard blocked'));
              })
            : Promise.resolve(),
      },
    });
    // Keep the job in progress without depending on a native codec for this UI race.
    window.Worker = class {
      postMessage() {}
      terminate() {}
    };
  });
  await openVideo(page);
  const share = page.locator('#captureDialog [data-action="share"]');
  const feedback = page.locator('#captureShareStatus');
  const cancel = page.locator('#cancelExportButton');
  await share.click();
  await expect(feedback).toHaveText('Configuration link copied');
  await expect(feedback).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#statusLine')).toHaveText('');
  await page.screenshot({ path: testInfo.outputPath('capture-copy-feedback.png') });
  await page.evaluate(() => (window.testHoldShare = true));

  for (const cancelBeforeRejection of [false, true]) {
    await share.click();
    await expect.poll(() => page.evaluate(() => typeof window.testRejectShare)).toBe('function');
    await exportButton(page).click();
    await expect(cancel).toBeFocused();
    await cancel.press('Tab');
    await expect(cancel).toBeFocused();
    await cancel.press('Shift+Tab');
    await expect(cancel).toBeFocused();
    if (cancelBeforeRejection) {
      await page.keyboard.press('Escape');
      await expect(exportButton(page)).toBeFocused();
    }
    await page.evaluate(async () => {
      window.testRejectShare();
      delete window.testRejectShare;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await expect(page.locator('#shareLink')).toBeHidden();
    await expect(feedback).toHaveText('');
    await expect(cancelBeforeRejection ? exportButton(page) : cancel).toBeFocused();
    if (!cancelBeforeRejection) {
      await page.keyboard.press('Escape');
      await expect(exportButton(page)).toBeFocused();
    }
  }
});

/** Instrument the native Worker/VideoEncoder boundary, never editor internals. */
async function instrumentWorker(page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.testWorkers = [];
    if (!NativeWorker) return;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.ended = false;
        this.events = [];
        if (String(args[0]).includes('/worker-')) {
          window.testWorkers.push(this);
          this.addEventListener('message', ({ data }) => {
            if (data.type === 'phase' || data.type === 'test-native-flush') this.events.push(data);
          });
        }
      }
      terminate() {
        this.ended = true;
        super.terminate();
      }
    };
  });
  let mode = 'normal';
  await page.route('**/assets/worker-*.js', async (route) => {
    if (mode === 'normal') return route.continue();
    const response = await route.fetch();
    const hook = `(() => {
      if (typeof VideoEncoder !== 'function') return;
      let phase = '', release, handled = false;
      const post = self.postMessage.bind(self);
      self.postMessage = (data, ...rest) => { if (data.type === 'phase') phase = data.phase; return post(data, ...rest); };
      const flush = VideoEncoder.prototype.flush;
      self.addEventListener('message', ({data}) => { if (data.type === 'test-release-flush') release?.(); });
      VideoEncoder.prototype.flush = function(...args) {
        if (!handled && phase === 'finalizing') {
          handled = true; post({type:'test-native-flush'});
          ${mode === 'fail' ? "return Promise.reject(new Error('Injected native flush failure'));" : 'return new Promise((resolve, reject) => { release = () => flush.apply(this,args).then(resolve,reject); });'}
        }
        return flush.apply(this,args);
      };
    })();\n`;
    await route.fulfill({ response, body: hook + (await response.text()) });
  });
  return {
    setMode: (value) => {
      mode = value;
    },
  };
}
async function waitFlush(page, testInfo) {
  await expect
    .poll(
      async () =>
        (await page.evaluate(() =>
          window.testWorkers.some((w) => w.events.some((e) => e.type === 'test-native-flush'))
        ))
          ? 'flush'
          : (await errorField(page).textContent()) || 'pending',
      { timeout: 60000 }
    )
    .not.toBe('pending');
  const held = await page.evaluate(() =>
    window.testWorkers.some((w) => w.events.some((e) => e.type === 'test-native-flush'))
  );
  if (!held) {
    const message = await errorField(page).textContent();
    if (unavailable(message) && testInfo.project.name !== 'chromium') test.skip(true, message);
    throw new Error(message || 'Native flush was not reached.');
  }
}
const allEnded = (page) =>
  page.evaluate(() => window.testWorkers.length > 0 && window.testWorkers.every((w) => w.ended));

test('a blocked native finalization cancels immediately and a new export succeeds', async ({
  page,
}, testInfo) => {
  const instrument = await instrumentWorker(page);
  instrument.setMode('hold');
  const spec = await openVideo(page);
  let count = 0;
  page.on('download', () => count++);
  await exportButton(page).click();
  await waitFlush(page, testInfo);
  await expect(page.locator('#exportStatus')).toContainText('Finalizing');
  await expect(page.locator('#cancelExportButton')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(errorField(page)).toContainText('cancelled');
  await expect(capture(page)).toBeVisible();
  await expect(exportButton(page)).toBeFocused();
  await expect.poll(() => allEnded(page)).toBe(true);
  expect(count).toBe(0);
  instrument.setMode('normal');
  const downloaded = trackDownload(page);
  await exportButton(page).click();
  await receipt(
    await waitResult(page, downloaded, testInfo.project.name === 'chromium'),
    spec,
    testInfo,
    'after-cancel'
  );
  expect(await allEnded(page)).toBe(true);
  expect(count).toBe(1);
});

test('a native flush failure releases the worker and a fresh export recovers', async ({
  page,
}, testInfo) => {
  const instrument = await instrumentWorker(page);
  instrument.setMode('fail');
  const spec = await openVideo(page);
  const downloaded = trackDownload(page);
  await exportButton(page).click();
  await waitFlush(page, testInfo);
  await expect(errorField(page)).toContainText('Injected native flush failure');
  await expect(exportButton(page)).toBeEnabled();
  await expect.poll(() => allEnded(page)).toBe(true);
  expect(downloaded()).toBeUndefined();
  instrument.setMode('normal');
  const next = trackDownload(page);
  await exportButton(page).click();
  await receipt(
    await waitResult(page, next, testInfo.project.name === 'chromium'),
    spec,
    testInfo,
    'after-failure'
  );
  expect(await allEnded(page)).toBe(true);
});

test('detached export retains its original dimensions and camera through editor resize', async ({
  page,
}, testInfo) => {
  const instrument = await instrumentWorker(page);
  instrument.setMode('hold');
  await selectableShare(page);
  const spec = await openVideo(page);
  const shareLink = capture(page).locator('#shareLink');
  await page.locator('#captureDialog [data-action="share"]').click();
  await expect(shareLink).toBeVisible();
  const before = new URL(await shareLink.inputValue()).hash;
  const downloaded = trackDownload(page);
  await exportButton(page).click();
  await waitFlush(page, testInfo);
  await page.setViewportSize({ width: 640, height: 560 });
  await expect(page.locator('#resolutionInput')).toBeDisabled();
  await page.evaluate(() => window.testWorkers.at(-1).postMessage({ type: 'test-release-flush' }));
  await receipt(
    await waitResult(page, downloaded, testInfo.project.name === 'chromium'),
    spec,
    testInfo,
    'resize-safe'
  );
  expect(await allEnded(page)).toBe(true);
  await page.locator('#captureDialog [data-action="share"]').click();
  await expect(shareLink).toBeVisible();
  expect(new URL(await shareLink.inputValue()).hash).toBe(before);
  await expect(page.locator('#playButton')).toHaveText('Play');
});
