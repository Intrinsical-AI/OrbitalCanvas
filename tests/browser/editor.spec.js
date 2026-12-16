import {
  historyAction,
  test,
  INTERACTION_LINK,
  expect,
  openEditor,
  editPanel,
  numeric,
  storedDocument,
  watchWrites,
  writes,
  undo,
  redo,
  more,
  selectableShare,
} from './helpers.js';
import { readFileSync } from 'node:fs';
import { CAMERA_DEFAULTS } from '../../src/model/document.js';
const inventory = JSON.parse(
  readFileSync(new URL('../fixtures/compositions.json', import.meta.url))
);

test('opening a saved composition preserves the complete original storage', async ({ page }) => {
  const documentKey = 'orbital-canvas:document:v2';
  const preferencesKey = 'orbital-canvas:preferences:v2';
  const entries = {
    [documentKey]: JSON.stringify(inventory.document, null, 2),
    [preferencesKey]:
      '{ "shortcuts": false, "groups": { "form": true, "motion": 1 }, "authored": { "notes": "preserve" } }',
    [documentKey + ':recovery:1']: 'Earlier composition',
    [preferencesKey + ':recovery:1']: 'Earlier preferences',
  };
  await page.addInitScript((values) => {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
    window.testStorageWrites = [];
    for (const method of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (...args) {
        window.testStorageWrites.push([method, args[0]]);
        return original.apply(this, args);
      };
    }
  }, entries);
  await openEditor(page, '');
  await expect(page.locator('#numPointsControl')).toHaveValue(String(inventory.defaults.numPoints));
  const state = await page.evaluate(() => ({
    entries: Object.fromEntries(Object.entries(localStorage)),
    writes: window.testStorageWrites,
  }));
  expect(state).toEqual({ entries, writes: [] });
  await editPanel(page);
  await page.getByText('Motion', { exact: true }).click();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), preferencesKey + ':recovery:2'))
    .toBe(entries[preferencesKey]);
  const saved = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  expect(saved[documentKey]).toBe(entries[documentKey]);
  expect(saved[preferencesKey + ':recovery:1']).toBe(entries[preferencesKey + ':recovery:1']);
  expect(JSON.parse(saved[preferencesKey]).groups).toEqual({ form: true, motion: true });
});

