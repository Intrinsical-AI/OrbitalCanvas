import unittest

from guion import CASO, capitulos, secuencia


class GuionTest(unittest.TestCase):
    def test_solo_declara_los_archivos_mostrados(self):
        toma = [
            {"id": nombre, "archivo": nombre + ".png", "dur": 8, "rotulo": nombre}
            for nombre in "orbita estelas cenital inicio exposure inclinacion fotograma video exportacion".split()
        ]
        terminal = [{"orden": "npm ci", "codigo": 0}, {"orden": "npm run dev", "http": 200, "url": "local"}]
        descargas = {"video": {"archivo": "obra.mp4"}, "png": {"archivo": "obra.png"}}
        for falta in (None, "png", "video"):
            with self.subTest(falta=falta):
                archivos = {k: v for k, v in descargas.items() if k != falta}
                planos = secuencia(toma, {"descargas": archivos, "base": "local"}, terminal)
                for i, p in enumerate(planos):
                    p.update(inicio_s=i, fin_s=i + 1)
                bloques = capitulos(planos)
                self.assertEqual(bloques["completa"], falta is None)
                self.assertEqual("Dos archivos" in planos[-1]["rotulo"], falta is None)
                vistos = bloques["intervalos"][CASO]["intervalos"]
                self.assertEqual(any(i["plano"] == "reproduccion" for i in vistos), falta != "video")
