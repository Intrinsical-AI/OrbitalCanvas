import {
  test,
  expect,
  openEditor,
  editPanel,
  more,
  storedDocument,
  watchWrites,
  writes,
} from './helpers.js';

const A = '#v=2&numPoints=12&size=3&orbit=0';
const B = '#v=2&view=2d&numPoints=113&appearance=light&orbit=0';
const C = '#v=2&numPoints=30&spawn=static&ringCount=4&orbit=0';
const navigate = (page, hash) => page.evaluate((next) => (location.hash = next), hash);
const summary = (page) => page.locator('#compositionSummary');
const notice = (page) => page.locator('#statusLine');

test('navigates through configuration links without rebuilding the editor', async ({ page }) => {
  await watchWrites(page);
  await openEditor(page, A);
  await editPanel(page);
  await page.locator('#playButton').click();
  await navigate(page, B);
  await expect(summary(page)).toContainText('113 particles per ring · Playing');
  await expect(page.locator('#canvas')).toHaveAttribute('data-view', '2d');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('#editPage')).toBeVisible();
  await expect(page.locator('#numPointsControl')).toHaveValue('113');

  await page.goBack();
  await expect(summary(page)).toContainText('12 particles per ring · Playing');
  await page.goForward();
  await expect(summary(page)).toContainText('113 particles per ring · Playing');
  await page.locator('#playButton').click();
  await navigate(page, B);
  await expect(summary(page)).toContainText('113 particles per ring · Paused');
  await expect(page.locator('#editPage')).toBeVisible();
  expect(await writes(page)).toBe(0);
});

test('closes Help on navigation and keeps its preferences', async ({ page }) => {
  await watchWrites(page);
  await openEditor(page, A);
  await more(page, 'shortcutsButton');
  await page.locator('#shortcutsEnabled').uncheck();
  await page.locator('#diagnosticsEnabled').check();
  await navigate(page, B);
  await expect(page.locator('#shortcuts')).toBeHidden();
  await expect(page.locator('#moreMenu summary')).toBeFocused();
  await expect(page.locator('#diagnostics')).toBeVisible();
  await more(page, 'shortcutsButton');
  await expect(page.locator('#shortcutsEnabled')).not.toBeChecked();
  await expect(page.locator('#diagnosticsEnabled')).toBeChecked();
  expect(await writes(page)).toBe(0);
});

test('commits the previous document before navigation and protects its saved copy', async ({
  page,
}) => {
  await watchWrites(page);
  await openEditor(page, A);
  await editPanel(page);
  const field = page.getByRole('spinbutton', { name: 'Particles per ring value', exact: true });
  await field.fill('37');
  await navigate(page, B);
  await expect(field).toHaveValue('113');
  await expect(field).toBeFocused();
  await expect(page).toHaveURL((url) => url.hash === B);
  expect((await storedDocument(page)).parameters.numPoints).toBe(37);
  expect(await writes(page)).toBe(1);
  await expect(page.locator('.desktop-actions [data-action="undo"]')).toBeDisabled();

  await navigate(page, '#v=2&unknown=1');
  await expect(notice(page)).toContainText('Unknown link parameter');
  await expect(summary(page)).toContainText('72 particles per ring · Paused');
  expect((await storedDocument(page)).parameters.numPoints).toBe(37);
  await navigate(page, '');
  await expect(summary(page)).toContainText('37 particles per ring · Paused');
  expect(await writes(page)).toBe(1);

  await navigate(page, B);
  await expect(summary(page)).toContainText('113 particles per ring');
  await field.fill('110');
  await field.press('Enter');
  await expect(page).toHaveURL((url) => url.hash === '');
  expect((await storedDocument(page)).parameters.numPoints).toBe(110);
  expect(await writes(page)).toBe(2);
});

test('finishes a held camera gesture and leaves the incoming fragment in place', async ({
  page,
}) => {
  await watchWrites(page);
  await openEditor(page, A);
  const canvas = page.locator('#canvas');
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + 80, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 80);
  await navigate(page, C + '&yaw=45');
  await expect(summary(page)).toContainText('Static · 4 rings · 30 particles');
  await page.mouse.move(box.x + 180, box.y + 80);
  await page.mouse.up();
  await expect(page.locator('#cameraSummary')).toContainText('Yaw 45°');
  await expect(page).toHaveURL((url) => url.hash === C + '&yaw=45');
  expect((await storedDocument(page)).parameters.numPoints).toBe(12);
  expect(await writes(page)).toBe(1);
});

test('a range drag spanning navigation only edits the previous composition', async ({ page }) => {
  await watchWrites(page);
  await openEditor(page, A);
  await editPanel(page);
  const range = page.locator('#numPointsControl');
  const box = await range.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await expect(range).not.toHaveValue('12');
  const outgoingValue = Number(await range.inputValue());
  await navigate(page, B);
  await expect(range).toHaveValue('113');
  await page.mouse.move(box.x + box.width * 0.8, y);
  await page.mouse.up();
  await expect(range).toHaveValue('113');
  await expect(page).toHaveURL((url) => url.hash === B);
  expect((await storedDocument(page)).parameters.numPoints).toBe(outgoingValue);
  expect(await writes(page)).toBe(1);
});

