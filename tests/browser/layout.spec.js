import { test, expect, openEditor, editPanel, more, numeric, storedDocument } from './helpers.js';

function measureLayout() {
  const rect = (selector) => {
    const { x, y, width, height, bottom } = document
      .querySelector(selector)
      .getBoundingClientRect();
    return { x, y, width, height, bottom };
  };
  const canvas = document.getElementById('canvas');
  const targets = [
    ...document.querySelectorAll(
      '#topBar button, #moreMenu summary, #bottomBar button, .panel__head button, .panel__tabs button, .essentials input, .essentials button'
    ),
  ].filter((field) => field.getClientRects().length);
  const numbers = [...document.querySelectorAll('.essentials .control__value')];
  return {
    art: rect('#canvas'),
    panel: rect('#panel'),
    top: rect('#topBar'),
    bottom: rect('#bottomBar'),
    head: rect('.panel__head'),
    tabs: rect('.panel__tabs'),
    body: rect('.panel__body'),
    secondControl: rect('.essentials .control:nth-child(2)'),
    pixels: [canvas.width, canvas.height],
    smallestTarget: Math.min(
      ...targets.flatMap((field) => [field.offsetWidth, field.offsetHeight])
    ),
    fieldPositions: numbers.map((field) => field.getBoundingClientRect().x),
    fieldBorder: getComputedStyle(numbers[0]).borderTopColor,
    editFill: getComputedStyle(document.getElementById('panelToggle')).backgroundColor,
    captureFill: getComputedStyle(document.getElementById('captureButton')).backgroundColor,
  };
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
]) {
  test(`actual artwork surface fits ${viewport.width}×${viewport.height}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await openEditor(page);
    await editPanel(page);
    const side = viewport.width >= 1024 || (viewport.width >= 720 && viewport.height <= 500);
    let bounds;
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') await more(page, 'themeButton');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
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
      expect(bounds.pixels).toEqual([Math.round(bounds.art.width), Math.round(bounds.art.height)]);
      expect(bounds.smallestTarget).toBeGreaterThanOrEqual(44);
      expect(Math.max(...bounds.fieldPositions) - Math.min(...bounds.fieldPositions)).toBeLessThan(
        1
      );
      expect(bounds.fieldBorder).toBe(
        theme === 'dark' ? 'rgb(107, 107, 107)' : 'rgb(119, 119, 119)'
      );
      expect(bounds.editFill).not.toBe(bounds.captureFill);
      if (viewport.height <= 500) {
        expect(bounds.head.y).toBeCloseTo(bounds.tabs.y, 0);
        expect(bounds.secondControl.bottom).toBeLessThanOrEqual(bounds.body.bottom);
      }
      await page.screenshot({
        path: testInfo.outputPath(`${viewport.width}x${viewport.height}-${theme}.png`),
      });
    }
    await page.locator('#moreMenu summary').click();
    const menu = await page.locator('.menu__body').boundingBox();
    expect(menu.y + menu.height).toBeLessThanOrEqual(viewport.height + 1);
    await page.keyboard.press('Escape');
    if (!side) {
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
  await page.locator('#showUiButton').click();
  await expect(diagnostics).toBeVisible();
});

test('tab selection, focus and exterior buttons describe the same inspector page', async ({
  page,
}) => {
  await openEditor(page);
  const opener = page
    .getByRole('group', { name: 'Editor actions' })
    .getByRole('button', { name: 'Presets' });
  await opener.click();
  const presets = page.getByRole('tab', { name: 'Presets' });
  const edit = page.getByRole('tab', { name: 'Edit' });
  await expect(presets).toBeFocused();
  await expect(opener).toHaveAttribute('aria-controls', 'explorePage');
  await presets.press('ArrowRight');
  await expect(edit).toBeFocused();
  await expect(edit).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Edit' })).toBeVisible();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await edit.press('Home');
  await expect(presets).toBeFocused();
  await presets.press('ArrowLeft');
  await expect(edit).toBeFocused();
  await edit.press('ArrowRight');
  await presets.press('End');
  await expect(edit).toBeFocused();
  await edit.press('Tab');
  await expect(page.getByRole('tabpanel', { name: 'Edit' }).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await opener.click();
  await edit.click();
  const editOpener = page
    .getByRole('group', { name: 'Editor actions' })
    .getByRole('button', { name: 'Edit' });
  await editOpener.click();
  await expect(page.getByRole('complementary', { name: 'Composition inspector' })).toBeHidden();
  await expect(editOpener).toBeFocused();
});

test('inspector restores each page scroll position and preserves access to history controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  await editPanel(page);
  const inspector = page.getByRole('complementary', { name: 'Composition inspector' });
  const edit = page.getByRole('tab', { name: 'Edit' });
  const presets = page.getByRole('tab', { name: 'Presets' });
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
  await edit.press('ArrowLeft');
  await expect(body).toHaveJSProperty('scrollTop', 0);
  await presets.press('ArrowRight');
  await expect(body).toHaveJSProperty('scrollTop', scroll);
  await edit.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(inspector).toBeVisible();
  await edit.press('Escape');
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

test('DPR and resize follow the actual surface', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 640, height: 560 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await openEditor(page);
    const measure = () =>
      page.locator('#canvas').evaluate((c) => ({
        width: c.width,
        height: c.height,
        w: Math.round(c.getBoundingClientRect().width * 2),
        h: Math.round(c.getBoundingClientRect().height * 2),
      }));
    await expect
      .poll(async () => {
        const m = await measure();
        return m.width === m.w && m.height === m.h;
      })
      .toBe(true);
    await page.setViewportSize({ width: 720, height: 600 });
    await expect
      .poll(async () => {
        const m = await measure();
        return m.width === m.w && m.height === m.h;
      })
      .toBe(true);
  } finally {
    await context.close();
  }
});