test('no-op and cancelled gestures preserve the link; effective commits persist once', async ({
  page,
}) => {
  await watchWrites(page);
  await openEditor(page, INTERACTION_LINK);
  await page.locator('#viewToggle [data-value="3d"]').click();
  await expect.poll(() => writes(page)).toBe(0);
  expect(new URL(page.url()).hash).toBe(INTERACTION_LINK);
  await editPanel(page);
  const slider = page.locator('#sizeControl');
  await slider.dispatchEvent('pointerdown', { pointerId: 1, button: 0 });
  await slider.evaluate((field) => {
    field.value = '5';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(slider).toHaveValue('5');
  expect(await writes(page)).toBe(0);
  expect(new URL(page.url()).hash).toBe(INTERACTION_LINK);
  await slider.dispatchEvent('pointercancel', { pointerId: 1 });
  await expect(slider).toHaveValue('3');
  expect(await writes(page)).toBe(0);
  expect(new URL(page.url()).hash).toBe(INTERACTION_LINK);
  await numeric(page, 'Particle size', 4.5);
  await expect.poll(() => writes(page)).toBe(1);
  expect(new URL(page.url()).hash).toBe('');
  expect((await storedDocument(page)).parameters.size).toBe(4.5);
  await undo(page);
  await expect(slider).toHaveValue('3');
  await expect(page.locator('#statusLine')).toHaveText('Undid Particle size');
  const field = page.getByRole('spinbutton', { name: 'Particle size value', exact: true });
  await field.focus();
  await page.keyboard.press('Control+y');
  await expect(historyAction(page, 'Redo')).toBeEnabled();
  expect(await writes(page)).toBe(2);
  await page.locator('#canvas').focus();
  await page.keyboard.press('Control+y');
  await expect(slider).toHaveValue('4.5');
  await expect(page.locator('#statusLine')).toHaveText('Redid Particle size');
  expect(await writes(page)).toBe(3);

  await slider.dispatchEvent('pointerdown', { pointerId: 1, button: 0 });
  await slider.evaluate((field) => {
    field.value = '5.5';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(slider).toHaveValue('5.5');
  await undo(page);
  await expect(slider).toHaveValue('4.5');
  await expect(page.locator('#statusLine')).toHaveText('Undid Particle size');
});

test('slider keyboard gestures group repeats; pending edits abandon redo', async ({ page }) => {
  await watchWrites(page);
  await openEditor(page);
  await editPanel(page);
  const slider = page.locator('#sizeControl');
  await slider.focus();
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowUp');
  expect(await writes(page)).toBe(0);
  await page.keyboard.up('ArrowRight');
  expect(await writes(page)).toBe(0);
  await page.keyboard.up('ArrowUp');
  await expect.poll(() => writes(page)).toBe(1);
  const changed = (await storedDocument(page)).parameters.size;
  expect(changed).toBeGreaterThan(3);
  await undo(page);
  await expect(slider).toHaveValue('3');
  await expect(page.locator('#statusLine')).toHaveText('Undid Particle size');
  await slider.focus();
  await page.keyboard.down('ArrowRight');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.up('ArrowRight');
  await expect(historyAction(page, 'Redo')).toBeDisabled();
  expect((await storedDocument(page)).parameters.size).toBeGreaterThan(3);
});

test('Safe clamping is one reversible edit without losing Experimental ranges', async ({
  page,
}) => {
  await openEditor(
    page,
    '#v=2&range=experimental&numPoints=240&maxRings=48&ringSpacing=0.5&shape=disc&chordAlpha=0&orbit=0'
  );
  await expect(page.locator('#budgetNotice')).toBeVisible();
  await editPanel(page);
  const points = page.getByRole('spinbutton', { name: 'Particles per ring value' });
  await expect(points).toHaveAttribute('max', '240');
  await page.locator('#sceneSettings summary').click();
  await page.locator('#rangeSelect').selectOption('safe');
  await expect(page.locator('#numPointsControl')).toHaveValue('128');
  await expect(points).toHaveAttribute('max', '128');
  expect((await storedDocument(page)).parameters).toMatchObject({
    numPoints: 128,
    maxRings: 25,
    ringSpacing: 0.01,
  });
  await expect(page.locator('#budgetNotice')).toHaveText('');
  await undo(page);
  await expect(page.locator('#rangeSelect')).toHaveValue('experimental');
  await expect(page.locator('#numPointsControl')).toHaveValue('240');
  await expect(points).toHaveAttribute('max', '240');
  expect((await storedDocument(page)).parameters).toMatchObject({
    numPoints: 240,
    maxRings: 48,
    ringSpacing: 0.005,
  });
  await redo(page);
  await expect(page.locator('#rangeSelect')).toHaveValue('safe');
  await expect(points).toHaveAttribute('max', '128');
});

test('presets keep the inventory, restore lifecycle and reapply without artificial history', async ({
  page,
}, testInfo) => {
  await watchWrites(page);
  await openEditor(
    page,
    '#v=2&view=2d&appearance=light&spawn=static&numPoints=12&ringCount=3&shape=disc&zoom=2&orbit=0'
  );
  await expect(page.locator('#restartButton')).toHaveText('Restart composition');
  await page.locator('#presetsButton').click();
  await expect(page.locator('#inspectorTitle')).toHaveText('Presets');
  await expect(page.locator('#presetCards button')).toHaveCount(4);
  await expect
    .poll(() =>
      page
        .locator('#presetCards img')
        .evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0))
    )
    .toBe(true);
  expect(
    await page
      .locator('#presetCards img')
      .evaluateAll((images) =>
        images.every((image) => getComputedStyle(image).filter === 'invert(1)')
      )
  ).toBe(true);
  await page.locator('[data-preset="armature"]').click();
  await expect(page.locator('#presetName')).toHaveText('Armature');
  await expect(page.locator('[data-preset="armature"]')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.preset-state')).toHaveText('Current preset: Armature');
  await expect(page.locator('.preset-state')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('presets-light.png') });
  await expect(page.locator('#restartButton')).toHaveText('Restart introduction');
  let doc = await storedDocument(page);
  expect(doc.parameters).toEqual({
    ...inventory.defaults,
    continuousChords: false,
    ...inventory.presets[1].values,
  });
  expect(doc).toMatchObject({
    view: '2d',
    appearance: 'light',
    camera: { zoom: 2, autoOrbit: false },
  });
  await page.locator('[data-preset="armature"]').click();
  await expect(page.locator('#statusLine')).toContainText('restarted');
  expect(await writes(page)).toBe(1);
  await undo(page);
  doc = await storedDocument(page);
  expect(doc.parameters.spawnMode).toBe('static');
  await redo(page);
  await expect(page.locator('#presetName')).toHaveText('Armature');
  await page.locator('#variationButton').click();
  doc = await storedDocument(page);
  expect(doc.parameters.color).toBe('auto');
  expect(doc.parameters.shape).toBe('icosahedron');
  expect(doc.camera.zoom).toBe(2);
  await expect(page.locator('#presetName')).toHaveText('Custom');
  await expect(page.locator('#presetCards [aria-current="true"]')).toHaveCount(0);
});

test('numeric fields snap, clamp and recover from blank input; Auto colour remains distinct', async ({
  page,
}) => {
  await openEditor(page);
  await editPanel(page);
  await numeric(page, 'Particle size', '99', 'Tab');
  await expect(page.locator('#sizeControl')).toHaveValue('7');
  await numeric(page, 'Plane tilt per ring', '90');
  expect((await storedDocument(page)).parameters.planeAngle).toBeCloseTo(Math.PI / 2, 12);
  await expect(
    page.getByRole('spinbutton', { name: 'Plane tilt per ring value' })
  ).toHaveAccessibleDescription('°');
  const size = page.getByRole('spinbutton', { name: 'Particle size value', exact: true });
  await size.fill('');
  await size.press('Enter');
  await expect(size).toHaveValue('7');
  await page
    .locator('.control-group')
    .filter({ has: page.getByText('Style', { exact: true }) })
    .locator('summary')
    .click();
  await expect(page.getByRole('group', { name: 'Particle shape' })).toBeVisible();
  await expect(page.locator('label[for="shapeControl"]')).toHaveCount(0);
  await page.locator('#colorControl').evaluate((field) => {
    field.value = '#123456';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect((await storedDocument(page)).parameters.color).toBe('#123456');
  const contrast = page.locator('#colorContrastNote');
  await expect(contrast).toHaveText('Low contrast against the dark background · 1.7:1');
  await expect(page.locator('#colorControl')).toHaveAccessibleDescription(/Low contrast/);
  await page.locator('[data-auto-color]').click();
  expect((await storedDocument(page)).parameters.color).toBe('auto');
  await expect(contrast).toBeHidden();
  await page.locator('#resetButton').click();
  await expect(page.locator('#sizeControl')).toHaveValue('3');
});

test('parameter changes leave unrelated DOM labels and selections intact', async ({ page }) => {
  await openEditor(page);
  await editPanel(page);
  await expect(page.locator('#speedControl')).toHaveAttribute('aria-valuetext', '0.5 rad/s');
  await page.evaluate(() => {
    window.testUnrelatedMutations = 0;
    window.testUnrelatedObserver = new MutationObserver((records) => {
      window.testUnrelatedMutations += records.length;
    });
    const watch = window.testUnrelatedObserver;
    for (const id of [
      'presetName',
      'themeButton',
      'restartButton',
      'compositionSummary',
      'cameraSummary',
    ])
      watch.observe(document.getElementById(id), {
        childList: true,
        characterData: true,
        subtree: true,
      });
    watch.observe(document.getElementById('canvas'), {
      attributes: true,
      attributeFilter: ['aria-label', 'role', 'aria-describedby', 'data-view'],
    });
    for (const id of ['viewToggle', 'presetCards'])
      watch.observe(document.getElementById(id), {
        attributes: true,
        attributeFilter: ['aria-pressed', 'aria-current'],
        subtree: true,
      });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  });
  await numeric(page, 'Particle size', 4);
  await expect(page.locator('#sizeControl')).toHaveValue('4');
  expect(
    await page.evaluate(() => {
      window.testUnrelatedMutations += window.testUnrelatedObserver.takeRecords().length;
      window.testUnrelatedObserver.disconnect();
      return window.testUnrelatedMutations;
    })
  ).toBe(0);
});

test('an unchanged group reset preserves its shared link and creates no edit', async ({ page }) => {
  const hash = '#v=2&numPoints=12&shape=disc&ringCount=5&orbit=0';
  await watchWrites(page);
  await openEditor(page, hash);
  await editPanel(page);
  await page.getByText('Form', { exact: true }).click();
  await page.getByRole('button', { name: 'Reset Form', exact: true }).click();
  await expect(page.locator('#statusLine')).toHaveText('Form already at defaults');
  await expect(historyAction(page, 'Undo')).toBeDisabled();
  expect(await writes(page)).toBe(0);
  expect(new URL(page.url()).hash).toBe(hash);
  await expect(page.locator('#numPointsControl')).toHaveValue('12');
});

test('group resets affect only applicable enabled advanced controls in one transaction', async ({
  page,
}) => {
  await watchWrites(page);
  await openEditor(
    page,
    '#v=2&numPoints=40&planeAngle=30&speed=2&size=4&chordAlpha=0&trailHalfLife=0&innerRatio=30&ringSpacing=12&maxRings=5&ringCount=9&circleInterval=1.5&lineWidth=3&edgeFrequency=1700&chromaticChords=1&glow=1&shape=disc&orbit=0'
  );
  await editPanel(page);
  await expect(page.locator('#chordSettingsHint')).toBeVisible();
  await page.getByText('Form', { exact: true }).click();
  const resetForm = page.getByRole('button', { name: 'Reset Form', exact: true });
  await resetForm.click();
  await expect(page.locator('#statusLine')).toHaveText('Form reset');
  expect(await writes(page)).toBe(1);
  expect((await storedDocument(page)).parameters).toMatchObject({
    numPoints: 40,
    planeAngle: Math.PI / 6,
    innerRatio: 0.1,
    ringSpacing: 0.08,
    maxRings: 12,
    ringCount: 9,
  });
  await resetForm.click();
  expect(await writes(page)).toBe(1);
  await undo(page);
  await expect(historyAction(page, 'Undo')).toBeDisabled();
  expect((await storedDocument(page)).parameters).toMatchObject({
    innerRatio: 0.3,
    ringSpacing: 0.12,
    maxRings: 5,
    ringCount: 9,
  });
  await expect(page.locator('#statusLine')).toHaveText('Undid Form reset');
  await redo(page);

  await page.getByText('Motion', { exact: true }).click();
  await expect(page.locator('#edgeFrequencyControl')).toBeDisabled();
  await expect(page.locator('#edgeFrequencyControl')).toHaveAttribute(
    'aria-describedby',
    'chordSettingsHint'
  );
  await expect(
    page.getByRole('spinbutton', { name: 'Chord change interval value' })
  ).toHaveAttribute('aria-describedby', 'edgeFrequencyUnit chordSettingsHint');
  await expect(page.getByRole('button', { name: 'Reset Chord change interval' })).toBeDisabled();
  await page.getByRole('button', { name: 'Reset Motion', exact: true }).click();
  expect((await storedDocument(page)).parameters).toMatchObject({
    speed: 2,
    trailHalfLife: 0,
    circleInterval: 0.8,
    edgeFrequency: 1700,
  });
  await page.getByText('Style', { exact: true }).click();
  for (const name of ['Chord width', 'Chromatic chords']) {
    await expect(page.getByRole('button', { name: 'Reset ' + name })).toBeDisabled();
  }
  await expect(page.locator('#lineWidthControl')).toBeDisabled();
  await expect(page.locator('#chromaticChordsControl')).toBeDisabled();
  await page.getByRole('button', { name: 'Reset Style', exact: true }).click();
  expect((await storedDocument(page)).parameters).toMatchObject({
    size: 4,
    chordAlpha: 0,
    lineWidth: 3,
    chromaticChords: true,
    glow: false,
    shape: 'icosahedron',
  });
  await page.locator('#sceneSettings summary').click();
  await page.locator('#spawnSelect').selectOption('static');
  await expect(page.getByRole('button', { name: 'Reset Motion', exact: true })).toBeDisabled();
  await undo(page);
  await expect(page.locator('#statusLine')).toHaveText('Undid Ring lifecycle');
  await numeric(page, 'Chord opacity', 0.14);
  await expect(page.locator('#chordSettingsHint')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Reset Chord width' })).toBeEnabled();
  expect(await page.locator('#edgeFrequencyControl').getAttribute('aria-describedby')).toBeNull();
  await expect(
    page.getByRole('spinbutton', { name: 'Chord change interval value' })
  ).toHaveAttribute('aria-describedby', 'edgeFrequencyUnit');
});

test('undo restores visible focus when a dependent chord control becomes disabled', async ({
  page,
}) => {
  await openEditor(page, '#v=2&chordAlpha=0&orbit=0');
  await editPanel(page);
  await numeric(page, 'Chord opacity', 0.14);
  await page.getByText('Style', { exact: true }).click();
  const dependent = page.locator('#lineWidthControl');
  await expect(dependent).toBeEnabled();
  await dependent.focus();
  await page.keyboard.press('Control+z');
  await expect(dependent).toBeDisabled();
  await expect(page.locator('#chordAlphaControl')).toBeFocused();
  await page.keyboard.press('Control+Shift+z');
  await expect(dependent).toBeEnabled();
  await expect(page.locator('#chordAlphaControl')).toBeFocused();
});

test('reset document restores the full document without resetting preferences', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'orbital-canvas:preferences:v2',
      JSON.stringify({
        shortcuts: false,
        diagnostics: true,
        capture: { format: 'auto', resolution: 'feed', duration: 9, fps: 60 },
      })
    )
  );
  await watchWrites(page);
  await openEditor(
    page,
    '#v=2&view=2d&range=experimental&appearance=light&spawn=static&numPoints=180&ringCount=3&zoom=2&orbit=1&shape=disc'
  );
  await editPanel(page);
  await expect(page.locator('#resetButton')).toHaveText('Reset document');
  await page.locator('#resetButton').click();
  await expect(page.locator('#sizeControl')).toHaveValue('3');
  const expected = {
    ...inventory.document,
    parameters: { ...inventory.document.parameters, continuousChords: false },
    camera: { ...CAMERA_DEFAULTS, ...inventory.document.camera, autoOrbit: false },
  };
  expect(await storedDocument(page)).toEqual(expected);
  expect(await writes(page)).toBe(1);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('orbital-canvas:preferences:v2')))
  ).toMatchObject({
    shortcuts: false,
    diagnostics: true,
    capture: { format: 'auto', resolution: 'feed', duration: 9, fps: 60 },
  });
  await undo(page);
  expect(await storedDocument(page)).toMatchObject({
    view: '2d',
    rangeMode: 'experimental',
    appearance: 'light',
    camera: { zoom: 2, autoOrbit: true },
    parameters: { spawnMode: 'static', numPoints: 180, ringCount: 3 },
  });
});

