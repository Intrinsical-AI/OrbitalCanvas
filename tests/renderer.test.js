import { describe, expect, it, vi } from 'vitest';
import { renderFrames } from '../src/capture/render-frames.js';
import { Scene } from '../src/core/scene.js';
import { Camera, orbitPatch } from '../src/view/camera.js';
import { defaultDocument, validateDocument } from '../src/model/document.js';
import { Artwork, PALETTES } from '../src/view/artwork.js';
import { createProjector } from '../src/view/projectors.js';
import { Renderer } from '../src/view/renderer.js';

const THEME = PALETTES.dark;

/**
 * Minimal recording stand-in for `CanvasRenderingContext2D`.
 *
 * Only the operations the renderer actually performs are implemented; anything else being
 * called would throw, which is itself a useful assertion.
 */
function fakeContext() {
  const calls = {
    moveTo: [],
    lineTo: [],
    arc: [],
    fill: 0,
    stroke: 0,
    fillRectAlpha: [],
    fillRectComposite: [],
    fillRectArgs: [],
    transforms: [],
    clearRect: 0,
    fillStyle: [],
    strokeStyle: [],
  };
  const state = { globalAlpha: 1, lineWidth: 1, composite: 'source-over' };
  return {
    calls,
    canvas: { width: 800, height: 600 },
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    setTransform(...args) {
      calls.transforms.push(args);
    },
    translate() {},
    scale() {},
    clearRect() {
      calls.clearRect += 1;
    },
    fillRect(...args) {
      calls.fillRectAlpha.push(state.globalAlpha);
      calls.fillRectComposite.push(state.composite);
      calls.fillRectArgs.push(args);
    },
    moveTo(x, y) {
      calls.moveTo.push([x, y]);
    },
    lineTo(x, y) {
      calls.lineTo.push([x, y]);
    },
    arc(x, y, r) {
      calls.arc.push([x, y, r]);
    },
    fill() {
      calls.fill += 1;
    },
    stroke() {
      calls.stroke += 1;
    },
    set globalAlpha(v) {
      state.globalAlpha = v;
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set fillStyle(v) {
      calls.fillStyle.push(v);
    },
    set strokeStyle(v) {
      calls.strokeStyle.push(v);
    },
    set shadowColor(_v) {},
    set shadowBlur(_v) {},
    set globalCompositeOperation(v) {
      state.composite = v;
    },
    set lineWidth(v) {
      state.lineWidth = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
  };
}

const viewport = { width: 960, height: 720, dpr: 1 };
function makeScene(parameters) {
  const doc = validateDocument({ ...defaultDocument(), rangeMode: 'experimental', parameters });
  return new Scene(doc.parameters, doc.rangeMode);
}
const cameraFor = () => new Camera(defaultDocument().camera);

/** Chord segments are the last `lineTo.length` moveTo calls; particle traces come first. */
const chordStarts = (ctx) => ctx.calls.moveTo.slice(-ctx.calls.lineTo.length || Infinity);

/**
 * @param {object} sceneOptions
 * @param {'2d'|'3d'} view
 */
function renderOnce(sceneOptions, view = '3d') {
  const scene = makeScene({ spawnMode: 'static', ...sceneOptions });
  const ctx = fakeContext();
  const renderer = new Renderer(ctx, viewport);
  renderer.render(scene, createProjector(view, cameraFor()), scene.parameters, THEME);
  return { ctx, renderer, scene };
}

describe('Renderer', () => {
  it('fades the entire backing store once at fractional DPR when time advances', () => {
    const ctx = fakeContext();
    const artwork = new Artwork(defaultDocument(), ctx, { width: 533, height: 400, dpr: 1.5 });

    artwork.paint(0);
    expect(ctx.calls.fillRectArgs).toEqual([]);

    artwork.paint(1 / 60);
    expect(ctx.calls.transforms).toEqual([[1, 0, 0, 1, 0, 0]]);
    expect(ctx.calls.fillRectArgs).toEqual([[0, 0, 800, 600]]);
  });

  it('emits finite coordinates for every particle and chord', () => {
    for (const view of ['2d', '3d']) {
      const { ctx } = renderOnce({ ringCount: 4, numPoints: 16, planeAngle: 0.4 }, view);
      for (const [x, y, r] of ctx.calls.arc) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        expect(Number.isFinite(r)).toBe(true);
        expect(r).toBeGreaterThan(0);
      }
      for (const [x, y] of [...ctx.calls.moveTo, ...ctx.calls.lineTo]) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
      }
    }
  });

  it('strokes all chords in a single path in 2D when no ring is fading', () => {
    const { ctx } = renderOnce({ ringCount: 3, numPoints: 24, shape: 'disc' }, '2d');
    expect(ctx.calls.stroke).toBe(1);
    expect(ctx.calls.lineTo.length).toBeGreaterThan(50);
  });

  it('bounds 3D chord strokes by the opacity levels', () => {
    const { ctx } = renderOnce({ ringCount: 3, numPoints: 24, shape: 'disc' });
    expect(ctx.calls.stroke).toBeGreaterThan(1);
    expect(ctx.calls.stroke).toBeLessThanOrEqual(8);
    expect(ctx.calls.lineTo.length).toBeGreaterThan(50);
  });

  it('dims 3D chords with depth, never below the particle depth floor', () => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 4, numPoints: 24, shape: 'disc' });
    const ctx = fakeContext();
    const alphas = [];
    ctx.stroke = () => alphas.push(ctx.globalAlpha);
    new Renderer(ctx, viewport).render(
      scene,
      createProjector('3d', cameraFor()),
      scene.parameters,
      THEME
    );
    const { chordAlpha } = scene.parameters;
    // Nothing is fading, so every level below full strength comes from the depth cue alone,
    // whose floor is 0.4: no chord may fall below the level containing 0.4.
    expect(Math.min(...alphas)).toBeLessThan(chordAlpha);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(chordAlpha);
    expect(Math.min(...alphas)).toBeGreaterThanOrEqual(
      (chordAlpha * Math.ceil(0.4 * 8)) / 8 - 1e-12
    );
  });

  it('scales glow with the artwork, display density and export size', () => {
    // `shadowBlur` ignores the canvas transform, so a fixed value would shrink relative to
    // the artwork on HiDPI screens and in larger exports.
    const blurFor = (frame, glow = true) => {
      const scene = makeScene({ spawnMode: 'static', ringCount: 1, numPoints: 4, glow });
      const ctx = fakeContext();
      const blurs = [];
      Object.defineProperty(ctx, 'shadowBlur', {
        set(value) {
          blurs.push(value);
        },
      });
      new Renderer(ctx, { dpr: 1, ...frame }).render(
        scene,
        createProjector('2d', cameraFor()),
        scene.parameters,
        THEME
      );
      return blurs;
    };
    expect(blurFor({ width: 960, height: 720 })).toEqual([16]);
    // Same CSS size on a 2x display: twice the device pixels, so twice the blur.
    expect(blurFor({ width: 960, height: 720, dpr: 2 })).toEqual([16 * 2]);
    // Half the CSS size at 2x is the same device frame, so the same blur.
    expect(blurFor({ width: 480, height: 360, dpr: 2 })).toEqual([16]);
    // Detached capture canvases have no DPR: a 1080-pixel short side is 1.5x the reference.
    expect(blurFor({ width: 1920, height: 1080 })).toEqual([16 * 1.5]);
    expect(blurFor({ width: 1080, height: 1920 })).toEqual([16 * 1.5]);
    expect(blurFor({ width: 960, height: 720 }, false)).toEqual([]);
  });

  it('draws one chord per particle', () => {
    const { ctx } = renderOnce({ ringCount: 2, numPoints: 10, shape: 'disc' });
    expect(ctx.calls.lineTo).toHaveLength(20);
  });

  it('draws only current particles and chords after a dense frame and a projection switch', () => {
    const ctx = fakeContext();
    const renderer = new Renderer(ctx, viewport);
    const dense = makeScene({ spawnMode: 'static', ringCount: 18, numPoints: 240, shape: 'disc' });
    const small = makeScene({ spawnMode: 'static', ringCount: 1, numPoints: 6, shape: 'disc' });
    const flat = createProjector('2d', cameraFor());
    const perspective = createProjector('3d', cameraFor());
    renderer.render(dense, flat, dense.parameters, THEME);
    renderer.render(dense, perspective, dense.parameters, THEME);

    for (const projector of [flat, perspective]) {
      Object.assign(ctx.calls, fakeContext().calls);
      renderer.render(small, projector, small.parameters, THEME);
      const fresh = fakeContext();
      new Renderer(fresh, viewport).render(small, projector, small.parameters, THEME);
      expect(ctx.calls).toEqual(fresh.calls);
    }
  });

  it('keeps chord endpoints in scene order across projections and camera movement', () => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 3, numPoints: 8, shape: 'disc' });
    const camera = cameraFor();
    const ctx = fakeContext();
    const renderer = new Renderer(ctx, viewport);
    for (const view of ['2d', '3d', '3d']) {
      if (view === '3d')
        Object.assign(
          camera.pose,
          validateDocument({
            ...defaultDocument(),
            camera: { ...camera.pose, ...orbitPatch(camera.pose, 100, 50) },
          }).camera
        );
      const projector = createProjector(view, camera);
      projector.configure(viewport);
      const expected = [];
      scene.forEachParticle((position) => {
        const { sx, sy } = projector.project(position, {});
        expected.push([sx, sy]);
      });
      ctx.calls.moveTo.length = 0;
      ctx.calls.lineTo.length = 0;
      renderer.render(scene, projector, scene.parameters, THEME);
      // At t=0 the chord pattern links each particle to its successor. Chords are grouped
      // by opacity level, so compare the set of segments rather than their draw order.
      const segments = (starts, ends) => starts.map((a, k) => `${a}>${ends[k]}`).sort();
      expect(segments(chordStarts(ctx), ctx.calls.lineTo)).toEqual(
        segments(expected, [...expected.slice(1), expected[0]])
      );
    }
  });

  it('indexes chords safely for degenerate particle counts', () => {
    for (const [ringCount, numPoints] of [
      [1, 3],
      [1, 4],
      [2, 3],
      [8, 200],
    ]) {
      expect(() => renderOnce({ ringCount, numPoints, shape: 'disc' })).not.toThrow();
    }
  });

  it('fills particles in at most one call per opacity level', () => {
    const { ctx } = renderOnce({ ringCount: 12, numPoints: 72, planeAngle: 0.4 }, '3d');
    expect(ctx.calls.fill).toBeGreaterThan(1);
    expect(ctx.calls.fill).toBeLessThanOrEqual(16);
  });

  it('uses the opaque theme background for a cleared frame', () => {
    // On an `alpha: false` canvas clearRect yields opaque black, wrong for the light theme.
    const ctx = fakeContext();
    new Artwork(defaultDocument('light'), ctx, viewport).paint(0, true);
    expect(ctx.calls.clearRect).toBe(0);
    expect(ctx.calls.fillStyle[0]).toBe('#ffffff');
    expect(ctx.calls.fillRectAlpha).toEqual([1]);
    expect(ctx.calls.fillRectArgs).toEqual([[0, 0, 800, 600]]);
  });

  it('fills a cleared artwork frame once and keeps the trail sweep on time', () => {
    const doc = defaultDocument('light');
    Object.assign(doc.parameters, { maxRings: 1, numPoints: 3, shape: 'disc' });
    const ctx = fakeContext();
    const artwork = new Artwork(doc, ctx, viewport);

    artwork.paint(0, true);
    artwork.paint(0.1, true);
    expect(ctx.calls.fillRectAlpha).toEqual([1, 1]);

    for (let frame = 0; frame < 3; frame++) artwork.paint(0.1);
    expect(ctx.calls.fillRectComposite).not.toContain('lighter');
    artwork.paint(0.1);
    expect(ctx.calls.fillRectComposite.slice(-2)).toEqual(['source-over', 'lighter']);
  });

  it.each([24, 30, 60, 120])('halves trail luminance after one half-life at %i FPS', (fps) => {
    const scene = makeScene({
      spawnMode: 'static',
      ringCount: 1,
      numPoints: 3,
      trailHalfLife: 0.5,
    });
    const ctx = fakeContext();
    const renderer = new Renderer(ctx, viewport);
    const projector = createProjector('2d', cameraFor());
    for (let frame = 0; frame < fps / 2; frame++)
      renderer.render(scene, projector, scene.parameters, THEME, 1 / fps);
    const alpha = ctx.calls.fillRectAlpha.filter(
      (_, index) => ctx.calls.fillRectComposite[index] === 'source-over'
    );
    expect(alpha.reduce((luminance, a) => luminance * (1 - a), 1)).toBeCloseTo(0.5, 10);
  });

  it('nudges stalled trail pixels with one additive background fill every half second', () => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 1, numPoints: 3 });
    const projector = createProjector('2d', cameraFor());
    const ctx = fakeContext();
    const renderer = new Renderer(ctx, viewport);
    for (let frame = 0; frame < 60; frame++) {
      renderer.render(scene, projector, scene.parameters, PALETTES.light, 1 / 60);
    }
    const additive = ctx.calls.fillRectComposite
      .map((mode, k) => [mode, ctx.calls.fillRectAlpha[k]])
      .filter(([mode]) => mode === 'lighter');
    expect(additive).toEqual([
      ['lighter', 10 / 255],
      ['lighter', 10 / 255],
    ]);
    expect(ctx.calls.fillRectAlpha.filter((a) => a > 0 && a < 1 && a !== 10 / 255)).toHaveLength(
      60
    );
  });

  it.each([
    ['dark', 0.12],
    ['light', 0],
  ])('skips the additive sweep for %s artwork with a half-life of %s', (appearance, halfLife) => {
    const doc = defaultDocument(appearance);
    Object.assign(doc.parameters, { maxRings: 1, numPoints: 3, trailHalfLife: halfLife });
    const ctx = fakeContext();
    const artwork = new Artwork(doc, ctx, viewport);

    artwork.paint(0, true);
    for (let frame = 0; frame < 60; frame++) artwork.paint(1 / 60);
    expect(ctx.calls.fillRectComposite).not.toContain('lighter');
  });

  it('keeps chord identities stable across a spawn within one chord period', () => {
    const scene = makeScene({
      circleInterval: 0.6,
      maxRings: 4,
      numPoints: 6,
      shape: 'disc',
      edgeFrequency: 1000,
      speed: 0,
    });
    const projector = createProjector('2d', cameraFor());
    const pairs = () => {
      const ctx = fakeContext();
      new Renderer(ctx, viewport).render(scene, projector, scene.parameters, THEME);
      const ids = new Map();
      let index = 0;
      scene.forEachParticle((position, ring) => {
        const { sx, sy } = projector.project(position, {});
        ids.set(`${sx},${sy}`, `${ring.seq}:${index++ % scene.parameters.numPoints}`);
      });
      return new Set(
        chordStarts(ctx).map(
          (a, k) => `${ids.get(String(a))}>${ids.get(String(ctx.calls.lineTo[k]))}`
        )
      );
    };
    for (let i = 0; i < 83; i++) scene.advance(0.05);
    const before = pairs();
    const seq = scene.seq;
    scene.advance(0.1);
    expect(scene.seq).toBe(seq + 1);
    expect(Math.floor(scene.time)).toBe(4);
    const after = pairs();
    expect([...before].filter((pair) => after.has(pair)).length).toBeGreaterThan(before.size / 2);
  });

  it('fades the chords of a fading ring in a separate, dimmer stroke', () => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 3, numPoints: 8, shape: 'disc' });
    scene.rings[0].opacity = 0.3;
    const ctx = fakeContext();
    new Renderer(ctx, viewport).render(
      scene,
      createProjector('2d', cameraFor()),
      scene.parameters,
      THEME
    );
    expect(ctx.calls.stroke).toBe(2);
  });

  it('skips the chord layer entirely at zero opacity', () => {
    const { ctx } = renderOnce({ ringCount: 3, numPoints: 20, chordAlpha: 0 });
    expect(ctx.calls.stroke).toBe(0);
    expect(ctx.calls.lineTo).toHaveLength(0);
  });

  it('draws chords in the theme foreground when chromatic mode is off', () => {
    // Monochrome by default: the shell introduces no hue, and neither does the artwork
    // until the user asks for it.
    const { ctx } = renderOnce({ ringCount: 2, numPoints: 12, chromaticChords: false });
    expect(ctx.calls.strokeStyle).toContain('#ffffff');
    for (const style of ctx.calls.strokeStyle) expect(style).not.toMatch(/^hsl/);
  });

  it('restores the hue cycle when chromatic mode is on', () => {
    const { ctx } = renderOnce({ ringCount: 2, numPoints: 12, chromaticChords: true });
    expect(ctx.calls.strokeStyle.some((s) => /^hsl\(/.test(s))).toBe(true);
  });

  it('follows the theme foreground rather than hardcoding white', () => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 2, numPoints: 12 });
    const ctx = fakeContext();
    new Renderer(ctx, viewport).render(
      scene,
      createProjector('2d', cameraFor()),
      scene.parameters,
      {
        background: '#ffffff',
        foreground: '#000000',
      }
    );
    expect(ctx.calls.strokeStyle).toContain('#000000');
  });

  it.each([
    ['auto', '#123456', '#123456'],
    ['#fedcba', '#123456', '#fedcba'],
  ])('resolves particle colour %s without changing the scene', (color, foreground, expected) => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 1, shape: 'disc', color });
    const ctx = fakeContext();
    new Renderer(ctx, viewport).render(
      scene,
      createProjector('2d', cameraFor()),
      scene.parameters,
      {
        ...THEME,
        foreground,
      }
    );
    expect(ctx.calls.fillStyle.at(-1)).toBe(expected);
    expect(scene.parameters.color).toBe(color);
  });

  it('keeps every particle the same size in the 2D view', () => {
    // Strictly flat: no perspective foreshortening, whatever the ring tilt.
    const { ctx } = renderOnce(
      { ringCount: 4, numPoints: 12, planeAngle: 0.5, shape: 'disc' },
      '2d'
    );
    const radii = new Set(ctx.calls.arc.map(([, , r]) => r.toFixed(9)));
    expect(radii.size).toBe(1);
  });

  it.each([
    [300, 3],
    [1080, 36],
  ])('chooses shape detail using the final radius on a %ipx surface', (side, arcs) => {
    const scene = makeScene({
      spawnMode: 'static',
      ringCount: 1,
      numPoints: 3,
      size: 1,
      shape: 'icosahedron',
      chordAlpha: 0,
    });
    const ctx = fakeContext();
    const renderer = new Renderer(ctx, { width: side, height: side, dpr: 1 });
    renderer.render(scene, createProjector('2d', cameraFor()), scene.parameters, THEME);
    expect(ctx.calls.arc).toHaveLength(arcs);
  });

  it('varies particle size with depth in the 3D view', () => {
    const { ctx } = renderOnce(
      { ringCount: 4, numPoints: 12, planeAngle: 0.5, shape: 'disc' },
      '3d'
    );
    const radii = ctx.calls.arc.map(([, , r]) => r);
    expect(Math.max(...radii)).toBeGreaterThan(Math.min(...radii));
  });

  it('scales the rotating sub-discs by vertex depth and the current particle radius', () => {
    const scene = makeScene({ spawnMode: 'static', ringCount: 1, numPoints: 3 });
    const ctx = fakeContext();
    const renderer = new Renderer(ctx, viewport);
    const projector = createProjector('2d', cameraFor());
    const phi = (1 + Math.sqrt(5)) / 2;
    for (const [time, size] of [
      [0, 3],
      [0.25, 3],
      [0.25, 5],
      [0, 5],
    ]) {
      scene.time = time;
      ctx.calls.arc.length = 0;
      renderer.render(scene, projector, { ...scene.parameters, size }, THEME);
      // The first vertex is the normalized vector (-1, phi, 0), rotated about Y then X.
      const z =
        (phi * Math.sin(time * 0.6) + Math.sin(time * 0.8) * Math.cos(time * 0.6)) /
        Math.hypot(1, phi);
      expect(ctx.calls.arc[0][2]).toBeCloseTo(size * (0.7 + 0.28 * z), 12);
    }
  });
});

