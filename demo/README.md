# Orbital Canvas · Una cabecera para un concierto

La demo presenta el editor de arte generativo, muestra cómo abrirlo o instalarlo y
parte de un perfil vacío para crear una portada PNG y una animación de seis segundos.
Se ve la diferencia entre conservar el instante actual y generar un vídeo desde el
primer fotograma. La demo reproduce los 180 fotogramas del MP4 que descargó el editor.

## Grabar

Desde la raíz del repo, con Node.js 24, npm, ffprobe y `DEMO_CHROMIUM` apuntando a
un ejecutable Chromium con codificación H.264. En el host de coding-art se necesita
autorización expresa para cada sesión de grabación. Graba una demo a la vez con
memoria limitada. Indica el actor que realiza la toma.

```bash
base=$(mktemp -d /tmp/orbital-demo-XXXXXXXX)
systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=0 \
  node demo/grabar.mjs --destino "$base/piezas" --actor agente:codex
```

El guion copia las fuentes a una carpeta temporal vacía, ejecuta `npm ci` y
`npm run dev` con `BROWSER=none` y comprueba la respuesta del servidor local.
`terminal.json` conserva las órdenes, sus salidas y la URL servida.
La interfaz se captura con CDP a 1920 × 1080 CSS y escala 2. El perfil temporal
abre `#v=2&appearance=dark&view=3d&orbit=1`. El montaje reconstruye cursor y clics.

- En la interfaz, **Save PNG** y **Export video** producen las dos descargas.
  Se comprueban los archivos con ffprobe. El vídeo se reproduce fuera del editor
  mediante FFmpeg, sin rótulos ni recortes durante los seis segundos.
- Los planos de apoyo de Weave, las estelas y la vista cenital se generan con el
  mismo motor de exportación, a partir de los documentos guardados en la toma.
  Sus parámetros y el prerrodaje quedan en `linea.json`.
- `actual.json` selecciona la última toma terminada. Los fallos registrados tienen
  su diagnóstico en `tomas/fallida-…`. Una interrupción externa puede dejar una
  carpeta `.pendiente-…` que el montaje no selecciona.

## Montar sin navegador

Requiere Python 3.11 o posterior con Pycairo, FFmpeg con libx264 y AAC, ffprobe,
Fontconfig y las familias Noto Sans y Noto Sans Mono.

```bash
python3 -B demo/montaje.py --captura "$base/piezas" --salida "$base/entregas" --actor agente:codex
```

La última línea indica la ruta de un MP4 nuevo a 1080p y 30 fps. Lo acompañan un
SRT y un manifiesto con los cinco bloques de `coding-art/VIDEO-DEMO-SPECS-V1.md`, sus
intervalos y las fuentes de las tarjetas. El audio predeterminado es silencio
estéreo. Para añadir música usa `--musica pista.wav --ficha pista.json` con
`fuente`, `licencia` y `atribucion`. Conserva la pista y su ficha con las piezas.

`guion.py` reúne la introducción, las capacidades, el arranque, el caso y el cierre.
Para cambiar el texto, la duración o el encuadre de una captura, crea en la toma
un `linea.edicion.json` por identificador de plano, por ejemplo
`{"turquesa":{"dur":6,"zoom":1.4}}`. También admite `centro` con `x` e `y` en
píxeles CSS y `rotulo`. Conserva `linea.json` intacto para verificar los originales.
El montaje se declara parcial si faltan el arranque en terminal, la imagen PNG
mostrada o la reproducción del vídeo descargado. El cierre solo anuncia lo visto.
Para remontarla conserva el archivo histórico y trabaja en una copia de sus piezas.

Desde la raíz de Orbital Canvas, archiva las entregas y piezas fuera del repo
en `../artefactos/demos/v1/orbital-canvas/<fecha>/`.
