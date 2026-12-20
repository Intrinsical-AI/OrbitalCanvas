"""Guion de producto. Los insertos se montan junto a la toma, sin inventar acciones."""

PUBLICA = "https://intrinsical-ai.github.io/OrbitalCanvas/"
BLOQUES = ["Qué es", "Qué puede hacer", "Cómo se arranca", "Caso completo", "Cierre"]
INTRO, MAPA, ARRANQUE, CASO, CIERRE = BLOQUES


def secuencia(original, contexto, terminal):
    capturas = {p["id"]: p for p in original}
    descargas = contexto.get("descargas", {})
    planos = []

    def concepto(id_, bloque, texto, segundos, fuente, fondo, tipo="concepto", **extras):
        planos.append({
            "id": id_, "bloque": bloque, "dur": segundos, "rotulo": texto,
            "tipo": tipo, "origen": "rotulo", "fuente": "README.md · " + fuente,
            "archivo": capturas[fondo]["archivo"], **extras,
        })

    concepto("portada", INTRO,
             "Orbital Canvas\nUn editor de arte generativo para artistas visuales. "
             "Crea animaciones con órbitas en el navegador.",
             min(8, capturas["orbita"]["dur"]), "Orbital Canvas", "orbita", "portada")
    concepto("movimiento", MAPA,
             "Diseña el movimiento\nElige una plantilla. Ajusta la cantidad de puntos, su velocidad y sus estelas.",
             min(6, capturas["estelas"]["dur"]), "Edit a composition", "estelas")
    concepto("salidas", MAPA,
             "Elige la vista\nExplora en 2D o 3D y exporta una imagen PNG o un vídeo.",
             min(6, capturas["cenital"]["dur"]), "Orbital Canvas y Capture", "cenital")
    concepto("compartir", MAPA,
             "Aquí usaremos el editor. Share configuration permite compartir un enlace y Copy render job "
             "copia los ajustes para la línea de comandos.",
             8.5, "Save and share y Render a directed sequence", "video", "detalle",
             centro={"x": 960, "y": 540}, zoom=1.48)
    concepto("web", ARRANQUE,
             "Sin instalación\nAbre el editor en el navegador.\n" + PUBLICA,
             5.6, "Orbital Canvas", "orbita", "enlace")
    if terminal:
        registros = {r["orden"]: r for r in terminal}
        ci, dev = registros["npm ci"], registros["npm run dev"]
        if ci["codigo"] != 0 or dev["http"] != 200 or dev["url"] != contexto["base"]:
            raise ValueError("La terminal y la toma no corresponden al mismo arranque correcto.")
        for id_, texto, ordenes, dur in [
            ("instalar", "Para trabajar en local necesitas Node.js 24 y npm. "
             "Desde la carpeta del proyecto, npm ci instala las dependencias.",
             ["node --version", "npm --version", "npm ci"], 9),
            ("servidor", "npm run dev inicia el servidor. Abre la dirección que aparece en tu terminal.\n"
             + dev["url"], ["npm run dev"], 7.5),
        ]:
            planos.append({
                "id": id_, "bloque": ARRANQUE, "tipo": "terminal", "origen": "terminal",
                "rotulo": texto, "dur": dur, "ordenes": ordenes, "registro": "terminal.json",
                "fuente": "README.md · Run locally",
            })
    if "inicio" in capturas:
        concepto("guardado", ARRANQUE,
                 "Ajustes locales\nEl navegador guarda tus cambios. Al abrir un enlace compartido, "
                 "se usan los ajustes del enlace.",
                 7.2, "Save and share", "inicio", "configuracion")
    for p in original:
        if p["id"] == "orbita":
            continue  # La secuencia de Weave ya se ve en la apertura.
        planos.append({**p, "bloque": CASO, "tipo": "accion"})
        if p["id"] == "fotograma" and "png" in descargas:
            planos.append({
                "id": "imagen", "tipo": "imagen", "bloque": CASO, "origen": "captura",
                "archivo": descargas["png"]["archivo"], "dur": 4.5,
                "rotulo": "El PNG conserva este instante sin los controles del editor.",
            })
    if "video" in descargas:
        planos.append({
            "id": "reproduccion", "tipo": "reproduccion", "origen": "captura",
            "archivo": descargas["video"]["archivo"], "bloque": CASO, "dur": 6,
            "rotulo": "",  # Se reproduce la descarga íntegra, sin taparla con rótulos.
        })
        resumen = (
            "Dos archivos\nYa tenemos la portada PNG y la cabecera de seis segundos."
            if any(p["id"] == "imagen" for p in planos)
            else "Vídeo exportado\nYa tenemos la cabecera de seis segundos."
        )
        concepto("cierre", CIERRE,
                 resumen + " Prueba otra plantilla en\n" + PUBLICA,
                 8, "Orbital Canvas y Capture", "orbita", "enlace")
    return planos


def capitulos(planos):
    # La existencia de una toma no acredita que el corte incluya el arranque o la reproducción.
    grupos = {}
    for p in planos:
        g = grupos.setdefault(p["bloque"], {
            "inicio_s": p["inicio_s"], "planos": [],
        })
        g["fin_s"] = p["fin_s"]
        g["planos"].append(p["id"])
        g.setdefault("intervalos", []).append({
            "plano": p["id"], "inicio_s": p["inicio_s"], "fin_s": p["fin_s"],
        })
    necesarios = {
        INTRO: {"portada"}, MAPA: {"movimiento", "salidas", "compartir"},
        ARRANQUE: {"instalar", "servidor", "guardado"},
        CASO: {"inicio", "exposure", "inclinacion", "fotograma", "imagen", "video", "exportacion", "reproduccion"},
        CIERRE: {"cierre"},
    }
    incluidos = [b for b in BLOQUES if necesarios[b].issubset(grupos.get(b, {}).get("planos", []))]
    ausentes = [b for b in BLOQUES if b not in incluidos]
    return {"esperados": BLOQUES, "incluidos": incluidos, "ausentes": ausentes,
            "completa": not ausentes, "intervalos": grupos}
