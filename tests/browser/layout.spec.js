import {
  test,
  expect,
  openEditor,
  editPanel,
  more,
  numeric,
  storedDocument,
  INTERACTION_LINK,
} from './helpers.js';

function measureLayout() {
  const rect = (selector) => {
    const { x, y, width, height, bottom } = document
      .querySelector(selector)
      .getBoundingClientRect();
    return { x, y, width, height, bottom };
  };
  const targets = [
    ...document.querySelectorAll(
      '#topBar button, #moreMenu summary, #bottomBar button, .panel__head button, .essentials input, .essentials button'
    ),
  ].filter((field) => field.getClientRects().length);
  const numbers = [...document.querySelectorAll('.essentials .control__value')];
  return {
    art: rect('#canvas'),
    panel: rect('#panel'),
    top: rect('#topBar'),
    bottom: rect('#bottomBar'),
    head: rect('.panel__head'),
    body: rect('.panel__body'),
    firstSlider: rect('#numPointsControl'),
    secondSlider: rect('#planeAngleControl'),
    smallestTarget: Math.min(
      ...targets.flatMap((field) => [field.offsetWidth, field.offsetHeight])
    ),
    fieldPositions: numbers.map((field) => field.getBoundingClientRect().x),
    fieldBorder: getComputedStyle(numbers[0]).borderTopColor,
    editFill: getComputedStyle(document.getElementById('panelToggle')).backgroundColor,
    captureFill: getComputedStyle(document.getElementById('captureButton')).backgroundColor,
  };
}

