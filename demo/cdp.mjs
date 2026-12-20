/* Chromium sin ventana manejado por el protocolo DevTools sobre una tubería, sin dependencias. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function abrirChromium() {
  const binario = process.env.DEMO_CHROMIUM;
  if (!binario) throw new Error('Indica el ejecutable en DEMO_CHROMIUM.');
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-perfil-'));
  let child,
    fin,
    fallo = null,
    cierre;
  const pendientes = new Map();

  let errores = '',
    resto = '',
    siguiente = 0;
  const fallar = (error) => {
    fallo ??= error;
    for (const p of pendientes.values()) {
      clearTimeout(p.timer);
      p.reject(fallo);
    }
    pendientes.clear();
  };
  const cerrar = () =>
    (cierre ??= (async () => {
      fallar(new Error('Chromium cerrado.'));
      try {
        if (child?.pid && child.exitCode === null) child.kill();
        await fin;
      } finally {
        fs.rmSync(perfil, { recursive: true, force: true });
      }
    })());
  try {
    child = spawn(
      binario,
      [
        '--headless',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--hide-scrollbars',
        '--disable-background-networking',
        '--no-first-run',
        '--force-color-profile=srgb',
        '--renderer-process-limit=1',
        '--disable-lcd-text',
        '--lang=es-ES',
        '--accept-lang=es-ES,es',
        '--remote-debugging-pipe',
        `--user-data-dir=${perfil}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] }
    );
    fin = new Promise((resolve) => {
      child.once('error', fallar);
      child.once('close', (codigo, senal) => resolve({ codigo, senal }));
    });
    child.stderr.on('data', (trozo) => {
      errores = (errores + trozo).slice(-4000);
    });
    fin.then(
      ({ codigo, senal }) => fallar(new Error(`Chromium terminó (${codigo ?? senal}): ${errores}`)),
      fallar
    );
    for (const stream of [child.stdio[3], child.stdio[4]]) stream.on('error', fallar);
    child.stdio[4].setEncoding('utf8');
    child.stdio[4].on('data', (trozo) => {
      if (fallo) return;
      resto += trozo;
      try {
        for (let n = resto.indexOf('\0'); n >= 0; n = resto.indexOf('\0')) {
          const mensaje = JSON.parse(resto.slice(0, n));
          resto = resto.slice(n + 1);
          const p = pendientes.get(mensaje.id);
          if (p) {
            pendientes.delete(mensaje.id);
            clearTimeout(p.timer);
            if (mensaje.error) p.reject(new Error(`${p.metodo}: ${mensaje.error.message}`));
            else p.resolve(mensaje.result);
          }
        }
      } catch (error) {
        fallar(error);
      }
    });
    child.stdio[4].on('end', () => fallar(new Error('Tubería CDP cerrada.')));
    const enviar = (metodo, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        if (fallo) return reject(fallo);
        const id = ++siguiente;
        const timer = setTimeout(() => {
          pendientes.delete(id);
          reject(new Error(`CDP sin respuesta: ${metodo}`));
        }, 120000);
        pendientes.set(id, { resolve, reject, metodo, timer });
        child.stdio[3].write(
          JSON.stringify({ id, method: metodo, params, ...(sessionId && { sessionId }) }) + '\0',
          (error) => {
            if (error) fallar(error);
          }
        );
      });
    const { product: version } = await enviar('Browser.getVersion');
    return {
      enviar,
      version,
      async pestana({ ancho, alto, escala }) {
        const { targetId } = await enviar('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await enviar('Target.attachToTarget', { targetId, flatten: true });
        const cdp = (metodo, params) => enviar(metodo, params, sessionId);
        try {
          await cdp('Page.enable');
          await cdp('Runtime.enable');
          await cdp('Emulation.setDeviceMetricsOverride', {
            width: ancho,
            height: alto,
            deviceScaleFactor: escala,
            mobile: false,
          });
          await cdp('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
          });
          await cdp('Emulation.setLocaleOverride', { locale: 'es-ES' }).catch(() => {});
          await cdp('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Madrid' }).catch(
            () => {}
          );
          return { cdp, sessionId, cerrar: () => enviar('Target.closeTarget', { targetId }) };
        } catch (e) {
          await enviar('Target.closeTarget', { targetId }).catch(() => {});
          throw e;
        }
      },
      cerrar,
    };
  } catch (error) {
    await cerrar().catch(() => {});
    throw error;
  }
}

/* Evalúa una expresión en la página y devuelve su valor; las promesas se esperan. */
export async function evaluar(cdp, expresion) {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', {
    expression: expresion,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
}