test('camera gestures use the live pose, and parameter undo does not rewind automatic orbit', async ({
  page,
}) => {
  await openEditor(page, INTERACTION_LINK.replace('orbit=0', 'orbit=1'));
  await editPanel(page);
  await page.locator('#playButton').click();
  await page.waitForTimeout(350);
  await page.locator('#playButton').click();
  await numeric(page, 'Particle size', 4);
  const pose = (await storedDocument(page)).camera;
  expect(pose.yaw).not.toBeCloseTo(inventory.document.camera.yaw, 4);
  await undo(page);
  expect((await storedDocument(page)).camera).toEqual(pose);
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 20, { steps: 3 });
  await page.mouse.up();
  await expect
    .poll(async () => (await storedDocument(page)).camera.yaw)
    .not.toBeCloseTo(pose.yaw, 4);
  await undo(page);
  expect((await storedDocument(page)).camera).toEqual(pose);
  await page.locator('#sceneSettings summary').click();
  await page.locator('#autoOrbitInput').uncheck();
  expect((await storedDocument(page)).camera).toEqual({ ...pose, autoOrbit: false });
});

test('recenter commands are no-ops in 2D and work again in 3D', async ({ page }) => {
  await watchWrites(page);
  const hash = INTERACTION_LINK + '&view=2d&yaw=45&pitch=10&zoom=2';
  await openEditor(page, hash);
  await editPanel(page);
  await page.locator('#sceneSettings summary').click();
  const inspectorRecenter = page.locator('#panel [data-action="recenter"]');
  await expect(inspectorRecenter).toBeDisabled();
  await page.locator('#moreMenu summary').click();
  await expect(page.locator('#cameraResetButton')).toBeDisabled();
  const canvas = page.locator('#canvas');
  await canvas.dblclick();
  await canvas.focus();
  await page.keyboard.press('0');
  await expect(historyAction(page, 'Undo')).toBeDisabled();
  expect(await writes(page)).toBe(0);
  expect(new URL(page.url()).hash).toBe(hash);
  await page.locator('#viewToggle [data-value="3d"]').click();
  await expect(inspectorRecenter).toBeEnabled();
  expect((await storedDocument(page)).camera.zoom).toBe(2);
  await inspectorRecenter.click();
  expect((await storedDocument(page)).camera).toEqual({
    ...CAMERA_DEFAULTS,
    ...inventory.document.camera,
    autoOrbit: false,
  });
  expect(await writes(page)).toBe(2);
});

