import {
  editPanel,
  expect,
  more,
  openEditor,
  selectableShare,
  storedDocument,
  test,
  undo,
  watchWrites,
  writes,
} from './helpers.js';

test('free flight is editable in Experimental and restores the orbital pose in Safe', async ({
  page,
}) => {
  await openEditor(page, '#v=2&numPoints=12&maxRings=3&shape=disc&orbit=0&yaw=35');
  await editPanel(page);
  await page.locator('#sceneSettings summary').click();
  const mode = page.getByLabel('Camera mode');
  await expect(mode).toBeHidden();
  await page.locator('#rangeSelect').selectOption('experimental');
  const orbit = (await storedDocument(page)).camera;
  await mode.selectOption('free');
  const flight = (await storedDocument(page)).camera;
  expect(flight.mode).toBe('free');
  expect(flight.yaw).toBe(orbit.yaw);
  const x = page.getByLabel('Position X');
  await x.fill('0.2');
  await x.press('Tab');
  expect((await storedDocument(page)).camera.x).toBe(0.2);
  const canvas = page.locator('#canvas');
  await canvas.focus();
  await canvas.press('w');
  expect((await storedDocument(page)).camera.x).not.toBe(0.2);
  await undo(page);
  expect((await storedDocument(page)).camera.x).toBe(0.2);
  await page.locator('#rangeSelect').selectOption('safe');
  await expect(mode).toBeHidden();
  expect((await storedDocument(page)).camera.yaw).toBe(orbit.yaw);
  await undo(page);
  await expect(mode).toHaveValue('free');
  await expect(x).toHaveValue('0.2');
});

test('flight edits commit to the correct composition and Escape discards an unfinished pose', async ({
  page,
}) => {
  await watchWrites(page);
  const hash = '#v=2&range=experimental&mode=free&x=1&z=4';
  await openEditor(page, hash);
  await editPanel(page);
  await page.locator('#sceneSettings summary').click();
  const x = page.getByLabel('Position X');
  await x.fill('2');
  await x.press('Escape');
  await expect(x).toHaveValue('1');
  expect(await writes(page)).toBe(0);
  await x.fill('3');
  await x.press('Enter');
  expect((await storedDocument(page)).camera.x).toBe(3);
  await x.fill('4');
  await page.evaluate((next) => (location.hash = next), hash);
  await expect(x).toHaveValue('1');
  await expect(x).toBeFocused();
  expect((await storedDocument(page)).camera.x).toBe(4);
  expect(await writes(page)).toBe(2);
  await expect(page).toHaveURL((url) => url.hash === hash);
});

test('Free flight reserves S on the canvas and respects the character shortcut preference', async ({
  page,
}) => {
  await watchWrites(page);
  await openEditor(page, '#v=2&range=experimental&mode=free&z=4');
  const downloads = [];
  page.on('download', (file) => downloads.push(file));
  const canvas = page.locator('#canvas');
  await canvas.press('s');
  expect((await storedDocument(page)).camera.z).toBeCloseTo(4.08);
  await more(page, 'shortcutsButton');
  await page.locator('#shortcutsEnabled').uncheck();
  await page.locator('#shortcutsClose').click();
  await expect(page.locator('#cameraSummary')).not.toContainText('W A S D');
  await canvas.press('s');
  await canvas.press('w');
  expect(await writes(page)).toBe(1);
  expect(downloads).toHaveLength(0);
});

test('all shapes and free camera fields fit a narrow inspector', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openEditor(page, '#v=2&range=experimental&mode=free&z=4');
  await editPanel(page);
  await page.getByText('Style', { exact: true }).click();
  await page.locator('#sceneSettings summary').click();
  for (const [selector, count] of [
    ['#shapeControl button', 6],
    ['#flightFields input', 7],
  ]) {
    const controls = page.locator(selector);
    await expect(controls).toHaveCount(count);
    const fits = await controls.evaluateAll((elements) =>
      elements.every((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width >= 44 &&
          rect.height >= 44 &&
          rect.left >= 0 &&
          rect.right <= innerWidth &&
          element.scrollWidth <= element.clientWidth + 1
        );
      })
    );
    expect(fits, selector).toBe(true);
  }
  await page.locator('#shapeControl [data-value="wireframe"]').click();
  expect((await storedDocument(page)).parameters.shape).toBe('wireframe');
  await page.screenshot({ path: info.outputPath('shapes.png') });
  await page.getByLabel('Pitch (°)').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('flight.png') });
});