describe('Directed rendering', () => {
  const make = () => {
    const document = validateDocument({
      ...defaultDocument(),
      view: '2d',
      rangeMode: 'experimental',
      parameters: { shape: 'disc', spawnMode: 'static', ringCount: 1, numPoints: 144 },
    });
    const ctx = fakeContext();
    return { artwork: new Artwork(document, ctx, viewport), document, ctx };
  };

  it('changes the automatic pattern exactly at a supplied period boundary', () => {
    const { artwork, document } = make();
    document.parameters.edgeFrequency = 200;
    for (let frame = 0; frame < 12; frame++) artwork.advance(1 / 60);
    const automatic = fakeContext();
    artwork.paint(0, true, { targets: { edges: automatic }, edgePeriod: 1 });
    const directed = fakeContext();
    artwork.paint(0, true, { targets: { edges: directed }, edgeStride: 6 });
    expect(automatic.calls.lineTo).toEqual(directed.calls.lineTo);
    expect(automatic.calls.lineTo).toHaveLength(144);
  });

  it('uses the supplied point order for chords without advancing time or changing particle color', () => {
    const { artwork } = make();
    const points = Array.from({ length: 144 }, (_, i) => ({
      id: String(1000 - i),
      x: i / 144,
      y: 0,
      z: 0,
      opacity: 1,
    }));
    const holes = [{ id: 'hidden', x: 0, y: 100, z: 0, opacity: 0 }];
    for (const stride of [1, 16, 8, 55]) {
      const particles = fakeContext();
      const edges = fakeContext();
      const background = fakeContext();
      artwork.paint(0, true, {
        edgeStride: stride,
        points: [...holes, ...points],
        targets: { particles, edges, background },
      });
      const centers = particles.calls.arc.map(([x, y]) => [x, y]);
      expect(edges.calls.moveTo).toEqual(centers);
      expect(edges.calls.lineTo).toEqual(centers.slice(stride).concat(centers.slice(0, stride)));
      expect(particles.calls.fillStyle.at(-1)).toBe('#ffffff');
      expect(particles.calls.stroke).toBe(0);
      expect(edges.calls.fill).toBe(0);
      expect(edges.calls.fillRectComposite).toEqual(['destination-out']);
      expect(background.calls.arc).toEqual([]);
      expect(background.calls.fillRectComposite).toEqual(['source-over']);
      expect(artwork.scene.time).toBe(0);
    }
  });

  it('projects once across the composite and both transparent geometry passes', () => {
    const { artwork } = make();
    const inputs = [];
    const project = artwork.projector.project;
    artwork.projector.project = (point, slot) => {
      inputs.push(point.x);
      return project(point, slot);
    };
    const composite = fakeContext();
    const particles = fakeContext();
    const edges = fakeContext();
    artwork.paint(1 / 60, false, {
      targets: { composite, particles, edges },
      edges: false,
    });
    expect(inputs).toHaveLength(144);
    expect(composite.calls.arc).toEqual(particles.calls.arc);
    expect(edges.calls.stroke).toBe(0);
    expect(edges.calls.fillRectComposite).toEqual([]);
    artwork.paint(1 / 60, false, {
      targets: { composite, particles, edges },
      edges: false,
    });
    expect(edges.calls.fillRectComposite).toEqual(['destination-out']);
  });

  it('accumulates sub-byte transparent fades separately on byte-backed targets', () => {
    const { artwork, document } = make();
    const particles = fakeContext();
    const edges = fakeContext();
    document.parameters.trailHalfLife = 3;
    for (let frame = 0; frame < 60; frame++) {
      artwork.paint(1 / 120, false, {
        targets: frame < 30 ? { particles } : { particles, edges },
        particles: false,
        edges: false,
      });
    }
    expect(particles.calls.fillRectAlpha).toEqual([]);
    expect(edges.calls.fillRectAlpha).toEqual([]);
    for (let frame = 60; frame < 360; frame++) {
      artwork.paint(1 / 120, false, {
        targets: { particles, edges },
        particles: false,
        edges: false,
      });
    }
    const remaining = ({ calls }) => calls.fillRectAlpha.reduce((a, erase) => a * (1 - erase), 1);
    expect(remaining(particles)).toBeCloseTo(0.5, 1);
    expect(remaining(edges)).toBeGreaterThan(remaining(particles));
    expect(edges.calls.fillRectComposite.every((blend) => blend === 'destination-out')).toBe(true);
  });

  it('validates external identity, opacity and explicit strides', () => {
    const { artwork } = make();
    const point = { id: 'sample', x: 0, y: 0, z: 0, opacity: 1 };
    expect(() => artwork.paint(0, true, { points: [point, point] })).toThrow(/unique/);
    expect(() => artwork.paint(0, true, { points: [{ ...point, opacity: 2 }] })).toThrow(/opacity/);
    expect(() => artwork.paint(0, true, { edgeStride: 144 })).toThrow(/edgeStride/);
  });

  it('fills only an empty automatic chord pass when continuity is enabled', () => {
    const { artwork, document } = make();
    const dark = fakeContext();
    artwork.paint(0, true, { targets: { edges: dark }, edgePeriod: 104 });
    expect(dark.calls.lineTo).toHaveLength(0);

    const connected = fakeContext();
    document.parameters.continuousChords = true;
    artwork.paint(0, true, { targets: { edges: connected }, edgePeriod: 104 });
    expect(connected.calls.lineTo).toHaveLength(143);
    const explicit = fakeContext();
    artwork.paint(0, true, { targets: { edges: explicit }, edgeStride: 3, edgePeriod: 104 });
    expect(explicit.calls.lineTo).toHaveLength(144);

    const hidden = fakeContext();
    document.parameters.chordAlpha = 0;
    artwork.paint(0, true, { targets: { edges: hidden }, edgePeriod: 104 });
    expect(hidden.calls.lineTo).toHaveLength(0);
  });

  it.each([
    ['triangle', 2, 1, 0],
    ['square', 3, 1, 0],
    ['diamond', 3, 1, 0],
    ['wireframe', 30, 0, 1],
  ])('draws the %s on a particles-only layer', (shape, lines, fills, strokes) => {
    const { artwork, document, ctx } = make();
    document.parameters.shape = shape;
    const points = [{ id: 'point', x: 0, y: 0, z: 0, opacity: 1 }];
    artwork.paint(0, true, { points, targets: { particles: ctx } });
    expect(ctx.calls.lineTo).toHaveLength(lines);
    expect(ctx.calls.fill).toBe(fills);
    expect(ctx.calls.stroke).toBe(strokes);
  });
});

