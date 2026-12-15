import { test as base, expect } from '@playwright/test';

export { expect };
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await use(page);
    expect(errors, 'uncaught page errors').toEqual([]);
  },
});

// UI interaction tests do not need thousands of particle subpaths. Rendering fidelity
// is covered separately with the real presets and reference traces.
export const INTERACTION_LINK = '#v=2&numPoints=12&maxRings=3&shape=disc&orbit=0';
const DOCUMENT_KEY = 'orbital-canvas:document:v2';
export const storedDocument = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)), DOCUMENT_KEY);
export const writes = (page) => page.evaluate(() => window.testDocumentWrites);

export async function watchWrites(page) {
  await page.addInitScript((key) => {
    window.testDocumentWrites = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) window.testDocumentWrites++;
      return setItem.call(this, name, value);
    };
  }, DOCUMENT_KEY);
}
export async function openEditor(page, hash = INTERACTION_LINK) {
  const previous = page.url().split('#')[0];
  await page.goto('./' + hash);
  // A fragment-only navigation does not boot a new document.
  if (page.url().split('#')[0] === previous) await page.reload();
  await expect(page.locator('#versionLabel')).toContainText('Orbital Canvas ·');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('#canvas')).toBeVisible();
}
export async function editPanel(page) {
  await page.locator('#panelToggle').click();
  await expect(page.locator('#editPage')).toBeVisible();
}
export async function numeric(page, label, value, key = 'Enter') {
  const field = page.getByRole('spinbutton', { name: label + ' value', exact: true });
  await field.fill(String(value));
  await field.press(key);
}
export async function more(page, id) {
  if (!(await page.locator('#moreMenu').evaluate((node) => node.open)))
    await page.locator('#moreMenu summary').click();
  await page.locator('#' + id).click();
}
// One visible copy per layout: the bottom bar from 720px, the inspector header below it.
export const historyAction = (page, name) =>
  page.locator(`[data-action="${name.toLowerCase()}"]:visible`);
export const undo = (page) => historyAction(page, 'Undo').click();
export const redo = (page) => historyAction(page, 'Redo').click();
export async function selectableShare(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('Clipboard unavailable');
        },
      },
      configurable: true,
    });
  });
}
