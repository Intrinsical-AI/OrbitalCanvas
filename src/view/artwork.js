import { Scene } from '../core/scene.js';
import { Camera } from './camera.js';
import { createProjector } from './projectors.js';
import { Renderer } from './renderer.js';

const PALETTES = {
  light: { background: '#ffffff', foreground: '#000000' },
  dark: { background: '#000000', foreground: '#ffffff' },
};

/** Editor, preview and worker share this engine, not their clocks or canvas resources. */
export class Artwork {
  constructor(document, context, surface) {
    this.document = document;
    this.scene = new Scene(document.parameters, document.rangeMode);
    this.camera = new Camera(document.camera);
    this.projector = createProjector(document.view, this.camera);
    this.renderer = new Renderer(context, surface);
  }
  update(changes) {
    const keys = new Set(changes.filter((c) => c.group === 'parameters').map((c) => c.key));
    if (keys.size || changes.some((c) => c.group === null && c.key === 'rangeMode'))
      this.scene.update(keys, this.document.rangeMode);
    if (this.projector.id !== this.document.view)
      this.projector = createProjector(this.document.view, this.camera);
  }
  advance(dt, interacting = false) {
    this.scene.advance(dt);
    this.camera.advance(
      dt,
      this.document.camera.autoOrbit && this.document.view === '3d' && !interacting
    );
  }
  paint(dt = 0, clear = false) {
    const theme = PALETTES[this.document.appearance];
    if (clear) this.renderer.clear(theme.background);
    this.renderer.render(this.scene, this.projector, this.document.parameters, theme, dt);
  }
  restart(population = 'full') {
    this.scene.restart(population);
  }
  snapshot() {
    return structuredClone(this.document);
  }
}