describe('Exported chord periods', () => {
  it.each([
    [144, 200, 1829],
    [72, 200, 1829],
    [144, 500, 1829],
    [72, 3500, 1829],
    [144, 1900, 1939],
  ])(
    'draws the expected edges for %i points every %i ms',
    async (numPoints, edgeFrequency, frameCount) => {
      const fps = 60;
      const framesPerPeriod = (edgeFrequency / 1000) * fps;
      const ctx = fakeContext();
      const document = validateDocument({
        ...defaultDocument(),
        view: '2d',
        rangeMode: 'experimental',
        parameters: {
          shape: 'disc',
          spawnMode: 'static',
          ringCount: 1,
          numPoints,
          speed: 0,
          edgeFrequency,
        },
      });
      let vertices;
      // The positions are static. Only the integer frame at which the stride changes matters.
      const direct = (frame) => {
        if (frame.index === 0) {
          const scale = 720 / (2 * 1.12);
          vertices = frame.points.map(({ x, y }) => [360 + x * scale, 360 - y * scale]);
        }
      };
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          getContext() {
            return ctx;
          }
        }
      );
      try {
        let count = 0;
        for await (const frame of renderFrames(
          { document, width: 720, height: 720, fps, frameCount, layers: ['edges'] },
          direct
        )) {
          expect(frame.index).toBe(count++);
          const period = Math.floor(frame.index / framesPerPeriod);
          const stride =
            (Math.floor((Math.abs(Math.sin(period / 10)) * numPoints) / 3) + 1 + period) %
            numPoints;
          expect(ctx.calls.lineTo).toHaveLength(stride ? numPoints : 0);
          if (stride) {
            const mismatch = ctx.calls.lineTo.findIndex(([x, y], i) => {
              const [ax, ay] = ctx.calls.moveTo[i];
              const [fromX, fromY] = vertices[i];
              const [toX, toY] = vertices[(i + stride) % numPoints];
              return x !== toX || y !== toY || ax !== fromX || ay !== fromY;
            });
            expect(mismatch, `stride ${stride} on frame ${frame.index}`).toBe(-1);
          }
          Object.assign(ctx.calls, fakeContext().calls);
        }
        expect(count).toBe(frameCount);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );
});
