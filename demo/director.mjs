import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as pausa } from 'node:timers/promises';
import { evaluar } from './cdp.mjs';

const buscar = `window.__demo = {
  buscar(sel, texto) {
    const visibles = [...document.querySelectorAll(sel)].filter(e =>
      e.getClientRects().length && e.checkVisibility({visibilityProperty:true}));
    if (texto == null) return visibles[0];
    const label = e => (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g,' ');
    return visibles.find(e=>label(e)===texto) ?? visibles.find(e=>label(e).includes(texto));
  }
}`;

export async function dirigir(chromium, carpeta, planos) {
  const { cdp } = await chromium.pestana({ ancho: 1920, alto: 1080, escala: 2 });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: buscar });
  let accion;
  const captura = async () => {
    const { data } = await cdp('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
    return Buffer.from(data, 'base64');
  };
  const d = {
    cdp,
    evaluar: (expr) => evaluar(cdp, expr),
    async asentar(ms = 120) {
      await evaluar(
        cdp,
        'document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))'
      );
      await pausa(ms);
    },
    async esperar(expr, { plazo = 20000 } = {}) {
      const fin = Date.now() + plazo;
      while (true) {
        try {
          if (await d.evaluar('Boolean(' + expr + ')')) break;
        } catch (e) {
          if (!/context.*(destroyed|not found)|Cannot find context/i.test(e.message)) throw e;
        }
        if (Date.now() >= fin) throw new Error('Plazo agotado esperando ' + expr);
        await pausa(100);
      }
      await d.asentar();
    },
    async ir(url, { esperar = 'true' } = {}) {
      const nav = await cdp('Page.navigate', { url });
      if (nav.errorText) throw new Error(nav.errorText);
      await d.esperar(
        'document.readyState==="complete" && location.href!=="about:blank" && (' + esperar + ')'
      );
    },
    async punto(obj) {
      if (typeof obj === 'object' && 'x' in obj) return obj;
      const { sel, texto, ajuste = [0.5, 0.5] } = typeof obj === 'string' ? { sel: obj } : obj;
      const p = await d.evaluar(`(()=>{
        const el=window.__demo.buscar(${JSON.stringify(sel)},${JSON.stringify(texto)});
        if (!el) return null;
        const b=el.getBoundingClientRect();
        if (b.top<0 || b.bottom>innerHeight || b.left<0 || b.right>innerWidth)
          el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        const r=el.getBoundingClientRect();
        return {x:r.x+r.width*${ajuste[0]},y:r.y+r.height*${ajuste[1]}};
      })()`);
      if (!p) throw new Error('Control no visible: ' + JSON.stringify(obj));
      return p;
    },
    async clic(obj, { esperar } = {}) {
      const p = await d.punto(obj);
      const enviar = (type, buttons) =>
        cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons, clickCount: 1 });
      await enviar('mouseMoved', 0);
      await d.asentar(35);
      accion = { p, antes: await captura() };
      await enviar('mousePressed', 1);
      await enviar('mouseReleased', 0);
      if (esperar) await d.esperar(esperar);
      else await d.asentar();
      return p;
    },
    async teclas(combinacion) {
      const partes = combinacion.split('+');
      const key = partes.pop();
      const modifiers = partes.reduce(
        (m, p) => m | { Alt: 1, Control: 2, Meta: 4, Shift: 8 }[p],
        0
      );
      const windowsVirtualKeyCode =
        { Escape: 27, Enter: 13, Tab: 9, Backspace: 8, ArrowDown: 40, ArrowUp: 38 }[key] ??
        key.toUpperCase().charCodeAt(0);
      const datos = {
        key,
        code: key.length === 1 ? 'Key' + key.toUpperCase() : key,
        modifiers,
        windowsVirtualKeyCode,
      };
      await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...datos });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...datos });
      await d.asentar();
    },
    async escribir(text) {
      await cdp('Input.insertText', { text });
      await d.asentar();
    },
    async seleccionar(selector, valor) {
      await d.evaluar(`(()=>{
        const el=document.querySelector(${JSON.stringify(selector)});
        el.value=${JSON.stringify(String(valor))};
        if(el.selectedIndex<0) throw new Error('Opción inexistente');
        for(const t of ['input','change']) el.dispatchEvent(new Event(t,{bubbles:true}));
      })()`);
      await d.asentar();
    },
    async descarga(extension) {
      await d.esperar(
        "document.querySelector('#exportStatus').textContent.startsWith('Download started: ') || " +
          "document.querySelector('#captureError').textContent",
        { plazo: 180000 }
      );
      const error = await d.evaluar("document.querySelector('#captureError').textContent");
      if (error) throw new Error(error);
      const nombre = await d.evaluar(
        "document.querySelector('#exportStatus').textContent.slice('Download started: '.length)"
      );
      if (path.basename(nombre) !== nombre || !nombre.endsWith('.' + extension)) {
        throw new Error('Descarga inesperada: ' + nombre);
      }
      const archivo = path.join(carpeta, nombre);
      const fin = Date.now() + 30000;
      while (!fs.existsSync(archivo)) {
        if (Date.now() >= fin) throw new Error('Descarga sin terminar: ' + nombre);
        await pausa(100);
      }
      const informe = JSON.parse(
        execFileSync('ffprobe', [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=codec_name,width,height,nb_frames,r_frame_rate,duration',
          '-of',
          'json',
          archivo,
        ])
      ).streams[0];
      console.error(nombre, informe);
      return { archivo: nombre, informe };
    },
    async clip(id, rotulo, { dur = 5, documento, opciones = {} }) {
      const trabajo = {
        ...opciones,
        document: documento,
        width: 1920,
        height: 1080,
        fps: 30,
        frameCount: Math.round(dur * 30),
      };
      planos.push({ id, rotulo, dur, archivo: id + '.mp4', trabajo, origen: 'captura' });
      accion = null;
    },
    async plano(id, rotulo, { dur = 4.5, foco = { x: 960, y: 540 }, zoom = 1 } = {}) {
      const centro = await d.punto(foco);
      await d.asentar();
      const archivo = id + '.png';
      fs.writeFileSync(path.join(carpeta, archivo), await captura(), { flag: 'wx' });
      const plano = { id, rotulo, dur, centro, zoom, archivo, origen: 'captura' };
      if (accion) {
        plano.antes = id + '-antes.png';
        plano.clic = accion.p;
        fs.writeFileSync(path.join(carpeta, plano.antes), accion.antes, { flag: 'wx' });
      }
      accion = null;
      planos.push(plano);
      console.error(id, rotulo);
    },
  };
  return d;
}
