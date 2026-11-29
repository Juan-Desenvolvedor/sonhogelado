// escpos.js — gerador de comandos ESC/POS para impressora térmica 58 mm (POS-5890U / 58-LL)
// Módulo puro (sem DOM, sem Bluetooth): fácil de testar com `node --test`.

export const LARGURA_PONTOS = 384; // 48 mm úteis a 203 dpi
export const COLUNAS = 32;         // Fonte A, tamanho normal

const ESC = 0x1b;
const GS = 0x1d;
const FS = 0x1c;

// Caracteres da faixa 0x80–0x9F do Windows-1252 (o resto de 0xA0–0xFF é igual ao Latin-1)
const CP1252_EXTRA = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87,
  "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97,
  "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

/** Converte texto JS (UTF-16) para bytes Windows-1252 (CodePage 16 da impressora). */
export function encodeCp1252(texto) {
  const out = [];
  for (const ch of texto.normalize("NFC")) {
    const c = ch.codePointAt(0);
    if (c === 0x0a || (c >= 0x20 && c < 0x7f)) out.push(c);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else if (CP1252_EXTRA[ch] !== undefined) out.push(CP1252_EXTRA[ch]);
    else if (c === 0x0d || c === 0x09) out.push(0x20);
    else out.push(0x3f); // '?' para o que não existe na code page
  }
  return out;
}

/** Quebra o texto em linhas de no máximo `colunas`, respeitando palavras. */
export function quebrarLinhas(texto, colunas = COLUNAS) {
  const linhas = [];
  for (const bruto of texto.split("\n")) {
    // mantém o recuo inicial ("  + Granola") em todas as linhas do parágrafo
    const recuo = bruto.match(/^ */)[0].slice(0, Math.floor(colunas / 2));
    if (recuo) {
      linhas.push(...quebrarLinhas(bruto.trimStart(), colunas - recuo.length).map((l) => recuo + l));
      continue;
    }
    const paragrafo = bruto;
    let atual = "";
    for (const palavra of paragrafo.split(/ +/)) {
      let p = palavra;
      while (p.length > colunas) { // palavra maior que a linha: corta
        if (atual) { linhas.push(atual); atual = ""; }
        linhas.push(p.slice(0, colunas));
        p = p.slice(colunas);
      }
      if (!atual) atual = p;
      else if (atual.length + 1 + p.length <= colunas) atual += " " + p;
      else { linhas.push(atual); atual = p; }
    }
    linhas.push(atual);
  }
  return linhas;
}

/** Monta uma linha "esquerda ....... direita" (ex.: item e preço). */
export function linhaDupla(esq, dir, colunas = COLUNAS) {
  const espaco = colunas - dir.length;
  const e = esq.length > espaco - 1 ? esq.slice(0, Math.max(0, espaco - 1)) : esq;
  return e + " ".repeat(Math.max(1, colunas - e.length - dir.length)) + dir;
}

export class EscPos {
  constructor() { this.bytes = []; this.largura = 1; }

  raw(...b) { this.bytes.push(...b.flat()); return this; }

  /** ESC @ + desliga modo chinês (FS .) + CodePage 16 (WPC1252). Sempre chamar primeiro. */
  init() { return this.raw(ESC, 0x40, FS, 0x2e, ESC, 0x74, 16); }

  /** 0 = esquerda, 1 = centro, 2 = direita */
  align(n) { return this.raw(ESC, 0x61, n); }

  bold(on) { return this.raw(ESC, 0x45, on ? 1 : 0); }

  underline(on) { return this.raw(ESC, 0x2d, on ? 1 : 0); }

  /** Multiplicador de largura e altura, de 1 a 8. */
  size(largura = 1, altura = 1) {
    const w = Math.min(8, Math.max(1, largura)) - 1;
    const h = Math.min(8, Math.max(1, altura)) - 1;
    this.largura = w + 1;
    return this.raw(GS, 0x21, (w << 4) | h);
  }

  /** Texto cru (sem quebra automática). */
  text(t) { return this.raw(encodeCp1252(t)); }

  /** Texto com quebra automática conforme o tamanho atual da fonte. */
  paragraph(t) {
    const cols = Math.floor(COLUNAS / this.largura);
    return this.text(quebrarLinhas(t, cols).join("\n") + "\n");
  }

  line(t = "") { return this.text(t + "\n"); }

  separator(ch = "-") { return this.line(ch.repeat(Math.floor(COLUNAS / this.largura))); }

  feed(n = 1) { return this.raw(ESC, 0x64, Math.min(255, n)); }

  /** QR Code nativo (GS ( k). tamanho do módulo 1–16; correção L/M/Q/H. */
  qr(dados, modulo = 6, correcao = "M") {
    const ec = { L: 48, M: 49, Q: 50, H: 51 }[correcao] ?? 49;
    const d = encodeCp1252(dados);
    const len = d.length + 3;
    return this.raw(
      GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,              // modelo 2
      GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, Math.min(16, Math.max(1, modulo)),
      GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, ec,
      GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, 0x30, d, // armazena
      GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,                    // imprime
    );
  }

  /** Código de barras CODE128 (GS k, função B). */
  barcode128(dados, altura = 80) {
    const d = [0x7b, 0x42, ...encodeCp1252(dados)]; // "{B" = code set B
    return this.raw(
      GS, 0x68, altura,      // altura
      GS, 0x77, 2,           // largura do módulo
      GS, 0x48, 2,           // texto legível abaixo
      GS, 0x6b, 73, d.length, d,
    );
  }

  /**
   * Imagem raster (GS v 0). `pixels` = Uint8Array com 1 (preto) / 0 (branco),
   * linha a linha, `largura` × `altura`.
   */
  raster(pixels, largura, altura) {
    const bpl = Math.ceil(largura / 8);
    const dados = new Array(bpl * altura).fill(0);
    for (let y = 0; y < altura; y++) {
      for (let x = 0; x < largura; x++) {
        if (pixels[y * largura + x]) dados[y * bpl + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    return this.raw(GS, 0x76, 0x30, 0x00, bpl & 0xff, bpl >> 8, altura & 0xff, altura >> 8, dados);
  }

  build() { return Uint8Array.from(this.bytes); }
}

/**
 * Converte luminância (0–255, tons de cinza) em 1 bit com Floyd–Steinberg.
 * Retorna Uint8Array com 1 = preto.
 */
export function ditherFloydSteinberg(cinza, largura, altura, limiar = 128) {
  const buf = Float32Array.from(cinza);
  const out = new Uint8Array(largura * altura);
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const i = y * largura + x;
      const velho = buf[i];
      const novo = velho < limiar ? 0 : 255;
      out[i] = novo === 0 ? 1 : 0;
      const erro = velho - novo;
      if (x + 1 < largura) buf[i + 1] += (erro * 7) / 16;
      if (y + 1 < altura) {
        if (x > 0) buf[i + largura - 1] += (erro * 3) / 16;
        buf[i + largura] += (erro * 5) / 16;
        if (x + 1 < largura) buf[i + largura + 1] += erro / 16;
      }
    }
  }
  return out;
}
