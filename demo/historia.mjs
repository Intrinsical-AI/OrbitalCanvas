// Cada plano de interfaz sigue a la comprobación de lo que acaba de cambiar.
const guardado = "JSON.parse(localStorage.getItem('orbital-canvas:document:v2'))";
const elemento = (selector) => `document.querySelector(${JSON.stringify(selector)})`;

export async function historia(d, base) {
  const url = new URL(base);
  url.hash = 'v=2&appearance=dark&view=3d&orbit=1';
  await d.ir(url.href, {
    esperar: `${elemento('#canvas')}?.dataset.view === '3d' &&
      document.documentElement.dataset.theme === 'dark' &&
      document.querySelectorAll('#presetCards button').length === 4 &&
      ${elemento('#playButton')}.textContent === 'Play'`,
  });

  async function clip(id, rotulo, dur, preRollFrames = 0) {
    const { version, ...documento } = await d.evaluar(guardado);
    if (version !== 2 || !documento.camera.autoOrbit) {
      throw new Error(`Documento o cámara inesperados para ${id}`);
    }
    await d.clip(id, rotulo, { dur, documento, opciones: { preRollFrames } });
  }

  async function centrar(selector) {
    await d.evaluar(`${elemento(selector)}.scrollIntoView({block:'center', behavior:'instant'})`);
    await d.asentar();
  }

  await d.plano('inicio', 'Empezamos con un perfil vacío, fondo oscuro y giro automático en 3D.', {
    dur: 5.6,
  });
  await d.clic('#presetsButton', {
    esperar: `document.body.dataset.panel === 'explore' &&
      [...document.querySelectorAll('#presetCards img')].every(i => i.complete && i.naturalWidth)`,
  });
  const trama = '#presetCards [data-preset="weave"]';
  await d.clic(trama, {
    esperar: `${elemento(trama)}.getAttribute('aria-current') === 'true' &&
      ${guardado}?.parameters.maxRings === 18 && ${guardado}?.parameters.numPoints === 118`,
  });
  await d.plano('weave', 'Presets ofrece cuatro puntos de partida. Weave entrelaza 18 anillos.', {
    dur: 5.5,
    foco: trama,
    zoom: 1.17,
  });
  await clip('orbita', 'La cámara gira alrededor de la trama.', 8, 18);

  const estelas = '#presetCards [data-preset="exposure"]';
  await d.clic(estelas, {
    esperar: `${elemento(estelas)}.getAttribute('aria-current') === 'true' &&
      ${guardado}.parameters.chordAlpha === 0 && ${guardado}.parameters.speed === 1.7`,
  });
  await d.plano(
    'exposure',
    'Para una cabecera de concierto de seis segundos, elegimos Exposure por sus largas estelas.',
    {
      dur: 6.4,
      foco: estelas,
      zoom: 1.17,
    }
  );
  await d.clic('#panelToggle', { esperar: "document.body.dataset.panel === 'edit'" });
  const angulo = 'input[aria-label="Plane tilt per ring value"]';
  await centrar(angulo);
  await d.plano(
    'edit',
    'En Edit ajustas la densidad, la inclinación y la velocidad de los anillos.',
    {
      dur: 5.7,
      foco: angulo,
      zoom: 1.2,
    }
  );
  await d.clic(angulo);
  await d.evaluar(`${elemento(angulo)}.select()`);
  await d.escribir('12');
  await d.teclas('Enter');
  await d.esperar(`${elemento('#planeAngleControl')}.value === '12' &&
    Math.abs(${guardado}.parameters.planeAngle - Math.PI / 15) < 1e-8`);
  await d.plano(
    'inclinacion',
    'Bajamos Plane tilt per ring de 30° a 12° para acercar los planos de giro.',
    {
      dur: 6,
      foco: angulo,
      zoom: 1.36,
    }
  );
  const estilo = '#controlsPanel details:has(#colorControl)';
  await centrar(estilo + ' > summary');
  await d.clic(estilo + ' > summary', { esperar: `${elemento(estilo)}.open` });
  const rombo = '#shapeControl [data-value="diamond"]';
  await centrar(rombo);
  await d.seleccionar('#colorControl', '#54e3dc');
  await d.clic(rombo, {
    esperar: `${elemento(rombo)}.getAttribute('aria-pressed') === 'true' &&
      ${guardado}.parameters.shape === 'diamond' && ${guardado}.parameters.color === '#54e3dc'`,
  });
  await d.plano(
    'turquesa',
    'En Style elegimos el color turquesa #54E3DC y la forma de rombo, Diamond.',
    {
      dur: 6,
      foco: rombo,
      zoom: 1.32,
    }
  );
  await clip(
    'estelas',
    'Al moverse, cada rombo deja un rastro de luz. Así se dibujan las órbitas.',
    6,
    24
  );

  const opacidad = 'input[aria-label="Chord opacity value"]';
  await centrar(opacidad);
  await d.clic(opacidad);
  await d.seleccionar(opacidad, '0.12');
  const color = '#chromaticChordsControl';
  await d.esperar(`!${elemento(color)}.disabled && ${guardado}.parameters.chordAlpha === 0.12`);
  await d.plano(
    'opacidad',
    'Subimos Chord opacity de 0 a 0,12. Aparecen líneas tenues entre los puntos.',
    {
      dur: 5.9,
      foco: opacidad,
      zoom: 1.35,
    }
  );
  await centrar(color);
  await d.clic(color, {
    esperar: `${elemento(color)}.checked && ${guardado}.parameters.chromaticChords`,
  });
  await d.plano('lineas', 'Ahora podemos activar Chromatic chords para dar color a esas líneas.', {
    dur: 5,
    foco: color,
    zoom: 1.32,
  });
  await d.clic('#panelClose', { esperar: "document.body.dataset.panel === 'closed'" });
  const proyectar = (vista) =>
    d.clic(`#viewToggle [data-value="${vista}"]`, {
      esperar: `${elemento('#canvas')}.dataset.view === '${vista}' && ${guardado}.view === '${vista}'`,
    });
  await proyectar('2d');
  await clip(
    'cenital',
    'En 2D vemos todos los cruces de frente. Para la cabecera queremos más profundidad.',
    6,
    30
  );
  await proyectar('3d');
  const { x, y } = await d.punto('#canvas');
  const inicial = await d.evaluar(`${guardado}.camera`);
  const raton = (type, x, y, buttons) =>
    d.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
  await raton('mousePressed', x, y, 1);
  await raton('mouseMoved', x + 172, y + 74, 1);
  await raton('mouseReleased', x + 172, y + 74, 0);
  await d.esperar(`${guardado}.camera.yaw !== ${inicial.yaw} &&
    ${guardado}.camera.pitch !== ${inicial.pitch}`);
  await d.plano('encuadre', 'Volvemos a 3D y arrastramos el lienzo para ver el giro de lado.', {
    dur: 5.6,
    foco: '#canvas',
    zoom: 1.08,
  });

  await d.clic('#captureButton', {
    esperar: `${elemento('#captureDialog')}.open && ${elemento('#captureType')}.value === 'png' &&
      ${elemento('#capturePreview')}.width > 0 && !${elemento('#exportButton')}.disabled`,
  });
  await d.plano(
    'captura',
    'Capture permite guardar el fotograma actual o generar un vídeo desde el inicio.',
    {
      dur: 5.7,
      foco: '#captureDialog',
      zoom: 1.45,
    }
  );
  await d.clic('#exportButton');
  const png = await d.descarga('png');
  if (png.informe.codec_name !== 'png') throw new Error('El archivo no es PNG.');
  await d.plano(
    'fotograma',
    'Con Save PNG guardamos una imagen fija para la portada del concierto.',
    {
      dur: 5.5,
      foco: '#captureDialog',
      zoom: 1.55,
    }
  );
  await d.seleccionar('#captureType', 'video');
  await d.seleccionar('#videoFormatInput', 'share');
  await d.seleccionar('#resolutionInput', 'landscape');
  await d.clic('#durationInput', {
    esperar: `${elemento('#captureSummary')}.textContent.startsWith('1920 × 1080 · 180 frames · 6 s\\n30 FPS') &&
      !${elemento('#exportButton')}.disabled && !${elemento('#copyRenderJob')}.disabled &&
      !${elemento('#captureError')}.textContent`,
  });
  await d.plano(
    'video',
    'En Output elegimos Video y en Format, MP4. A 30 fps, seis segundos son 180 fotogramas.',
    {
      dur: 6.7,
      foco: '#captureDialog',
      zoom: 1.46,
    }
  );
  await d.clic('#exportButton');
  const salida = await d.descarga('mp4');
  const v = salida.informe;
  if (
    v.codec_name !== 'h264' ||
    v.width !== 1920 ||
    v.height !== 1080 ||
    v.r_frame_rate !== '30/1' ||
    Number(v.nb_frames) !== 180 ||
    Number(v.duration) !== 6
  ) {
    throw new Error('La descarga no coincide con los ajustes de Capture.');
  }
  await d.plano(
    'exportacion',
    'Export video genera el MP4 a 1920 × 1080. Abrimos la descarga fuera del editor.',
    {
      dur: 6.1,
      foco: '#captureDialog',
      zoom: 1.46,
    }
  );
  return { png, video: salida };
}
