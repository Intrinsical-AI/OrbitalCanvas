// Instalación y servidor locales. Se conserva la salida de las órdenes, no la instalación.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export async function arrancar(archivos, terminal) {
  const copia = fs.mkdtempSync(path.join(os.tmpdir(), 'orbital-demo-editor-'));
  const env = { ...process.env, BROWSER: 'none', NO_COLOR: '1' };
  const orden = (bin, ...args) => {
    const salida = execFileSync(bin, args, { cwd: copia, env, encoding: 'utf8' });
    terminal.push({ orden: [bin, ...args].join(' '), salida, codigo: 0 });
  };
  let servidor;
  const cerrar = () => {
    if (servidor?.pid && servidor.exitCode === null && !servidor.signalCode) {
      process.kill(-servidor.pid, 'SIGTERM');
    }
    fs.rmSync(copia, { recursive: true, force: true });
  };
  try {
    for (const [nombre, huella] of archivos) {
      if (!huella) continue;
      const destino = path.join(copia, nombre);
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.copyFileSync(nombre, destino);
    }
    orden('node', '--version');
    orden('npm', '--version');
    console.error('Instalación limpia · npm ci');
    // Reunir stdout y stderr, incluidos los avisos de npm.
    const salida = execFileSync('sh', ['-c', 'exec npm ci 2>&1'], {
      cwd: copia,
      env,
      encoding: 'utf8',
    });
    terminal.push({ orden: 'npm ci', salida, codigo: 0 });
    const dev = { orden: 'npm run dev', salida: '', codigo: null };
    terminal.push(dev);
    servidor = spawn('npm', ['run', 'dev'], { cwd: copia, env, detached: true });
    const url = await new Promise((resolve, reject) => {
      const registrar = (trozo) => {
        dev.salida += trozo;
        const local = stripVTControlCharacters(dev.salida).match(
          /Local:\s+(http:\/\/(?:localhost|127\.0\.0\.1):\d+\/)/
        );
        if (local) resolve(local[1]);
      };
      for (const s of [servidor.stdout, servidor.stderr]) {
        s.setEncoding('utf8');
        s.on('data', registrar);
      }
      servidor.on('error', reject);
      servidor.on('exit', () => reject(new Error(dev.salida)));
    });
    const respuesta = await fetch(url);
    dev.http = respuesta.status;
    if (!respuesta.ok || !(await respuesta.text()).includes('id="captureButton"')) {
      throw new Error('El servidor no ha devuelto el editor de Orbital Canvas.');
    }
    dev.url = url;
    console.error(url, dev.http);
    return { url, cerrar };
  } catch (error) {
    cerrar();
    throw error;
  }
}