async function expectSurfaceSize(page, dpr = 1) {
  const canvas = page.locator('#canvas');
  await expect
    .poll(() =>
      canvas.evaluate((element, dpr) => {
        const { width, height } = element.getBoundingClientRect();
        return (
          element.width === Math.round(width) * dpr && element.height === Math.round(height) * dpr
        );
      }, dpr)
    )
    .toBe(true);
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 568, height: 320 },
  { width: 640, height: 360 },
  { width: 667, height: 375 },
  { width: 719, height: 375 },
  { width: 720, height: 375 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 960, height: 640 },
]) {
  test(`actual artwork surface fits ${viewport.width}×${viewport.height}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await openEditor(page);
    await editPanel(page);
    const compactLandscape =
      viewport.width >= 568 && viewport.width > viewport.height && viewport.height <= 500;
    const side =
      viewport.width >= 1024 ||
      (viewport.width >= 720 && viewport.width > viewport.height) ||
      compactLandscape;
    let bounds;
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') await more(page, 'themeButton');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expectSurfaceSize(page);
      bounds = await page.evaluate(measureLayout);
      for (const box of [bounds.art, bounds.panel, bounds.top, bounds.bottom]) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
        expect(box.width).toBeGreaterThan(0);
        expect(box.height).toBeGreaterThan(0);
      }
      if (side) expect(bounds.panel.x + bounds.panel.width).toBeLessThanOrEqual(bounds.art.x);
      else expect(bounds.art.y + bounds.art.height).toBeLessThanOrEqual(bounds.panel.y + 1);

      // The bar shares the composition's axis once it fits beside the inspector.
      if (viewport.width >= 1024)
        expect(
          Math.abs(
            bounds.bottom.x + bounds.bottom.width / 2 - (bounds.art.x + bounds.art.width / 2)
          )
        ).toBeLessThan(1);
      expect(bounds.smallestTarget).toBeGreaterThanOrEqual(44);
      expect(Math.max(...bounds.fieldPositions) - Math.min(...bounds.fieldPositions)).toBeLessThan(
        1
      );
      expect(bounds.fieldBorder).toBe(
        theme === 'dark' ? 'rgb(107, 107, 107)' : 'rgb(119, 119, 119)'
      );
      expect(bounds.editFill).not.toBe(bounds.captureFill);
      if (viewport.height <= 500) {
        expect(bounds.head.bottom).toBeLessThanOrEqual(bounds.body.y);
        const lastVisibleSlider = viewport.height >= 375 ? bounds.secondSlider : bounds.firstSlider;
        expect(lastVisibleSlider.bottom).toBeLessThanOrEqual(bounds.body.bottom);
        expect(bounds.art.width).toBeGreaterThanOrEqual(200);
        expect(bounds.art.height).toBeGreaterThanOrEqual(170);
      }
      await page.screenshot({
        path: testInfo.outputPath(`${viewport.width}x${viewport.height}-${theme}.png`),
      });
    }
    const bar = page.locator('#bottomBar');
    const before = await bar.boundingBox();
    await page.locator('#playButton').click();
    await expect(page.locator('#playButton')).toHaveText('Pause');
    expect(await bar.boundingBox()).toEqual(before);
    await page.locator('#playButton').click();
    await page.locator('#moreMenu summary').click();
    const menu = await page.locator('.menu__body').boundingBox();
    expect(menu.y + menu.height).toBeLessThanOrEqual(viewport.height + 1);
    await page.keyboard.press('Escape');
    if (side) await expect(page.locator('#expandButton')).toBeHidden();
    else {
      await page.locator('#expandButton').click();
      const smaller = await page.locator('#canvas').boundingBox();
      expect(smaller.height).toBeLessThan(bounds.art.height);
    }
    await page.keyboard.press('h');
    await expect(page.locator('#showUiButton')).toBeVisible();
    await expect(page.locator('#panel')).toBeHidden();
    await expect
      .poll(async () => {
        const b = await page.locator('#canvas').boundingBox();
        return [b.width, b.height];
      })
      .toEqual([viewport.width, viewport.height]);
    await page.keyboard.press('p');
    await expect(page.locator('#editPage')).toBeVisible();
    await expect(page.locator('#topBar')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#panel')).toBeHidden();
    await expect(page.locator('#panelToggle')).toBeFocused();
  });
}

test('narrow layouts expose undo and redo without opening the inspector and dismiss More on outside interaction', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  const canvas = page.locator('#canvas');
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 10);
  await page.mouse.up();
  const edited = (await storedDocument(page)).camera.yaw;
  expect(edited).not.toBeCloseTo(-Math.PI / 6, 8);
  const menu = page.locator('#moreMenu');
  const openMenu = () => menu.locator('summary').click();
  await openMenu();
  const undo = menu.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  await undo.click();
  expect((await storedDocument(page)).camera.yaw).toBeCloseTo(-Math.PI / 6, 12);
  await expect(page.locator('#panel')).toBeHidden();
  await openMenu();
  const redo = menu.getByRole('button', { name: 'Redo', exact: true });
  await expect(redo).toBeEnabled();
  await redo.click();
  expect((await storedDocument(page)).camera.yaw).toBeCloseTo(edited, 12);
  await openMenu();
  await canvas.click({ position: { x: 10, y: box.height / 2 } });
  await expect(menu).toHaveJSProperty('open', false);
  await expect(canvas).toBeFocused();
  await openMenu();
  await page.locator('#playButton').focus();
  await expect(menu).toHaveJSProperty('open', false);
  await expect(page.locator('#playButton')).toBeFocused();
});

test('compact landscape keeps scroll, keyboard access and history on rotation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openEditor(page);
  await editPanel(page);
  await page.locator('#expandButton').click();
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(page.locator('#expandButton')).toBeHidden();
  await expect(page.locator('#panelToggle')).toHaveAttribute('aria-expanded', 'true');
  await numeric(page, 'Trail length', 0.6);
  await expect(page.locator('#trailHalfLifeControl')).toBeFocused();
  expect((await storedDocument(page)).parameters.trailHalfLife).toBe(0.6);

  await page.locator('#moreMenu summary').click();
  const undo = page.locator('.mobile-action [data-action="undo"]');
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(page.locator('#moreMenu summary')).toBeFocused();
  await expect(page.locator('#trailHalfLifeControl')).toHaveValue('0.12');

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.locator('#expandButton')).toBeVisible();
  await expect(page.locator('#expandButton')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#panelToggle')).toHaveAttribute('aria-expanded', 'true');
});

test('Capture keeps video export in view on desktop and portrait phones', async ({ page }) => {
  await openEditor(page);
  await page.locator('#captureButton').click();
  await expect(page.locator('#copyRenderJob')).toBeHidden();
  await page.locator('#captureType').selectOption('video');
  await page.locator('#resolutionInput').selectOption('portrait');
  for (const [width, height] of [
    [1100, 700],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    const dialog = page.locator('#captureDialog');
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (width > 320) await expect(page.locator('#exportButton')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#capturePreview')).toBeInViewport({ ratio: 1 });
  }
});

test('compact landscape Capture puts the preview beside the settings', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openEditor(page);
  await page.locator('#captureButton').click();
  const preview = page.locator('#capturePreview');
  const output = page.locator('#captureType');
  await page.screenshot({ path: testInfo.outputPath('compact-capture-png.png') });
  const [canvas, select] = await Promise.all([preview.boundingBox(), output.boundingBox()]);
  expect(canvas.x + canvas.width).toBeLessThanOrEqual(select.x);
  await expect(page.locator('#exportButton')).toBeInViewport({ ratio: 1 });
  await output.selectOption('video');
  await page.screenshot({ path: testInfo.outputPath('compact-capture-video.png') });
  await page.locator('#exportButton').scrollIntoViewIfNeeded();
  await expect(page.locator('#exportButton')).toBeInViewport({ ratio: 1 });
  await expect(preview).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#copyRenderJob').scrollIntoViewIfNeeded();
  await expect(preview).toBeInViewport({ ratio: 1 });
});

test('performance readout and composition summary remain useful outside Help without live-region spam', async ({
  page,
}) => {
  await openEditor(page);
  await expect(page.getByRole('heading', { level: 1, name: /orbital canvas/i })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Editor actions' })).toBeVisible();
  const canvas = page.getByLabel('Orbital composition', { exact: true });
  await expect(canvas).toHaveAccessibleDescription(/3D.*yaw.*pitch.*zoom.*Arrow keys/i);
  await expect(page.getByRole('application', { name: 'Orbital composition' })).toBeVisible();
  const camera = page.locator('#cameraSummary');
  const initialCamera = await camera.textContent();
  await canvas.press('ArrowRight');
  await expect(camera).not.toHaveText(initialCamera);
  await canvas.press('Control+z');
  await expect(camera).toHaveText(initialCamera);
  await page.getByRole('button', { name: '2D', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Orbital composition' })).toBeVisible();
  await expect(canvas).toHaveAccessibleDescription(/2D/);
  await expect(canvas).not.toHaveAccessibleDescription(/Arrow keys/);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const summary = page.locator('#compositionSummary');
  await expect(summary).toHaveText(
    'Custom · 3D · Generative · 3-ring budget · 12 particles per ring · Paused'
  );
  expect(await page.locator('#messages').getAttribute('aria-live')).toBeNull();
  await expect(page.locator('#messages [role="status"] [role="status"]')).toHaveCount(0);
  await more(page, 'shortcutsButton');
  await page.locator('#diagnosticsEnabled').check();
  await page.locator('#shortcutsClose').click();
  const diagnostics = page.locator('#diagnostics');
  await expect(diagnostics).toBeVisible();
  await expect(diagnostics).toHaveText('Paused · 36 particles');
  await editPanel(page);
  await numeric(page, 'Particles per ring', 24);
  await expect(diagnostics).toHaveText('Paused · 72 particles');
  await expect(summary).toContainText('24 particles per ring');
  await page.locator('#playButton').click();
  await expect(diagnostics).toHaveText(/\d+ FPS · \d+ particles/);
  await expect(summary).toContainText('Playing');
  await page.locator('#playButton').click();
  await expect(diagnostics).toHaveText(/^Paused · \d+ particles$/);
  await expect(summary).toContainText('Paused');
  await page.keyboard.press('h');
  await expect(diagnostics).toBeHidden();
  // The bare artwork still confirms shortcut actions, and Show controls recedes when idle.
  await page.keyboard.press('r');
  await expect(page.locator('#statusLine')).toBeVisible();
  await expect(page.locator('#statusLine')).toHaveText(/Variation created|Unchanged/);
  const show = page.locator('#showUiButton');
  await expect(show).toHaveAttribute('data-idle', '');
  await page.mouse.move(5, 5);
  await expect(show).not.toHaveAttribute('data-idle');
  await page.locator('#showUiButton').click();
  await expect(diagnostics).toBeVisible();
});

test('one bar navigates the inspector and restores focus to the active opener', async ({
  page,
}) => {
  await openEditor(page);
  const bar = page.getByRole('group', { name: 'Editor actions' });
  const presets = bar.getByRole('button', { name: 'Presets' });
  const edit = bar.getByRole('button', { name: 'Edit' });
  const inspector = page.getByRole('complementary', { name: 'Composition inspector' });
  const body = page.locator('#panelBody');
  await presets.press('Enter');
  await expect(body).toBeFocused();
  await expect(presets).toHaveAttribute('aria-controls', 'explorePage');
  await expect(presets).toHaveAttribute('aria-expanded', 'true');
  await expect(inspector.getByRole('heading', { name: 'Presets' })).toBeVisible();
  await expect(inspector.getByRole('tab')).toHaveCount(0);

  await edit.press('Enter');
  await expect(body).toBeFocused();
  await expect(edit).toHaveAttribute('aria-expanded', 'true');
  await expect(presets).toHaveAttribute('aria-expanded', 'false');
  await expect(inspector.getByRole('heading', { name: 'Edit' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(edit).toBeFocused();
  await expect(inspector).toBeHidden();

  await presets.click();
  await presets.click();
  await expect(inspector).toBeHidden();
  await expect(presets).toBeFocused();
});

test('inspector restores each page scroll position and preserves access to history controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  await editPanel(page);
  const inspector = page.getByRole('complementary', { name: 'Composition inspector' });
  const edit = page.locator('#panelToggle');
  const presets = page.locator('#presetsButton');
  const body = page.locator('#panelBody');
  await numeric(page, 'Particle size', 4);
  const undo = inspector.getByRole('button', { name: 'Undo', exact: true });
  const redo = inspector.getByRole('button', { name: 'Redo', exact: true });
  await undo.focus();
  await undo.press('Enter');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeFocused();
  await redo.press('Enter');
  await expect(redo).toBeDisabled();
  await expect(undo).toBeFocused();
  const scroll = await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(scroll).toBeGreaterThan(0);
  await presets.click();
  await expect(body).toHaveJSProperty('scrollTop', 0);
  await edit.click();
  await expect(body).toHaveJSProperty('scrollTop', scroll);
  await body.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(inspector).toBeVisible();
  await body.press('Escape');
  await expect(inspector).toBeHidden();
  await editPanel(page);
  await expect(body).toHaveJSProperty('scrollTop', scroll);
});

test('dialogs contain focus; typing and native activation retain their meaning', async ({
  page,
}) => {
  await openEditor(page);
  await more(page, 'shortcutsButton');
  await expect(page.locator('#shortcuts')).toBeVisible();
  const first = page.getByRole('button', { name: 'Close help' });
  const last = page.getByRole('link', { name: 'Licenses' });
  await first.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.evaluate(() => {
    document.addEventListener(
      'keydown',
      (event) => {
        window.helpTabPrevented = event.defaultPrevented;
      },
      { once: true }
    );
  });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('checkbox', { name: 'Character shortcuts' })).toBeFocused();
  expect(await page.evaluate(() => window.helpTabPrevented)).toBe(false);
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() =>
        document.getElementById('shortcuts').contains(document.activeElement)
      )
    ).toBe(true);
  }
  await page.locator('#shortcutsEnabled').uncheck();
  await page.locator('#shortcutsClose').click();
  await expect(page.locator('#moreMenu summary')).toBeFocused();
  await page.locator('#canvas').focus();
  await page.keyboard.press('p');
  await expect(page.locator('#panel')).toBeHidden();
  await page.locator('#playButton').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#playButton')).toHaveText('Pause');
  await page.keyboard.press('Space');
  await expect(page.locator('#playButton')).toHaveText('Play');
  await editPanel(page);
  const field = page.getByRole('spinbutton', { name: 'Particle size value', exact: true });
  await field.focus();
  await page.keyboard.press('h');
  await expect(page.locator('#panel')).toBeVisible();
});

test('resizing never exposes an erased paused frame and immediate Capture uses the final size', async ({
  page,
}) => {
  await openEditor(page, INTERACTION_LINK + '&appearance=light');
  const result = await page.locator('#canvas').evaluate(async (canvas) => {
    const context = canvas.getContext('2d');
    // Resizing an opaque canvas resets its pixels to black. The light scene has white corners.
    const corner = () => context.getImageData(0, 0, 1, 1).data[0];
    const samples = [];
    const observer = new ResizeObserver(() => samples.push(corner()));
    observer.observe(canvas);
    for (const width of [620, 560, 500]) {
      canvas.style.width = width + 'px';
      await new Promise(requestAnimationFrame);
    }
    await new Promise(requestAnimationFrame);
    observer.disconnect();
    const paintedWidth = canvas.width;
    canvas.style.width = '480px';
    document.getElementById('captureButton').click();
    return { samples, paintedWidth, captured: corner(), height: canvas.height };
  });
  expect(result.samples.length).toBeGreaterThan(1);
  expect(new Set(result.samples)).toEqual(new Set([255]));
  expect(result.paintedWidth).toBe(500);
  expect(result.captured).toBe(255);
  await expect(page.locator('#captureSummary')).toHaveText(`480 × ${result.height} · native PNG`);
});

test('opening and closing the panel before paint preserves the exact paused pixels', async ({
  page,
}) => {
  await openEditor(page);
  const unchanged = await page.locator('#canvas').evaluate(async (canvas) => {
    const ctx = canvas.getContext('2d');
    const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const before = pixels();
    const toggle = document.getElementById('panelToggle');
    toggle.click();
    toggle.click();
    document.getElementById('captureButton').click();
    await new Promise(requestAnimationFrame);
    const after = pixels();
    return before.length === after.length && after.every((value, i) => value === before[i]);
  });
  expect(unchanged).toBe(true);
});

test.describe('HiDPI', () => {
  test.use({ viewport: { width: 640, height: 560 }, deviceScaleFactor: 2 });
  test('DPR and resize follow the actual surface', async ({ page }) => {
    await openEditor(page);
    await expectSurfaceSize(page, 2);
    await page.setViewportSize({ width: 720, height: 600 });
    await expectSurfaceSize(page, 2);
  });
});
