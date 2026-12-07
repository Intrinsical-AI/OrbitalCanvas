import { afterEach, expect, it, vi } from 'vitest';
import { download } from '../src/ui/download.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([false, true])(
  'releases the object URL even if clicking the download throws: %s',
  (failed) => {
    vi.useFakeTimers();
    const anchor = {
      click: vi.fn(() => {
        if (failed) throw new Error('Download blocked');
      }),
    };
    vi.stubGlobal('document', { createElement: () => anchor });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const blob = new Blob(['image'], { type: 'image/png' });
    if (failed) expect(() => download(blob, 'png')).toThrow('Download blocked');
    else expect(download(blob, 'png')).toMatch(/^orbital-canvas-.*\.png$/);
    expect(anchor.href).toBe('blob:test');
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
  }
);
