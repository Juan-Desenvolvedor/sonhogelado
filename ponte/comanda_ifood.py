"""Comanda do Gestor de Pedidos do iFood -> bytes ESC/POS da térmica de 58 mm.

Puro: não abre porta nem impressora. O Gestor entrega a comanda como texto pronto
ou como lista de blocos (text, horizontalLine, breakLine, customTable, qrCode).
"""
from __future__ import annotations

import re
import textwrap
import unicodedata

COLUNAS = 32
MAX_BLOCOS = 2000
# ESC @ | FS . (desliga GB18030) | ESC t 16 (Windows-1252)
INICIO = b"\x1b@\x1c.\x1bt\x10"
FIM = b"\x1bd\x04"
AVISO_ATRASO = b"\x1b@\x1c.\x1bt\x10\x1dB\x01 IMPRESSA COM ATRASO \x1dB\x00\nConfira se ja nao saiu antes.\n"
ALINHAR = {"left": b"\x1ba\x00", "center": b"\x1ba\x01", "right": b"\x1ba\x02"}
CORRECAO = {"L": 48, "M": 49, "Q": 50, "H": 51}
_MOLDURA = str.maketrans({**dict.fromkeys("─━═", "-"), **dict.fromkeys("│┃║", "|"),
                          **dict.fromkeys("┌┐└┘├┤┬┴┼╔╗╚╝", "+")})


def _fora(ch: str) -> bool:
    return unicodedata.category(ch) in ("So", "Mn", "Me", "Sk") and not _cp1252(ch)


def _limpar(t: str) -> str:
    """Tira caracteres de controle: o texto do cliente nunca vira comando da impressora."""
    t = unicodedata.normalize("NFC", t.replace("\r\n", "\n").replace("\t", " ")).translate(_MOLDURA)
    return "".join(ch for ch in t if ch == "\n" or unicodedata.category(ch)[0] != "C" and not _fora(ch))


def _cp1252(t: str) -> bytes:
    """Letra que não existe na impressora vira a mais parecida; emoji e símbolo estranho saem."""
    out = bytearray()
    for ch in t:
        try:
            out += ch.encode("cp1252")
        except UnicodeEncodeError:
            out += unicodedata.normalize("NFKD", ch).encode("ascii", "ignore")
    return bytes(out)


def _quebrar(linha: str, colunas: int) -> list[str]:
    linha = linha.rstrip()
    if len(linha) <= colunas:
        return [linha]
    if re.fullmatch(r"[\s+|]*-[-+|\s]*", linha):
        return ["-" * colunas]
    recuo = " " * min(len(linha) - len(linha.lstrip()), colunas // 4)
    return textwrap.wrap(re.sub(r" {2,}", " ", linha.strip()), colunas,
                         initial_indent=recuo, subsequent_indent=recuo) or [""]


def _texto(v) -> str:
    if v is None:
        return ""
    if isinstance(v, (str, int, float)):
        return _limpar(str(v))
    raise ValueError("texto inválido na comanda")


def _inteiro(v, padrao: int, minimo: int, maximo: int) -> int:
    try:
        return min(maximo, max(minimo, int(v)))
    except (TypeError, ValueError, OverflowError):
        return padrao


def _bloco_texto(b: dict) -> bytes:
    tam = b.get("size")
    tam = tam if isinstance(tam, list) and len(tam) == 2 else [1, 1]
    larg, alt = (_inteiro(x, 1, 1, 4) for x in tam)
    estilos = b.get("styles")
    destaque = isinstance(estilos, list) and "highlight" in estilos
    linhas = [q for l in _texto(b.get("content")).split("\n") for q in _quebrar(l, COLUNAS // larg)]
    out = ALINHAR.get(str(b.get("align")), ALINHAR["left"]) + bytes([0x1D, 0x21, (larg - 1) << 4 | (alt - 1)])
    out += b"\x1dB\x01" if destaque else b""
    out += _cp1252("\n".join(linhas)) + b"\n"
    out += b"\x1dB\x00" if destaque else b""
    return out + b"\x1d!\x00" + ALINHAR["left"]


def _bloco_tabela(b: dict) -> bytes:
    celulas = b.get("content")
    if not isinstance(celulas, list) or not 0 < len(celulas) <= 10 or not all(isinstance(x, dict) for x in celulas):
        raise ValueError("tabela inválida na comanda")
    larguras = [_inteiro(x.get("cols"), 1, 1, 80) for x in celulas]
    while sum(larguras) > COLUNAS:  # comanda montada para papel mais largo: encolhe a coluna maior
        larguras[larguras.index(max(larguras))] -= 1
    textos = [[q for l in _texto(x.get("text")).split("\n") for q in _quebrar(l, w)]
              for x, w in zip(celulas, larguras)]
    out = b""
    for n in range(max(map(len, textos))):
        for x, w, t in zip(celulas, larguras, textos):
            parte = t[n] if n < len(t) else ""
            parte = parte.rjust(w) if x.get("align") == "right" else parte.center(w) if x.get("align") == "center" else parte.ljust(w)
            out += b"\x1dB\x01" + _cp1252(parte) + b"\x1dB\x00" if x.get("invert") is True else _cp1252(parte)
        out += b"\n"
    return out


def _bloco_qr(b: dict) -> bytes:
    dados = _cp1252(_texto(b.get("content")))[:300]
    if not dados:
        return b""
    cfg = b.get("settings") if isinstance(b.get("settings"), dict) else {}
    modulo = _inteiro(cfg.get("cellSize"), 6, 1, 8 if len(dados) <= 84 else 4)
    tam = len(dados) + 3
    return (ALINHAR["center"] + b"\x1d(k\x04\x001A2\x00"
            + b"\x1d(k\x03\x001C" + bytes([modulo])
            + b"\x1d(k\x03\x001E" + bytes([CORRECAO.get(str(cfg.get("correction")), 49)])
            + b"\x1d(k" + tam.to_bytes(2, "little") + b"1P0" + dados
            + b"\x1d(k\x03\x001Q0\n" + ALINHAR["left"])


def montar(comanda) -> bytes:
    """Comanda do Gestor -> bytes prontos para a impressora. ValueError se não der para ler."""
    if isinstance(comanda, str):
        comanda = [{"type": "text", "content": comanda}] if comanda.strip() else []
    if not isinstance(comanda, list) or not 0 < len(comanda) <= MAX_BLOCOS:
        raise ValueError("comanda vazia ou em formato desconhecido")
    out = INICIO
    for b in comanda:
        if not isinstance(b, dict):
            raise ValueError("bloco inválido na comanda")
        tipo = b.get("type")
        if tipo == "breakLine":
            out += b"\n"
        elif tipo == "horizontalLine":
            out += b"-" * COLUNAS + b"\n"
        elif tipo == "customTable":
            out += _bloco_tabela(b)
        elif tipo == "qrCode":
            out += _bloco_qr(b)
        else:  # tipo novo: se tiver texto, sai mesmo assim
            out += _bloco_texto(b)
    return out + FIM