test('Capture remembers an exact frame count in the existing seconds preference', async ({
  page,
}) => {
  await openEditor(page);
  await page.locator('#captureButton').click();
  await page.locator('#captureType').selectOption('video');
  await page.locator('#videoFormatInput').selectOption('auto');
  await page.locator('#durationUnit').selectOption('frames');
  const duration = page.getByLabel('Duration (frames)');
  for (const [fps, frames] of [
    [24, 31],
    [30, 1829],
    [120, 1829],
    [60, 31],
  ]) {
    await page.locator('#fpsInput').selectOption(String(fps));
    await duration.fill(String(frames));
    await duration.press('Tab');
    await page.locator('#durationUnit').selectOption('seconds');
    await expect(page.locator('#durationInput')).toHaveValue(String(frames / fps));
    await page.locator('#durationUnit').selectOption('frames');
    await expect(duration).toHaveValue(String(frames));
    await expect(page.locator('#exportButton')).toBeEnabled();
  }
  await expect(page.locator('#captureSummary')).toContainText('31 frames · 0.517 s');
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('orbital-canvas:preferences:v2')).capture.duration
    )
  ).toBe(31 / 60);
  await page.locator('#captureClose').click();
  await page.reload();
  await page.locator('#captureButton').click();
  await expect(page.locator('#durationUnit')).toHaveValue('frames');
  await expect(duration).toHaveValue('31');
});

test('Escape restores unfinished numeric values before it closes Edit', async ({ page }) => {
  await openEditor(page, '#v=2&numPoints=24');
  await editPanel(page);
  const number = page.getByRole('spinbutton', { name: 'Particles per ring value' });
  await number.fill('103');
  await number.press('Escape');
  await expect(number).toHaveValue('24');
  await expect(number).toBeFocused();
  await number.press('Escape');
  await expect(page.locator('#panel')).toBeHidden();
  await expect(page.locator('#panelToggle')).toBeFocused();
});

test('Escape reverts a draft duration before closing Capture', async ({ page }) => {
  await openEditor(page);
  await page.locator('#captureButton').click();
  await page.locator('#captureType').selectOption('video');
  const duration = page.locator('#durationInput');
  await duration.fill('1.01');
  await expect(page.locator('#durationChoices')).toBeVisible();
  await duration.press('Escape');
  await expect(duration).toBeFocused();
  await expect(duration).toHaveValue('6');
  await expect(page.locator('#durationChoices')).toBeHidden();
  await expect(page.locator('#exportButton')).toBeEnabled();
  await page.locator('#durationUnit').selectOption('frames');
  await duration.fill('31');
  await duration.press('Tab');
  await duration.fill('72');
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await duration.press('Escape');
  await expect(duration).toHaveValue('31');
  await expect(page.locator('#captureSummary')).toContainText('31 frames');
  await duration.press('Escape');
  await expect(page.locator('#captureDialog')).toBeHidden();
  await expect(page.locator('#captureButton')).toBeFocused();
});

test('fractional frame durations recover explicitly and can be copied as a render job', async ({
  page,
}) => {
  await selectableShare(page);
  await openEditor(page, '#v=2&numPoints=24&planeAngle=30');
  await page.locator('#captureButton').click();
  await page.locator('#captureType').selectOption('video');
  await page.locator('#resolutionInput').selectOption('square');
  const duration = page.locator('#durationInput');
  await duration.fill('1.01');
  await page.locator('#durationUnit').selectOption('frames');
  await expect(page.locator('#durationUnit')).toHaveValue('seconds');
  await expect(duration).toHaveValue('1.01');
  await expect(page.getByRole('button', { name: 'Use 30 frames · 1 s' })).toBeVisible();
  await page.getByRole('button', { name: 'Use 31 frames · 31/30 s' }).click();
  await expect(page.locator('#durationUnit')).toHaveValue('frames');
  await expect(duration).toHaveValue('31');
  await expect(duration).toBeFocused();
  await page.getByRole('button', { name: 'Copy render job' }).click();
  const fallback = page.getByLabel('Render job JSON');
  await expect(fallback).toBeVisible();
  expect(JSON.parse(await fallback.inputValue())).toMatchObject({
    width: 1080,
    height: 1080,
    fps: 30,
    frameCount: 31,
    document: { parameters: { numPoints: 24, planeAngle: Math.PI / 6 } },
  });
  const link = page.locator('#shareLink');
  await page.locator('#captureDialog [data-action="share"]').click();
  await expect(fallback).toBeHidden();
  await expect(page.locator('#renderJobStatus')).toBeEmpty();
  await expect(link).toBeVisible();
  await page.locator('#copyRenderJob').click();
  await expect(link).toBeHidden();
  await expect(page.locator('#captureShareStatus')).toBeEmpty();
  await expect(fallback).toBeVisible();
});