test('share fallback stays selectable inside Capture and clears on edits or Hide UI', async ({
  page,
}, testInfo) => {
  await selectableShare(page);
  await openEditor(page);
  await more(page, 'shareButton');
  await expect(page.locator('#shareLink')).toBeVisible();
  await expect(page.locator('#statusLine')).toHaveText('Copy this configuration link');
  expect(new URL(await page.locator('#shareLink').inputValue()).hash).toContain('v=2');
  const sharedHash = new URL(page.url()).hash;
  await more(page, 'hideButton');
  await expect(page.locator('#shareLink')).toBeHidden();
  await expect(page.locator('#statusLine')).toBeEmpty();
  expect(new URL(page.url()).hash).toBe(sharedHash);
  await page.locator('#showUiButton').click();
  await more(page, 'shareButton');
  await expect(page.locator('#shareLink')).toBeVisible();
  await editPanel(page);
  await numeric(page, 'Particle size', 4);
  await expect(page.locator('#shareLink')).toBeHidden();
  expect(new URL(page.url()).hash).toBe('');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#captureButton').click();
  await page.locator('#captureDialog [data-action="share"]').click();
  await expect(page.locator('#captureDialog #shareLink')).toBeFocused();
  await expect(page.locator('#captureShareStatus')).toHaveText('Copy this configuration link');
  await expect(page.locator('#statusLine')).toHaveText('');
  await page.screenshot({ path: testInfo.outputPath('capture-share-mobile.png') });
  await page.locator('#captureClose').click();
  await expect(page.locator('#shareLink')).toBeHidden();
  await expect(page.locator('#captureShareStatus')).toHaveText('');
  await expect(page.locator('#captureButton')).toBeFocused();
});

