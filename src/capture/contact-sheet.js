// Copy each selected composite before the encoder requests the next frame.
// Keep only one sheet canvas, even when the source has a long pre-roll.
export function contactSheet({ width, height }, frames) {
  const scale = Math.min(1, 320 / Math.max(width, height));
  const w = Math.round(width * scale),
    h = Math.round(height * scale);
  const columns = Math.min(4, frames.length);
  const cellWidth = Math.max(164, w) + 12,
    cellHeight = h + 34;
  const canvas = new OffscreenCanvas(
    columns * cellWidth,
    Math.ceil(frames.length / columns) * cellHeight
  );
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Contact sheet rendering is unavailable.');
  ctx.fillStyle = '#18191d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '14px monospace';
  ctx.fillStyle = '#fafafa';
  ctx.imageSmoothingQuality = 'high';
  let i = 0;
  return {
    add(index, source) {
      if (index !== frames[i]) return;
      const x = (i % columns) * cellWidth,
        y = Math.floor(i / columns) * cellHeight;
      ctx.drawImage(source, x + Math.floor((cellWidth - w) / 2), y + 6, w, h);
      ctx.fillText('#' + index, x + 6, y + h + 24);
      i++;
    },
    async png() {
      if (i !== frames.length) throw new Error('Contact sheet is incomplete.');
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}
