"""Compositor de la demo. Solo lee las piezas seleccionadas y no abre el navegador."""

import argparse
import hashlib
import json
import math
import subprocess as sp
import tempfile
from datetime import UTC, datetime
from pathlib import Path

import cairo

from guion import BLOQUES, capitulos, secuencia

FPS, W, H = 30, 1920, 1080
RAIZ = Path(__file__).resolve().parents[1]
FUENTE, MONO = "Noto Sans", "Noto Sans Mono"


def leer(p):
    return json.loads(p.read_text(encoding="utf-8"))


def escribir(p, datos):
    p.write_text(
        json.dumps(datos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def sha(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def ejecutar(*args):
    return sp.check_output(args, text=True, cwd=RAIZ).strip()


def suave(t):
    x = max(0, min(1, t))
    return x * x * (3 - 2 * x)


def color(c, hex, alfa=1):
    c.set_source_rgba(*(i / 255 for i in bytes.fromhex(hex)), alfa)


def caja(c, x, y, w, h, r=0):
    c.new_path()
    if not r:
        c.rectangle(x, y, w, h)
        return
    for i, (a, b) in enumerate(
        ((x + w - r, y + r), (x + w - r, y + h - r), (x + r, y + h - r), (x + r, y + r))
    ):
        c.arc(a, b, r, (i - 1) * math.pi / 2, i * math.pi / 2)
    c.close_path()


def texto(c, s, x, y, tam, tinta, *, ancho=W, negrita=False, familia=FUENTE, alfa=1):
    c.select_font_face(
        familia,
        cairo.FONT_SLANT_NORMAL,
        cairo.FONT_WEIGHT_BOLD if negrita else cairo.FONT_WEIGHT_NORMAL,
    )
    c.set_font_size(tam)
    ancho_real = c.text_extents(s).x_advance
    if ancho_real > ancho:
        c.set_font_size(tam * ancho / ancho_real)
    color(c, tinta, alfa)
    c.move_to(x, y)
    c.show_text(s)


def imagen(c, fondo, punto, zoom, alto, alpha=1):
    # La cámara sigue el centro del control sin pasarse de los bordes de la interfaz.
    x = max(W - W * zoom, min(0, W / 2 - punto["x"] * zoom))
    y = max(alto - H * zoom, min(0, alto / 2 - punto["y"] * zoom))
    c.save()
    c.rectangle(0, 0, W, alto)
    c.clip()
    c.translate(x, y)
    c.scale(zoom / 2, zoom / 2)
    c.set_source_surface(fondo)
    c.get_source().set_extend(cairo.EXTEND_PAD)
    c.get_source().set_filter(cairo.FILTER_BILINEAR)
    c.paint_with_alpha(alpha)
    c.restore()
    return x, y


def inspector(c, foto, plano, alfa):
    # Dos encuadres de la misma captura. Ampliar el campo sin recortar la obra.
    z = plano["zoom"] * 1.41
    y = max(72, min(990 - ALTO_GUI / z, plano["centro"]["y"] - ALTO_GUI / (2 * z)))
    ancho = 340 * z
    for x, izq, sup, ancho_plano, escala in (
        (0, 16, y, ancho, z),
        (ancho, 1138 - (W - ancho) / 2, 531 - ALTO_GUI / 2, W - ancho, 1),
    ):
        c.save()
        c.rectangle(x, 0, ancho_plano, ALTO_GUI)
        if x:
            # La notificación de la esquina pertenece a la interfaz, no a la obra.
            c.rectangle(x, ALTO_GUI - 55, 190, 55)
            c.set_fill_rule(cairo.FILL_RULE_EVEN_ODD)
        c.clip()
        c.translate(x - izq * escala, -sup * escala)
        c.scale(escala / 2, escala / 2)
        c.set_source_surface(foto)
        c.get_source().set_filter(cairo.FILTER_BILINEAR)
        c.paint_with_alpha(alfa)
        c.restore()


def interfaz(c, plano, foto, antes, t):
    alto = ALTO_GUI
    segundo = t
    if antes:
        clic = plano["clic"]
        if t < 1.04:
            z = 1.14 + 0.07 * suave(t / 0.8)
            x, y = imagen(c, antes, clic, z, alto)
            x += clic["x"] * z
            y += clic["y"] * z
            c.save()
            c.translate(x, y)
            a = suave((t - 0.57) / 0.38)
            if a > 0:
                color(c, ACENTO, 1 - a)
                c.arc(0, 0, 9 + a * 37, 0, math.tau)
                c.set_line_width(5)
                c.stroke()
            u = 1 - suave(t / 0.58)
            c.translate((105 if x < 960 else -105) * u, (57 if y < 530 else -57) * u)
            c.move_to(0, 0)
            for dx, dy in [(3, 34), (11, 27), (18, 40), (25, 36), (18, 24), (30, 24)]:
                c.line_to(dx, dy)
            c.close_path()
            c.set_line_width(3)
            c.set_line_join(cairo.LINE_JOIN_ROUND)
            color(c, "082026")
            c.stroke_preserve()
            color(c, "ffffff")
            c.fill()
            c.restore()
        segundo = t - 0.80
    if segundo >= 0:
        zoom = plano["zoom"]
        z = zoom - (zoom - 1) * 0.50 * (1 - suave(segundo / 1.35))
        alfa = suave(segundo / 0.21) if antes else 1
        if plano["centro"]["x"] < 360 and zoom > 1:
            inspector(c, foto, plano, alfa)
        else:
            imagen(c, foto, plano["centro"], z, alto, alfa)


def hora(n):
    s, ms = divmod(round(n * 1000 / FPS), 1000)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def subtitulos(planos):
    cues = []
    for p in planos:
        if p["rotulo"]:
            cues.append(
                f"{len(cues)+1}\n{hora(p['inicio'])} --> {hora(p['fin'])}\n{p['rotulo']}\n"
            )
    return "\n".join(cues)


NOMBRE = "orbital-canvas"
ACENTO = "69f4df"
ALTO_GUI = 904
FONDO = "050809"
BLANCO = "f4f8f7"


def lineas(c, s, x, y, tam, ancho, *, interlinea=1.28, tinta=BLANCO, negrita=False):
    c.select_font_face(FUENTE, cairo.FONT_SLANT_NORMAL, int(negrita))
    c.set_font_size(tam)
    for parrafo in s.splitlines():
        linea = ""
        for palabra in parrafo.split():
            candidata = (linea + " " + palabra).strip()
            if linea and c.text_extents(candidata).x_advance > ancho:
                texto(c, linea, x, y, tam, tinta, ancho=ancho, negrita=negrita)
                linea = palabra
                y += tam * interlinea
            else:
                linea = candidata
        texto(c, linea, x, y, tam, tinta, ancho=ancho, negrita=negrita)
        y += tam * interlinea
    return y


def marca(c, p, x, y):
    i = BLOQUES.index(p["bloque"]) + 1
    color(c, ACENTO)
    caja(c, x, y - 11, 42, 3)
    c.fill()
    nombres = ["INTRODUCCIÓN", "HERRAMIENTAS", "PRIMEROS PASOS", "LA CABECERA", "PARA SEGUIR"]
    texto(c, f"{i:02}  /  {nombres[i-1]}", x + 62, y, 23, ACENTO, familia=MONO)


def concepto(c, p, t):
    velo = cairo.LinearGradient(0, 0, W, 0)
    for u, a in [(0, 1), (0.32, 0.97), (0.46, 0.77), (0.63, 0)]:
        velo.add_color_stop_rgba(u, 0.016, 0.027, 0.031, a)
    c.set_source(velo)
    c.paint()
    marca(c, p, 104, 119)
    titulo, cuerpo = p["rotulo"].split("\n", 1)
    y = 16 * (1 - suave(t / 0.85))
    if p["tipo"] == "portada":
        nombre, resto = titulo.split(" ", 1)
        texto(c, nombre, 94, 390 + y, 157, BLANCO, negrita=True)
        texto(c, resto, 94, 548 + y, 157, ACENTO, negrita=True)
        lineas(c, cuerpo, 107, 684, 45, 751)
    else:
        yy = lineas(c, titulo, 98, 372 + y, 98, 784, negrita=True, interlinea=1.05)
        if p["tipo"] == "enlace":
            cuerpo, url = cuerpo.rsplit("\n", 1)
            texto(c, url, 106, 881, 34, ACENTO, ancho=828, familia=MONO)
        lineas(c, cuerpo, 106, yy + 42, 46, 753)


def consola(c, p, terminal):
    marca(c, p, 104, 119)
    instalar = p["id"] == "instalar"
    titulo = "Instalación\nlocal" if instalar else "Servidor\nlocal"
    lineas(c, titulo, 98, 365, 102, 666, negrita=True, interlinea=1.05)
    lineas(c, p["rotulo"].split("\n")[0], 105, 604, 42, 612)
    color(c, "0e1719")
    caja(c, 772, 200, 1044, 670, 18)
    c.fill_preserve()
    color(c, "26403d")
    c.set_line_width(2)
    c.stroke()
    texto(c, "Orbital Canvas   /   Terminal", 831, 276, 27, "a7bdbb", familia=MONO)
    color(c, "29423e")
    caja(c, 772, 317, 1044, 2)
    c.fill()
    y = 393
    for cmd in p["ordenes"]:
        registro = terminal[cmd]
        texto(c, "$", 830, y, 41, ACENTO, familia=MONO)
        texto(c, cmd, 892, y, 41, BLANCO, familia=MONO)
        y += 57
        salida = registro["salida"].strip().splitlines()
        if cmd == "npm ci":
            salida = [s for s in salida if s.startswith("added ")] or [salida[-1]]
        elif cmd == "npm run dev":
            salida = [s.strip() for s in salida if "ready in" in s] + [registro["url"]]
        for s in salida:
            texto(c, s, 892, y, 35, ACENTO, familia=MONO, ancho=878)
            y += 49
        y += 43


def pie(c, p):
    color(c, "070e10")
    caja(c, 0, ALTO_GUI, W, H - ALTO_GUI)
    c.fill()
    color(c, "283b3c")
    caja(c, 0, ALTO_GUI, W, 2)
    c.fill()
    marca(c, p, 61, 995)
    frase = p["rotulo"]
    c.select_font_face(FUENTE, cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
    c.set_font_size(41)
    def ancho(s):
        return c.text_extents(s).x_advance

    if ancho(frase) > 1360:
        opciones = [(frase[:i], frase[i+1:]) for i, letra in enumerate(frase) if letra == " "]
        a, b = min(opciones, key=lambda par: max(map(ancho, par)) - (190 if par[0].endswith(".") else 0))
        if max(ancho(a), ancho(b)) <= 1380:
            frase = a + "\n" + b
    lineas(c, frase, 454, 978 if "\n" in frase or ancho(frase) > 1360 else 1006, 41, 1380)


def video(c, archivo, frames, tipo):
    # Abrir la descarga como un vídeo normal y leer sus fotogramas en orden.
    with sp.Popen(
        ["ffmpeg", "-v", "error", "-threads", "2", "-i", archivo,
         "-frames:v", str(frames), "-f", "rawvideo", "-pix_fmt", "bgr0",
         "-threads", "2", "-"], stdout=sp.PIPE,
    ) as dec:
        buf = bytearray(W * H * 4)
        fondo = cairo.ImageSurface.create_for_data(buf, cairo.FORMAT_RGB24, W, H)
        for _ in range(frames):
            fondo.flush()
            if dec.stdout.readinto(buf) != len(buf):
                raise ValueError(f"Secuencia incompleta en {archivo}")
            fondo.mark_dirty()
            c.save()
            if tipo in {"portada", "concepto", "enlace"}:
                c.translate(1380, 540)
                c.scale(0.94, 0.94)
                c.translate(-960, -540)
            elif tipo == "accion":
                c.translate(960, ALTO_GUI / 2)
                c.scale(0.84, 0.84)
                c.translate(-960, -540)
            c.set_source_surface(fondo)
            c.paint()
            c.restore()
            yield
        if dec.wait():
            raise RuntimeError(f"No se pudo decodificar {archivo}")


def pintar(toma, p, terminal, canal):
    superficie = cairo.ImageSurface(cairo.FORMAT_RGB24, W, H)
    c = cairo.Context(superficie)
    tipo = p["tipo"]
    archivo = toma / p.get("archivo", "")
    tarjeta = tipo in {"portada", "concepto", "enlace", "configuracion"}
    foto = cairo.ImageSurface.create_from_png(str(archivo)) if archivo.suffix == ".png" else None
    antes = cairo.ImageSurface.create_from_png(str(toma / p["antes"])) if "antes" in p else None
    animacion = None
    if archivo.suffix in {".mp4", ".mkv"}:
        animacion = video(c, archivo, p["frames"], tipo)
    for i in range(p["frames"]):
        t = i / FPS
        # Después del movimiento de cámara, reutilizar los mismos píxeles.
        fijo = tipo in {"terminal", "imagen"} or p["id"] == "inicio"
        if not animacion and i and (fijo or t > 2.2):
            canal.write(superficie.get_data())
            continue
        color(c, "000000" if tipo != "terminal" else FONDO)
        c.paint()
        if animacion:
            next(animacion)
        if tarjeta:
            if tipo == "configuracion":
                c.save()
                c.translate(1380, 540)
                c.scale(0.54, 0.54)
                c.set_source_surface(foto, -1920, -1062)
                c.rectangle(-950, -895, 1900, 1790)
                c.fill()
                c.restore()
            concepto(c, p, t)
        elif tipo == "terminal":
            consola(c, p, terminal)
        elif tipo != "reproduccion":
            if tipo == "imagen" or p["id"] == "inicio":
                escala = min(W / foto.get_width(), ALTO_GUI / foto.get_height())
                c.save()
                c.translate((W - foto.get_width() * escala) / 2, (ALTO_GUI - foto.get_height() * escala) / 2)
                c.scale(escala, escala)
                c.set_source_surface(foto)
                c.get_source().set_filter(cairo.FILTER_BEST)
                c.paint()
                c.restore()
            elif foto:
                interfaz(c, p, foto, antes, t)
            pie(c, p)
        superficie.flush()
        canal.write(superficie.get_data())
    if animacion:
        next(animacion, None)


def probe(ruta, frames, audio=False):
    pistas = json.loads(
        ejecutar("ffprobe", "-v", "error", "-show_streams", "-of", "json", ruta)
    )["streams"]
    v = next(x for x in pistas if x["codec_type"] == "video")
    if (
        v["width"],
        v["height"],
        v["pix_fmt"],
        v["codec_name"],
        v["r_frame_rate"],
        int(v["nb_frames"]),
    ) != (W, H, "yuv420p", "h264", "30/1", frames):
        raise ValueError(f"Vídeo incompatible o incompleto en {ruta}")
    if audio:
        a = next(x for x in pistas if x["codec_type"] == "audio")
        if (a["codec_name"], a["channels"], a["sample_rate"]) != (
            "aac",
            2,
            "48000",
        ) or abs(float(a["duration"]) - frames / FPS) > 0.04:
            raise ValueError(f"Audio incompatible en {ruta}")


def montar(args):
    raiz = args.captura.resolve()
    toma = raiz / "tomas" / leer(raiz / "actual.json")["id"]
    contexto = leer(toma / "contexto.json")
    entradas = contexto["entradas"]
    for nombre, huella in entradas.items():
        if Path(nombre).name != nombre or (toma / nombre).is_symlink():
            raise ValueError(f"Archivo ajeno a la toma: {nombre}")
        if sha(toma / nombre) != huella:
            raise ValueError(f"Captura alterada: {nombre}")
    original = leer(toma / "linea.json")
    for plano in original:
        for clave in ["archivo", "antes"]:
            if clave in plano and plano[clave] not in entradas:
                raise ValueError(f"Falta la huella de {plano[clave]}")
    edicion = toma / "linea.edicion.json"
    cambios = leer(edicion) if edicion.exists() else {}
    ids = [p["id"] for p in original]
    if set(cambios) - set(ids):
        raise ValueError("Plano desconocido en linea.edicion.json")
    for p in original:
        cambio = cambios.get(p["id"], {})
        if cambio.keys() - {"rotulo", "zoom", "centro", "dur"}:
            raise ValueError("Usa la edición solo para rótulos, cámara o duración.")
        p.update(cambio)
    terminal = leer(toma / "terminal.json") if "terminal.json" in entradas else []
    planos = secuencia(original, contexto, terminal)
    registros = {r["orden"]: r for r in terminal}
    frames = 0
    for p in planos:
        if p.get("archivo") and p["archivo"] not in entradas:
            raise ValueError(f"Falta la huella de {p['archivo']}")
        p["contenido"] = "real" if contexto.get("modo") == "sin_modelos" else None
        p["frames"] = round(p["dur"] * FPS)
        if p["frames"] <= 0 or p["frames"] > p.get("trabajo", {}).get(
            "frameCount", p["frames"]
        ):
            raise ValueError("Duración inválida para " + p["id"])
        p["dur"] = p["frames"] / FPS
        p["inicio"] = frames
        p["inicio_s"] = round(frames / FPS, 6)
        frames += p["frames"]
        p["fin"] = frames
        p["fin_s"] = round(frames / FPS, 6)
    bloques = capitulos(planos)
    nombre = NOMBRE + "-demo" + ("" if bloques["completa"] else "-parcial")
    segundos = frames / FPS
    print(f"{NOMBRE} · {frames} fotogramas · {segundos:.3f} s", flush=True)
    salida = args.salida.resolve()
    salida.mkdir(parents=True, exist_ok=True)
    etapa = Path(tempfile.mkdtemp(dir=salida, prefix=".pendiente-"))
    ffmpeg = ejecutar("ffmpeg", "-version").splitlines()[0]
    entorno = {
        "ffmpeg": ffmpeg,
        "pycairo": cairo.version,
        "cairo": cairo.cairo_version_string(),
        "fuentes": [
            ejecutar("fc-match", "-f", "%{family}/%{style}/%{fontversion}", f)
            for f in (FUENTE, FUENTE + ":bold", MONO)
        ],
    }
    modulos = {f: sha(RAIZ / "demo" / f) for f in ("montaje.py", "guion.py")}
    fuentes = hashlib.sha256(json.dumps(modulos, sort_keys=True).encode()).hexdigest()
    base = {
        "entorno": entorno,
        "codigo": fuentes,
        "fps": FPS,
        "planos": planos,
        "entradas": {f: h for f, h in entradas.items() if f.endswith((".png", ".mp4", ".mkv"))},
        "terminal": registros,
    }
    huella = hashlib.sha256(json.dumps(base, sort_keys=True).encode()).hexdigest()
    renders = toma / "render"
    renders.mkdir(exist_ok=True)
    carpeta = renders / huella
    video = carpeta / "video.mp4"
    sello = carpeta / "video.json"
    if (
        not video.is_file()
        or not sello.is_file()
        or sha(video) != leer(sello)["sha256"]
    ):
        tmp = Path(tempfile.mkdtemp(dir=renders, prefix=".pendiente-"))
        cmd = [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "bgr0",
            "-s",
            "1920x1080",
            "-r",
            "30",
            "-i",
            "-",
            "-vf",
            "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-colorspace",
            "bt709",
            "-color_trc",
            "bt709",
            "-color_primaries",
            "bt709",
            "-c:v",
            "libx264",
            "-crf",
            "16",
            "-preset",
            "veryfast",
            "-threads",
            "3",
            "-movflags",
            "+faststart",
            tmp / "video.mp4",
        ]
        with sp.Popen(cmd, stdin=sp.PIPE) as enc:
            for p in planos:
                print(p["id"], flush=True)
                pintar(toma, p, registros, enc.stdin)
            enc.stdin.close()
            if enc.wait():
                raise RuntimeError("Falló la codificación.")
        probe(tmp / "video.mp4", frames)
        escribir(
            tmp / "video.json",
            {"sha256": sha(tmp / "video.mp4"), "huella": huella, "frames": frames},
        )
        if carpeta.exists():
            carpeta.rename(renders / ("anterior-" + tmp.name))
        tmp.rename(carpeta)
    probe(video, frames)
    mp4 = etapa / (nombre + ".mp4")
    srt = mp4.with_suffix(".srt")
    srt.write_text(subtitulos(planos), encoding="utf-8")
    audio = {"fuente": "Silencio estéreo", "licencia": None, "atribucion": None}
    entrada_audio = ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
    if args.musica:
        audio = leer(args.ficha)
        if (
            not audio.get("fuente")
            or not audio.get("licencia")
            or "atribucion" not in audio
        ):
            raise ValueError("La ficha debe indicar fuente, licencia y atribucion.")
        audio["archivo"] = args.musica.name
        audio["sha256"] = sha(args.musica)
        audio["ficha_sha256"] = sha(args.ficha)
        entrada_audio = [
            "-i",
            args.musica,
            "-af",
            f"apad=whole_dur={segundos},atrim=duration={segundos},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000",
        ]
    sp.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            video,
            *entrada_audio,
            "-t",
            str(segundos),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            mp4,
        ],
        check=True,
    )
    probe(mp4, frames, True)
    material = [
        *entradas,
        "contexto.json",
        *(["linea.edicion.json"] if cambios else []),
        str(video.relative_to(toma)),
        str((carpeta / "video.json").relative_to(toma)),
    ]
    escribir(
        etapa / "manifiesto.json",
        {
            "captura": contexto,
            "montaje": {
                "fecha": datetime.now(UTC).isoformat(),
                "actor": args.actor,
                "commit": ejecutar("git", "rev-parse", "HEAD"),
                "cambios_sin_commit": bool(ejecutar("git", "--no-optional-locks", "status", "--porcelain")),
                "codigo_sha256": fuentes,
                "modulos": modulos,
                "huella_render": huella,
                **entorno,
            },
            "especificacion": "VIDEO-DEMO-SPECS-V1.md",
            "capitulos": bloques,
            "documentacion": {"README.md": sha(RAIZ / "README.md")},
            "entradas": [
                {"ruta": str((toma / k).relative_to(raiz)), "sha256": sha(toma / k)}
                for k in material
            ],
            "planos": planos,
            "audio": audio,
            "fps": FPS,
            "frames": frames,
            "duracion_s": segundos,
            "archivos": {f.name: sha(f) for f in (mp4, srt)},
        },
    )
    final = salida / (
        nombre
        + "-"
        + datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        + "-"
        + etapa.name[-8:]
    )
    etapa.rename(final)
    print(final / mp4.name)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--captura", type=Path, required=True)
    cli.add_argument("--salida", type=Path, required=True)
    cli.add_argument("--actor", required=True)
    cli.add_argument("--musica", type=Path)
    cli.add_argument("--ficha", type=Path)
    args = cli.parse_args()
    if bool(args.musica) != bool(args.ficha):
        cli.error("La música requiere su ficha de procedencia.")
    montar(args)
