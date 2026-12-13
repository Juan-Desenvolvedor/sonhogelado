// logo.js — logo da loja para a impressora (1 bit, com pontilhado) e leitura de imagem enviada.
import { ditherFloydSteinberg, LARGURA_PONTOS } from "./escpos.js";

const LARGURA_MAX = 320;

export function carregarImagem(src) {
  return new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => falha(new Error("Não consegui abrir a imagem."));
    img.src = src;
  });
}

/**
 * Converte a imagem em pontos pretos e brancos para a impressora e desenha a prévia no canvas.
 * Devolve { pixels, largura, altura }.
 */
export async function rasterizarLogo(src, canvas) {
  const img = await carregarImagem(src);
  const largura = Math.min(LARGURA_MAX, LARGURA_PONTOS, img.naturalWidth);
  const altura = Math.round((img.naturalHeight * largura) / img.naturalWidth);
  canvas.width = largura; canvas.height = altura;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, largura, altura);
  ctx.drawImage(img, 0, 0, largura, altura);
  const { data } = ctx.getImageData(0, 0, largura, altura);
  const cinza = new Uint8ClampedArray(largura * altura);
  for (let i = 0; i < cinza.length; i++) {
    cinza[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  const pixels = ditherFloydSteinberg(cinza, largura, altura);
  const out = ctx.createImageData(largura, altura);
  for (let i = 0; i < pixels.length; i++) { const v = pixels[i] ? 0 : 255; out.data.set([v, v, v, 255], i * 4); }
  ctx.putImageData(out, 0, 0);
  return { pixels, largura, altura };
}

/** Reduz a imagem enviada para no máximo 320 px e guarda como dataURL. */
export async function lerLogoArquivo(arq) {
  const url = URL.createObjectURL(arq);
  try {
    const img = await carregarImagem(url);
    const largura = Math.min(LARGURA_MAX, img.naturalWidth);
    const altura = Math.round((img.naturalHeight * largura) / img.naturalWidth);
    const cv = document.createElement("canvas");
    cv.width = largura; cv.height = altura;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    return cv.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