for (const kind of ['camera', 'slider', 'number']) {
  test(`a held ${kind} key does not edit the incoming configuration`, async ({ page }) => {
    await watchWrites(page);
    await openEditor(page, A);
    if (kind !== 'camera') await editPanel(page);
    const control =
      kind === 'number'
        ? page.getByRole('spinbutton', { name: 'Particles per ring value', exact: true })
        : page.locator(kind === 'camera' ? '#canvas' : '#numPointsControl');
    const key = kind === 'camera' ? 'ArrowRight' : 'ArrowUp';

    await control.focus();
    await page.keyboard.down(key);
    await navigate(page, C + '&yaw=45');
    await expect(summary(page)).toContainText('Static · 4 rings · 30 particles');
    await expect(control).toBeFocused();
    const saved = await writes(page);

    await page.keyboard.down(key);
    await page.keyboard.up(key);
    if (kind === 'camera') await expect(page.locator('#cameraSummary')).toContainText('Yaw 45°');
    else await expect(control).toHaveValue('30');
    await expect(page).toHaveURL((url) => url.hash === C + '&yaw=45');
    expect(await writes(page)).toBe(saved);

    // A new keystroke still edits the newly opened composition.
    await control.press(key);
    if (kind === 'camera') await expect(page.locator('#cameraSummary')).toContainText('Yaw 52°');
    else await expect(control).toHaveValue('31');
  });
}

test('leaves old share and PNG callbacks behind across navigation', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () =>
          new Promise((_resolve, reject) => {
            window.testRejectShare = reject;
          }),
      },
    });
    HTMLCanvasElement.prototype.toBlob = (callback) => {
      window.testFinishPng = callback;
    };
  });
  await openEditor(page, A);
  await more(page, 'shareButton');
  const sharedHash = new URL(page.url()).hash;
  await expect.poll(() => page.evaluate(() => typeof window.testRejectShare)).toBe('function');
  await navigate(page, B);
  await expect(summary(page)).toContainText('113 particles per ring');
  await navigate(page, sharedHash);
  await expect(summary(page)).toContainText('12 particles per ring');
  await page.evaluate(() => window.testRejectShare(new Error('Delayed clipboard error')));
  await expect(page.locator('#shareLink')).toBeHidden();

  await page.locator('#captureButton').click();
  await page.locator('#exportButton').click();
  await expect.poll(() => page.evaluate(() => typeof window.testFinishPng)).toBe('function');
  await navigate(page, C);
  await expect(page.locator('#captureDialog')).toBeHidden();
  await expect(page.locator('#captureButton')).toBeFocused();
  await expect(summary(page)).toContainText('Static · 4 rings · 30 particles');
  const downloads = [];
  page.on('download', (file) => downloads.push(file));
  const urls = await page.evaluate(() => {
    let created = 0;
    URL.createObjectURL = () => {
      created++;
      return 'blob:stale';
    };
    window.testFinishPng(new Blob(['stale']));
    return created;
  });
  expect(urls).toBe(0);
  expect(downloads).toHaveLength(0);
  await expect(notice(page)).toHaveText('Composition opened');
});

for (const outcome of ['success', 'failure', 'cancel']) {
  test(`opens the latest configuration after an export ends with ${outcome}`, async ({ page }) => {
    await page.addInitScript(() => {
      window.Worker = class {
        postMessage({ job }) {
          window.testExportJob = job;
          window.testFinishExport = (data) => this.onmessage({ data });
        }
        terminate() {
          window.testTerminated = true;
        }
      };
    });
    await watchWrites(page);
    await openEditor(page, A);
    await page.locator('#playButton').click();
    await page.locator('#captureButton').click();
    await page.locator('#captureType').selectOption('video');
    await page.locator('#exportButton').click();
    const waiting = page.locator('#captureNavigation');
    await navigate(page, B);
    await expect(waiting).toHaveText('The new configuration will open after export.');
    await navigate(page, A);
    await expect(waiting).toHaveText('');
    await navigate(page, C);
    await expect(waiting).toHaveText('The new configuration will open after export.');
    await expect(summary(page)).toContainText('12 particles per ring · Paused');
    expect(await page.evaluate(() => window.testExportJob.document.parameters.numPoints)).toBe(12);

    if (outcome === 'success') {
      const download = page.waitForEvent('download');
      await page.evaluate(() =>
        window.testFinishExport({
          type: 'complete',
          result: { buffer: new ArrayBuffer(16), mimeType: 'video/mp4', extension: 'mp4' },
        })
      );
      expect((await download).suggestedFilename()).toMatch(/\.mp4$/);
    } else if (outcome === 'failure') {
      await page.evaluate(() =>
        window.testFinishExport({ type: 'error', message: 'Test encode failure' })
      );
    } else {
      await page.keyboard.press('Escape');
    }

    await expect(page.locator('#captureDialog')).toBeHidden();
    await expect(page.locator('#captureButton')).toBeFocused();
    await expect(summary(page)).toContainText('Static · 4 rings · 30 particles per ring · Playing');
    await expect(page).toHaveURL((url) => url.hash === C);
    await expect(notice(page)).toContainText(
      {
        success: 'Download started: orbital-canvas-',
        failure: 'Test encode failure',
        cancel: 'Export cancelled.',
      }[outcome]
    );
    expect(await page.evaluate(() => window.testTerminated)).toBe(true);
    expect(await writes(page)).toBe(0);
  });
}
