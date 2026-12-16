import { expect, it } from 'vitest';
import { defaultDocument, validateDocument, CAMERA_DEFAULTS } from '../src/model/document.js';
import { Editor } from '../src/model/editor.js';
import { PRESETS, presetValues } from '../src/model/parameters.js';
import { Artwork } from '../src/view/artwork.js';

function setup(document = defaultDocument()) {
  const editor = new Editor(document);
  const artwork = new Artwork(document, {}, { width: 640, height: 480, dpr: 1 });
  const update = (patch) => artwork.update(editor.edit(patch));
  const action = (patch, label = 'edit') => {
    editor.begin(label);
    update(patch);
    return editor.commit();
  };
  const undo = (redo = false) => {
    const entry = editor.undo(redo);
    if (entry) artwork.update(entry.changes);
    return entry;
  };
  const cancel = () => {
    const entry = editor.cancel();
    if (entry) artwork.update(entry.changes);
    return entry;
  };
  return { editor, artwork, document, update, action, undo, cancel };
}

it('groups a drag, drops no-ops and restores just the edited field', () => {
  const { editor, document, update, action, undo } = setup();
  expect(action({ parameters: { size: 3 } })).toBeNull();
  editor.begin('drag');
  update({ parameters: { size: 4 } });
  editor.begin('drag');
  update({ parameters: { size: 5 } });
  expect(editor.past).toHaveLength(0);
  expect(editor.commit().changes).toEqual([
    { group: 'parameters', key: 'size', before: 3, after: 5 },
  ]);
  undo();
  expect(document.parameters.size).toBe(3);
  undo(true);
  expect(document.parameters.size).toBe(5);
  editor.begin('revert');
  update({ parameters: { size: 6 } });
  update({ parameters: { size: 5 } });
  expect(editor.commit()).toBeNull();
  expect(editor.past).toHaveLength(1);
});

it('preserves redo on cancellation or no-op, drops it on a real new edit, and bounds history', () => {
  const { editor, document, update, action, undo, cancel } = setup();
  action({ parameters: { size: 4 } });
  undo();
  editor.begin('cancel');
  update({ parameters: { size: 5 } });
  cancel();
  expect(document.parameters.size).toBe(3);
  expect(editor.future).toHaveLength(1);
  action({ parameters: { size: 3 } });
  expect(editor.future).toHaveLength(1);
  action({ parameters: { size: 6 } });
  expect(editor.future).toHaveLength(0);
  for (let i = 0; i < 70; i++) action({ parameters: { size: i % 2 ? 3 : 4 } });
  expect(editor.past).toHaveLength(50);
});

it('cancels authored population changes without claiming to rewind the simulation', () => {
  const { editor, artwork, document, update, cancel } = setup();
  const before = structuredClone(document);
  editor.begin('Ring budget');
  update({ parameters: { maxRings: 1 } });
  expect(artwork.scene.rings.some((ring) => ring.lifecycle === 'leaving')).toBe(true);
  cancel();
  expect(document).toEqual(before);
  expect(editor.past).toHaveLength(0);
  expect(editor.pending).toBeNull();
  // A live preview may already have evicted rings; authored cancellation does not snapshot time.
  expect(artwork.scene.rings.some((ring) => ring.lifecycle === 'leaving')).toBe(true);
});

it('uses one live pose; automatic orbit never enters a parameter transaction', () => {
  const { editor, artwork, document, update, undo } = setup();
  editor.begin('size');
  update({ parameters: { size: 4 } });
  for (let i = 0; i < 100; i++) artwork.advance(0.1);
  const yaw = document.camera.yaw;
  expect(artwork.camera.pose).toBe(document.camera);
  expect(editor.commit().changes.map(({ group, key }) => [group, key])).toEqual([
    ['parameters', 'size'],
  ]);
  undo();
  expect(document.parameters.size).toBe(3);
  expect(document.camera.yaw).toBe(yaw);
  undo(true);
  expect(document.camera.yaw).toBe(yaw);
});

it('manual yaw undo restores the gesture start, whereas zoom undo keeps later yaw', () => {
  const { editor, artwork, document, action, undo } = setup();
  for (let i = 0; i < 20; i++) artwork.advance(0.1);
  const yaw = document.camera.yaw;
  action({ camera: { yaw: yaw + 0.5 } });
  undo();
  expect(document.camera.yaw).toBe(yaw);
  undo(true);
  expect(document.camera.yaw).toBe(yaw + 0.5);
  action({ camera: { zoom: 2 } });
  artwork.advance(0.1);
  const later = document.camera.yaw;
  undo();
  expect(document.camera.zoom).toBe(1);
  expect(document.camera.yaw).toBe(later);
  undo(true);
  expect(document.camera.yaw).toBe(later);
  expect(editor.past).toHaveLength(2);
});

it('toggles automatic motion at the current pose and suspends it during manual interaction', () => {
  const { artwork, document, action, undo } = setup();
  artwork.advance(0.1);
  const yaw = document.camera.yaw;
  action({ camera: { autoOrbit: false } });
  artwork.advance(0.1);
  expect(document.camera.yaw).toBe(yaw);
  undo();
  artwork.advance(0.1, true);
  expect(document.camera.yaw).toBe(yaw);
  artwork.advance(0.1);
  expect(document.camera.yaw).not.toBe(yaw);
});

it('clamps returning to Safe in one reversible edit without changing the experimental data before that action', () => {
  const doc = validateDocument({
    ...defaultDocument(),
    rangeMode: 'experimental',
    parameters: { numPoints: 240, maxRings: 48, ringSpacing: 0.005 },
  });
  const before = structuredClone(doc);
  const { artwork, action, undo } = setup(doc);
  action({ rangeMode: 'safe' });
  expect(doc.parameters).toMatchObject({ numPoints: 128, maxRings: 25, ringSpacing: 0.01 });
  expect(artwork.scene.particleCount).toBeLessThanOrEqual(4000);
  undo();
  expect(doc).toEqual(before);
  undo(true);
  expect(doc.rangeMode).toBe('safe');
});

it('presets are full parameters, keep view/camera/appearance, and restore the lifecycle', () => {
  const doc = validateDocument({
    ...defaultDocument('light'),
    view: '2d',
    parameters: { spawnMode: 'static' },
    camera: { zoom: 2, autoOrbit: false },
  });
  const { artwork, action, undo } = setup(doc);
  const pose = structuredClone(doc.camera);
  action({ parameters: presetValues(PRESETS[1]) });
  expect(artwork.scene.rings).toHaveLength(doc.parameters.maxRings);
  expect(doc.parameters.spawnMode).toBe('generative');
  expect(doc.camera).toEqual(pose);
  expect(doc.view).toBe('2d');
  expect(doc.appearance).toBe('light');
  undo();
  expect(doc.parameters.spawnMode).toBe('static');
  action(defaultDocument());
  expect(artwork.projector.id).toBe('3d');
  expect(doc.camera).toEqual(CAMERA_DEFAULTS);
});

it('makes Safe an undoable return to the preserved orbital pose', () => {
  const doc = validateDocument({
    rangeMode: 'experimental',
    camera: { yaw: 0.7, zoom: 2, mode: 'free', x: 2, freePitch: 2.9, freeZoom: 8 },
  });
  const { action, undo } = setup(doc);
  action({ rangeMode: 'safe' });
  expect(doc.camera).toMatchObject({ mode: 'orbit', yaw: 0.7, zoom: 2 });
  undo();
  expect(doc.camera).toMatchObject({ mode: 'free', x: 2, freePitch: 2.9, freeZoom: 8 });
});