test('late clipboard failures cannot resurrect a stale configuration link', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () =>
          new Promise((_resolve, reject) => {
            window.testRejectShare = () => reject(new Error('Clipboard blocked'));
          }),
      },
    });
  });
  const rejectPending = () =>
    page.evaluate(async () => {
      window.testRejectShare();
      delete window.testRejectShare;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  await openEditor(page);
  await more(page, 'shareButton');
  await expect.poll(() => page.evaluate(() => typeof window.testRejectShare)).toBe('function');
  await editPanel(page);
  const size = page.getByRole('spinbutton', { name: 'Particle size value', exact: true });
  await size.fill('4');
  await rejectPending();
  await expect(page.locator('#shareLink')).toBeVisible();
  await expect(size).toBeFocused();
  await expect(size).toHaveValue('4');
  await size.press('Enter');
  await expect(page.locator('#shareLink')).toBeHidden();
  expect(new URL(page.url()).hash).toBe('');

  await more(page, 'shareButton');
  await expect.poll(() => page.evaluate(() => typeof window.testRejectShare)).toBe('function');
  const sharedHash = new URL(page.url()).hash;
  const slider = page.locator('#sizeControl');
  await slider.dispatchEvent('pointerdown', { pointerId: 1, button: 0 });
  await slider.evaluate((field) => {
    field.value = '5';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await rejectPending();
  await expect(page.locator('#shareLink')).toBeHidden();
  await slider.dispatchEvent('pointercancel', { pointerId: 1 });
  await expect(slider).toHaveValue('4');
  expect(new URL(page.url()).hash).toBe(sharedHash);

  await page.locator('#captureButton').click();
  await page.locator('#captureDialog [data-action="share"]').click();
  await expect.poll(() => page.evaluate(() => typeof window.testRejectShare)).toBe('function');
  await page.locator('#captureClose').click();
  await page.locator('#captureButton').click();
  await rejectPending();
  await expect(page.locator('#shareLink')).toBeHidden();
  await expect(page.locator('#captureDialog')).toBeVisible();
});

test('blocked storage does not prevent editing or claim success', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
  });
  await openEditor(page, '');
  await editPanel(page);
  await numeric(page, 'Particle size', 4);
  await expect(page.locator('#sizeControl')).toHaveValue('4');
  await expect(page.locator('#storageNotice')).toContainText('cannot save');
  await undo(page);
  await expect(page.locator('#statusLine')).toHaveText('Undid Particle size');
  await expect(page.locator('#storageNotice')).toContainText('cannot save');
});

