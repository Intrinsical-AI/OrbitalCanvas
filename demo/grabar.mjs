import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { abrirChromium } from './cdp.mjs';
import { dirigir } from './director.mjs';
import { historia } from './historia.mjs';
import { arrancar } from './arranque.mjs';

const {
  values: { destino, actor },
} = parseArgs({ options: { destino: { type: 'string' }, actor: { type: 'string' } } });
if (!destino || !actor)
  throw new Error('Uso: node demo/grabar.mjs --destino DIR --actor agente:nombre');
const raiz = path.resolve(destino);
process.chdir(path.join(import.meta.dirname, '..'));
const git = (...args) =>
  execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8' }).trim();
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function identidad() {
  const archivos = git(
    'ls-files',
    '-co',
    '--exclude-standard',
    '-z',
    '--',
    'src',
    'public',
    'resources',
    'scripts',
    'demo',
    'README.md',
    'package.json',
    'package-lock.json',
    'patches',
    'index.html',
    'render.html',
    'vite.config.js'
  )
    .split('\0')
    .filter(Boolean)
    .sort();
  const entradas = archivos.map((f) => [f, fs.existsSync(f) ? sha(fs.readFileSync(f)) : null]);
  return {
    commit: git('rev-parse', 'HEAD'),
    cambios_sin_commit: !!git('status', '--porcelain'),
    codigo_sha256: sha(JSON.stringify(entradas)),
    archivos: entradas,
  };
}
const escribir = (nombre, datos) =>
  fs.writeFileSync(path.join(dir, nombre), JSON.stringify(datos, null, 2) + '\n', { flag: 'wx' });
const id = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8);
const dir = path.join(raiz, 'tomas', '.pendiente-' + id);
fs.mkdirSync(dir, { recursive: true });
const planos = [];
const terminal = [];
const contexto = {
  id,
  fecha: new Date().toISOString(),
  actor,
  repo: identidad(),
  node: process.version,
  modo: 'sin_modelos',
  datos: 'Perfil temporal vacío. Enlace inicial en 3D con fondo oscuro y giro automático.',
  interacciones: 'CDP. El montaje reconstruye cursor y clics, y abre los archivos descargados.',
  alterados: [],
  intentos_modelos: [],
  llamadas_reales: 0,
};
let chromium, servidor, d;
try {
  servidor = await arrancar(contexto.repo.archivos, terminal);
  contexto.base_sha256 = contexto.repo.codigo_sha256;
  contexto.base = servidor.url;
  chromium = await abrirChromium();
  contexto.navegador = chromium.version;
  await chromium.enviar('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  d = await dirigir(chromium, dir, planos);
  contexto.descargas = await historia(d, servidor.url);
  if (!planos.length) throw new Error('Guion vacío.');
  escribir('terminal.json', terminal);
  escribir('linea.json', planos);
  // Conservar la captura, los trabajos y las descargas aunque se interrumpan los insertos.
  escribir('sesion.json', contexto);
  for (const plano of planos) if (plano.trabajo) await renderizar(d, plano);
  contexto.entradas = Object.fromEntries(
    fs
      .readdirSync(dir)
      .sort()
      .map((f) => [f, sha(fs.readFileSync(path.join(dir, f)))])
  );
  escribir('contexto.json', contexto);
  fs.renameSync(dir, path.join(raiz, 'tomas', id));
  const pendiente = path.join(raiz, id + '.json');
  fs.writeFileSync(pendiente, JSON.stringify({ id }) + '\n');
  fs.renameSync(pendiente, path.join(raiz, 'actual.json'));
  console.log(path.join(raiz, 'tomas', id));
} catch (e) {
  if (fs.existsSync(dir)) {
    if (d)
      await d.cdp('Page.captureScreenshot', { format: 'png' }).then(
        ({ data }) =>
          fs.writeFileSync(path.join(dir, 'diagnostico.png'), Buffer.from(data, 'base64')),
        () => {}
      );
    escribir('fallo.json', { ...contexto, terminal, planos, error: e.message });
    fs.renameSync(dir, path.join(raiz, 'tomas', 'fallida-' + id));
  }
  throw e;
} finally {
  await chromium?.cerrar();
  servidor?.cerrar();
}

// Los insertos usan el mismo worker que Capture. La descarga final procede del botón real.
async function renderizar(d, { id, archivo, trabajo }) {
  console.error('Render', id, trabajo.frameCount);
  const base64 = await d.evaluar(`(async()=>{
    const {runVideoExport}=await import('/src/capture/run.js');
    const {buffer, extension}=await runVideoExport(
      {job:${JSON.stringify(trabajo)},format:'share'}, new AbortController().signal, ()=>{}
    );
    if(extension!=='mp4') throw new Error('El inserto no es MP4');
    const lector=new FileReader();
    return new Promise((resolve,reject)=>{
      lector.onload=()=>resolve(lector.result.split(',')[1]);
      lector.onerror=()=>reject(lector.error);
      lector.readAsDataURL(new Blob([buffer]));
    });
  })()`);
  fs.writeFileSync(path.join(dir, archivo), Buffer.from(base64, 'base64'), { flag: 'wx' });
}
