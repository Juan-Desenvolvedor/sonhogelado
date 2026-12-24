"""Visualiza uma comanda sem impressora: converte os bytes ESC/POS gravados pela ponte
(58 mm, 384 pontos) em imagem PNG, uma por via.
Suporta: ESC @, FS ., ESC t, ESC a, ESC E, ESC -, GS !, ESC d, LF, GS v 0 (raster), GS ( k (QR), GS h/w/H/k (barras: ignorado).
Uso: python3 ferramentas/visualizar_comanda.py comanda.bin saida   -> saida_1.png, saida_2.png ...
Requisitos: pip install pillow qrcode"""
import sys
from PIL import Image, ImageDraw, ImageFont
import qrcode

W = 384
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
MONO_B = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
COLS = 32
CW = W // COLS  # 12 px por coluna


def font(bold, h):
    size = int(21 * h)
    for f in ([MONO_B, "DejaVuSansMono-Bold.ttf", "consolab.ttf"] if bold else [MONO, "DejaVuSansMono.ttf", "consola.ttf"]):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def render(data):
    vias = []
    canvas = None
    y = 0
    st = {}

    def novo():
        nonlocal canvas, y
        canvas = Image.new("L", (W, 6000), 255); y = 10
        st.update(align=0, bold=False, w=1, h=1, ul=False)
    line = bytearray()

    def flush():
        nonlocal y
        txt = line.decode("cp1252", "replace")
        f = font(st["bold"], st["h"])
        d = ImageDraw.Draw(canvas)
        cw = CW * st["w"]
        tw = len(txt) * cw
        x = 0 if st["align"] == 0 else (W - tw) // 2 if st["align"] == 1 else W - tw
        for i, ch in enumerate(txt):
            # esticar na horizontal quando largura dupla
            if st["w"] > 1 or st["h"] > 1:
                g = Image.new("L", (CW, 28), 255)
                ImageDraw.Draw(g).text((0, 0), ch, font=font(st["bold"], 1), fill=0)
                g = g.resize((cw, 28 * st["h"]))
                canvas.paste(0, (x + i * cw, y), Image.eval(g, lambda v: 255 - v))
            else:
                d.text((x + i * cw, y), ch, font=f, fill=0)
        hgt = 28 * st["h"]
        if st["ul"] and txt.strip():
            d.line((x, y + hgt - 3, x + tw, y + hgt - 3), fill=0, width=1)
        y += hgt
        line.clear()

    i = 0
    qr = b""
    while i < len(data):
        c = data[i]
        if c == 0x1b:
            n = data[i + 1]
            if n == 0x40:
                if canvas is not None:
                    if line: flush()
                    vias.append(canvas.crop((0, 0, W, y + 20)))
                novo(); i += 2; continue
            if n == 0x74: i += 3; continue
            if n == 0x61: st["align"] = data[i + 2]; i += 3; continue
            if n == 0x45: st["bold"] = bool(data[i + 2]); i += 3; continue
            if n == 0x2d: st["ul"] = bool(data[i + 2]); i += 3; continue
            if n == 0x64:
                if line: flush()
                y += 24 * data[i + 2]; i += 3; continue
            i += 3; continue
        if c == 0x1c: i += 2; continue
        if c == 0x1d:
            n = data[i + 1]
            if n == 0x21:
                v = data[i + 2]; st["w"] = (v >> 4) + 1; st["h"] = (v & 0xf) + 1; i += 3; continue
            if n == 0x76:
                bpl = data[i + 4] | data[i + 5] << 8; hh = data[i + 6] | data[i + 7] << 8
                raw = data[i + 8:i + 8 + bpl * hh]
                img = Image.frombytes("1", (bpl * 8, hh), bytes(raw)).convert("L")
                img = Image.eval(img, lambda v: 255 - v)
                x = (W - img.width) // 2 if st["align"] == 1 else 0
                canvas.paste(img, (x, y)); y += hh
                i += 8 + bpl * hh; continue
            if n == 0x28 and data[i + 2] == 0x6b:
                pl = data[i + 3] | data[i + 4] << 8
                body = data[i + 5:i + 5 + pl]
                if body[:3] == b"\x31\x50\x30":
                    qr = bytes(body[3:])
                if body[:3] == b"\x31\x51\x30" and qr:
                    q = qrcode.QRCode(border=1, box_size=6); q.add_data(qr.decode("latin-1")); q.make(fit=True)
                    im = q.make_image().convert("L")
                    if im.width > W - 20: im = im.resize((W - 60, W - 60))
                    canvas.paste(im, ((W - im.width) // 2, y)); y += im.height + 6
                i += 5 + pl; continue
            if n == 0x6b:
                m = data[i + 2]; ln = data[i + 3]; i += 4 + ln; continue
            i += 3; continue
        if c == 0x0a:
            flush(); i += 1; continue
        line.append(c); i += 1
    if canvas is not None:
        if line: flush()
        vias.append(canvas.crop((0, 0, W, y + 20)))
    return vias


if __name__ == "__main__":
    vias = render(open(sys.argv[1], "rb").read())
    for k, v in enumerate(vias, 1):
        v.save(f"{sys.argv[2]}_{k}.png")
    print(len(vias), [v.size for v in vias])
