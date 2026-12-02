"""
Extrai logos e artes dos manuais de marca (PDF) para web/assets/.

Para cada recorte: renderiza a região da página em alta resolução, remove o fundo
chapado (cor do canto, com tolerância), apara as bordas transparentes e salva PNG.
Fotos/texturas são salvas em JPEG reduzido.

Uso:  python tools/extrair_artes.py  [pasta-dos-manuais]
"""
import os
import sys

import numpy as np
import pymupdf
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "assets")
SRC = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\rfeitosa\Desktop\manuais de marca"

# (arquivo de saída, manual, página, região em pontos da página ou None = página toda, modo, tolerância)
# modo: "key" = remove fundo chapado (tolerância 0-255 por canal); "jpg" = foto/textura sem transparência
RECORTES = [
    # --- Grupo Impettus ---
    ("impettus_logo_light.png", "impettus", 20, (115, 420, 875, 660), "key", 28),
    ("impettus_logo_dark.png", "impettus", 20, (900, 392, 1772, 719), "key", 28),
    ("impettus_arte.png", "impettus", 28, None, "key", 28),            # pattern de raios
    ("impettus_doodle.png", "impettus", 11, (1130, 0, 1920, 1080), "key", 28),
    # --- Bendito ---
    ("bendito_logo_light.png", "bendito", 13, (300, 295, 900, 490), "key", 28),
    ("bendito_logo_dark.png", "bendito", 12, (495, 222, 1392, 664), "key", 28),
    ("bendito_arte.png", "bendito", 9, (1065, 330, 1890, 820), "key", 80),   # espiral branca
    # --- Buteco Seu Rufino ---
    ("buteco_logo_light.png", "buteco", 11, (590, 100, 1370, 580), "key", 28),
    ("buteco_logo_dark.png", "buteco", 13, (1030, 575, 1398, 942), "key", 28),
    ("buteco_arte.png", "buteco", 17, None, "key", 28),                # pattern de garrafas
    # --- Espetto Carioca ---
    ("espetto_logo_light.png", "espetto", 13, (440, 120, 1475, 470), "key", 28),
    ("espetto_logo_dark.png", "espetto", 15, (950, 382, 1676, 709), "key", 28),
    ("espetto_arte.png", "espetto", 20, (960, 0, 1920, 1080), "key", 28),   # grafismos coloridos do Rio
    ("espetto_textura.jpg", "espetto", 23, None, "jpg", 0),             # sombra de palmeira
    # --- Mané ---
    ("mane_logo.png", "mane", 14, (470, 330, 1450, 700), "key", 28),
    ("mane_arte.png", "mane", 19, None, "key", 28),                    # pattern "MANE"
    # --- Sirène ---
    ("sirene_logo.png", "sirene", 38, (370, 135, 585, 450), "key", 28),
    ("sirene_simbolo.png", "sirene", 39, (310, 175, 560, 420), "key", 28),
]



def render(doc, pagina, regiao, largura_px):
    page = doc[pagina - 1]
    clip = pymupdf.Rect(*regiao) if regiao else page.rect
    zoom = largura_px / clip.width
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, alpha=False)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def remover_fundo(img: Image.Image, TOL: int = 28) -> Image.Image:
    a = np.asarray(img).astype(np.int16)
    h, w, _ = a.shape
    # cor de fundo = mediana dos pixels da borda
    borda = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    fundo = np.median(borda, axis=0)
    dist = np.abs(a - fundo).max(axis=2)
    # alpha suave perto do fundo (anti-aliasing), opaco longe dele
    alpha = np.clip((dist - TOL // 2) * (255 / TOL), 0, 255).astype(np.uint8)
    rgba = np.dstack([a.astype(np.uint8), alpha])
    out = Image.fromarray(rgba, "RGBA")
    bbox = out.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    if bbox:
        m = 6
        out = out.crop((max(0, bbox[0] - m), max(0, bbox[1] - m), min(w, bbox[2] + m), min(h, bbox[3] + m)))
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    docs = {}
    for nome, manual, pagina, regiao, modo, tol in RECORTES:
        doc = docs.setdefault(manual, pymupdf.open(os.path.join(SRC, f"manual_{manual}.pdf")))
        largura = 1400 if modo == "key" and regiao else 1600
        img = render(doc, pagina, regiao, largura)
        dest = os.path.join(OUT, nome)
        if modo == "jpg":
            img.thumbnail((1600, 1600))
            img.save(dest, quality=72, optimize=True)
        else:
            out = remover_fundo(img, tol)
            # limita o tamanho das artes de página inteira
            if not regiao or nome.endswith(("_doodle.png", "_arte.png")):
                out.thumbnail((1000, 1000))
            out.save(dest, optimize=True)
        print(f"{nome:28s} {os.path.getsize(dest) // 1024:5d} KB  ({manual} p{pagina})")


if __name__ == "__main__":
    main()