test('an invalid link reports its offending field and leaves saved data intact', async ({
  page,
}) => {
  await watchWrites(page);
  await openEditor(page);
  await editPanel(page);
  await numeric(page, 'Particle size', 4.5);
  const saved = await storedDocument(page);
  const hash = '#v=2&numPoints=40&size=bad';
  await openEditor(page, hash);
  await expect(page.locator('#statusLine')).toHaveText(
    'Invalid link parameter "size": expected a finite number.'
  );
  await editPanel(page);
  await expect(page.locator('#numPointsControl')).toHaveValue('72');
  await expect(page.locator('#sizeControl')).toHaveValue('3');
  expect(await storedDocument(page)).toEqual(saved);
  expect(await writes(page)).toBe(0);
  expect(new URL(page.url()).hash).toBe(hash);
});

test('reduced motion starts paused and honors an explicitly authored camera option', async ({
  page,
}) => {
  await openEditor(page, '');
  await expect(page.locator('#playButton')).toHaveText('Play');
  await editPanel(page);
  await page.locator('#sceneSettings summary').click();
  await expect(page.locator('#autoOrbitInput')).not.toBeChecked();
  await openEditor(page, INTERACTION_LINK.replace('orbit=0', 'orbit=1'));
  await expect(page.locator('#playButton')).toHaveText('Play');
  await editPanel(page);
  await page.locator('#sceneSettings summary').click();
  await expect(page.locator('#autoOrbitInput')).toBeChecked();
});
