import { Scene } from '../core/scene.js';
import { Camera } from './camera.js';
import { createProjector } from './projectors.js';
import { Renderer } from './renderer.js';

export const PALETTES = {
  light: { background: '#ffffff', foreground: '#000000' },
  dark: { background: '#000000', foreground: '#ffffff' },
};

/** Editor, preview and worker share this engine, not their clocks or canvas resources. */
export class Artwork {
  constructor(document, context, surface, population) {
    this.document = document;
    this.scene = new Scene(document.parameters, document.rangeMode, population);
    this.camera = new Camera(document.camera);
    this.projector = createProjector(document.view, this.camera);
    this.renderer = new Renderer(context, surface);
  }
  #syncProjection() {
    if (this.projector.id !== this.document.view)
      this.projector = createProjector(this.document.view, this.camera);
  }
  update(changes) {
    this.#syncProjection();
    // Camera gestures only update the live pose. Allocate a key set for scene edits only.
    let keys;
    for (const { group, key } of changes) {
      if (group === 'parameters' || key === 'rangeMode') (keys ??= new Set()).add(key);
    }
    return keys ? this.scene.update(keys, this.document.rangeMode) : false;
  }
  advance(dt, interacting = false, spawnAtEnd = true) {
    this.scene.advance(dt, spawnAtEnd);
    this.camera.advance(
      dt,
      this.document.camera.autoOrbit && this.document.view === '3d' && !interacting
    );
  }
  paint(dt = 0, clear = false, options = {}) {
    const theme = PALETTES[this.document.appearance];
    this.renderer.render(
      this.scene,
      this.projector,
      this.document.parameters,
      theme,
      dt,
      clear,
      options
    );
  }
  restart(population = 'full') {
    this.#syncProjection();
    this.scene.restart(population, this.document.rangeMode);
  }
}
