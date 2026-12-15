import { test, expect, openEditor, editPanel } from './helpers.js';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
const inventory = JSON.parse(
  readFileSync(new URL('../fixtures/compositions.json', import.meta.url))
);

async function timedArtwork(page, hash, hidden = false) {
  // Drive the real production RAF loop at exactly 60 FPS, without exposing the app.
  await page.addInitScript(() => {
    let time = 0,
      next = 0;
    const frames = new Map();
    Object.defineProperty(performance, 'now', { value: () => time });
    window.requestAnimationFrame = (callback) => {
      frames.set(++next, callback);
      return next;
    };
    window.cancelAnimationFrame = (id) => frames.delete(id);
    window.testAdvanceFrames = (count) => {
      for (let i = 0; i < count; i++) {
        time += 1000 / 60;
        const pending = [...frames];
        for (const [id, callback] of pending) {
          if (frames.delete(id)) callback(time);
        }
      }
    };
  });
  await openEditor(page, hash);
  if (hidden) {
    await page.keyboard.press('h');
    await page.locator('#canvas').focus();
    await page.keyboard.press('Space');
  } else await page.locator('#playButton').click();
  await page.evaluate(() => window.testAdvanceFrames(120));
  if (hidden) await page.keyboard.press('Space');
  else await page.locator('#playButton').click();
}

for (const [i, preset] of inventory.presets.entries()) {
  test(`@visuals preset ${preset.id}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 320 });
    await timedArtwork(page, '#' + inventory.links[i].replace(/orbit=1$/, 'orbit=0'), true);
    const png = await page
      .locator('#canvas')
      .evaluate((c) => c.toDataURL('image/png').split(',')[1]);
    await writeFile(testInfo.outputPath(`preset-${preset.id}.png`), Buffer.from(png, 'base64'));
  });
}
for (const [name, viewport] of [
  ['interface.png', { width: 1280, height: 800 }],
  ['interface-mobile.png', { width: 390, height: 844 }],
]) {
  test(`@visuals ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await timedArtwork(page, '#v=2&orbit=0');
    await editPanel(page);
    await expect(page.locator('#panel')).toBeVisible();
    await page.evaluate(() => window.testAdvanceFrames(1));
    await page.screenshot({ path: testInfo.outputPath(name) });
  });
}

test('@visuals social cover', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1200, height: 630 });
  await timedArtwork(page, '#v=2&appearance=dark&orbit=0', true);
  const png = await page.locator('#canvas').evaluate(async (artwork) => {
    const cover = document.createElement('canvas');
    cover.width = 1200;
    cover.height = 630;
    const ctx = cover.getContext('2d', { alpha: false });
    const side = artwork.height;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cover.width, cover.height);
    ctx.drawImage(artwork, (artwork.width - side) / 2, 0, side, side, 542, 15, 600, 600);

    await document.fonts.load('600 96px "Inter Tight"');
    ctx.fillStyle = '#fff';
    ctx.font = '600 96px "Inter Tight"';
    ctx.fillText('Orbital', 66, 276);
    ctx.fillText('Canvas', 66, 374);
    ctx.fillStyle = '#aaa';
    ctx.font = '400 26px "Inter Tight"';
    ctx.fillText('Generative art editor', 70, 434);
    return cover.toDataURL('image/png').split(',')[1];
  });
  await writeFile(testInfo.outputPath('social.png'), Buffer.from(png, 'base64'));
});
