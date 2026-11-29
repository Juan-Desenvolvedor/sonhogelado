// app.js — liga a interface ao Bluetooth e ao gerador ESC/POS.
import { EscPos, ditherFloydSteinberg, LARGURA_PONTOS } from "./escpos.js";
import { Impressora } from "./ble.js";
import * as modelos from "./modelos.js";

const $ = (id) => document.getElementById(id);
const imp = new Impressora();
let imagemCarregada = null; // HTMLImageElement
let rasterAtual = null;     // { pixels, largura, altura }

// ---------- log e status ----------
function log(msg, erro = false) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString("pt-BR")} ${msg}`;
  if (erro) li.className = "erro";
  $("log").prepend(li);
}

function status(texto, classe) {
  const s = $("status");
  s.textContent = texto;
  s.className = `status ${classe}`;
}

function atualizarBotoes() {
  const ok = imp.conectada;
  $("btnDesconectar").disabled = !ok;
  $("btnConectar").textContent = ok ? "Trocar impressora" : "Conectar impressora";
  $("btnImg").disabled = !rasterAtual;
}

imp.addEventListener("log", (e) => log(e.detail));
imp.addEventListener("conectada", () => {
  status(imp.device.name || "Conectada", "on");
  const ul = $("uuids");
  ul.replaceChildren();
  for (const d of imp.descobertos) {
    const li = document.createElement("li");
    li.textContent = `${d.servico} → ${d.caracteristica} [${d.props}]`;
    ul.append(li);
  }
  atualizarBotoes();
});
imp.addEventListener("desconectada", () => {
  status("Desconectada", "off");
  log("Impressora desconectou.", true);
  atualizarBotoes();
});
imp.addEventListener("progresso", (e) => {
  $("progresso").max = e.detail.total;
  $("progresso").value = e.detail.enviados;
});

// ---------- impressão ----------
async function imprimir(bytes) {
  try {
    if (!imp.conectada) {
      if (imp.device) await imp.conectar();
      else await imp.escolher();
    }
    imp.chunk = Number($("chunk").value) || 100;
    imp.atraso = Number($("atraso").value) || 0;
    status("Imprimindo…", "busy");
    await imp.enviar(bytes);
    status(imp.device.name || "Conectada", "on");
  } catch (e) {
    log(e.message || String(e), true);
    status(imp.conectada ? "Conectada" : "Desconectada", imp.conectada ? "on" : "off");
  }
}

// ---------- conexão ----------
$("btnConectar").addEventListener("click", async () => {
  try {
    status("Procurando…", "busy");
    await imp.escolher();
  } catch (e) {
    if (e.name !== "NotFoundError") log(e.message, true); // NotFoundError = usuário cancelou
    status(imp.conectada ? "Conectada" : "Desconectada", imp.conectada ? "on" : "off");
  }
});
$("btnDesconectar").addEventListener("click", () => imp.desconectar());

// ---------- testes rápidos ----------
const testes = {
  acentos: () => modelos.testeAcentos(),
  recibo: () => modelos.reciboExemplo(),
  qr: () => modelos.testeQr(),
  barras: () => modelos.testeBarras(),
  regua: () => modelos.testeRegua(),
  avancar: () => new EscPos().feed(4).build(),
};
document.querySelectorAll("[data-teste]").forEach((b) =>
  b.addEventListener("click", () => imprimir(testes[b.dataset.teste]())),
);

// ---------- texto livre ----------
$("btnTexto").addEventListener("click", () => {
  const t = $("texto").value.trim();
  if (!t) return log("Digite algum texto.", true);
  const grande = $("duplo").checked;
  const p = new EscPos().init()
    .align(Number($("alinhar").value))
    .bold($("negrito").checked)
    .size(grande ? 2 : 1, grande ? 2 : 1)
    .paragraph(t)
    .size(1, 1).bold(false).align(0)
    .feed(3);
  imprimir(p.build());
});

// ---------- QR ----------
$("btnQr").addEventListener("click", () => {
  const d = $("qrDados").value.trim();
  if (!d) return log("Digite o conteúdo do QR.", true);
  imprimir(new EscPos().init().align(1).qr(d, Number($("qrTam").value)).feed(3).build());
});

// ---------- imagem ----------
function processarImagem() {
  if (!imagemCarregada) return;
  const largura = Math.min(LARGURA_PONTOS, imagemCarregada.naturalWidth);
  const altura = Math.round((imagemCarregada.naturalHeight * largura) / imagemCarregada.naturalWidth);
  const cv = $("previa");
  cv.hidden = false;
  cv.width = largura;
  cv.height = altura;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, largura, altura); // fundo branco para PNG transparente
  ctx.drawImage(imagemCarregada, 0, 0, largura, altura);
  const { data } = ctx.getImageData(0, 0, largura, altura);
  const cinza = new Uint8ClampedArray(largura * altura);
  for (let i = 0; i < cinza.length; i++) {
    cinza[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  const pixels = ditherFloydSteinberg(cinza, largura, altura, Number($("imgLimiar").value));
  // mostra a prévia exatamente como vai sair
  const out = ctx.createImageData(largura, altura);
  for (let i = 0; i < pixels.length; i++) {
    const v = pixels[i] ? 0 : 255;
    out.data.set([v, v, v, 255], i * 4);
  }
  ctx.putImageData(out, 0, 0);
  rasterAtual = { pixels, largura, altura };
  atualizarBotoes();
}

$("imgArquivo").addEventListener("change", (e) => {
  const arq = e.target.files?.[0];
  if (!arq) return;
  const img = new Image();
  img.onload = () => { imagemCarregada = img; processarImagem(); URL.revokeObjectURL(img.src); };
  img.onerror = () => log("Não consegui abrir essa imagem.", true);
  img.src = URL.createObjectURL(arq);
});
$("imgLimiar").addEventListener("input", processarImagem);
$("btnImg").addEventListener("click", () => {
  if (!rasterAtual) return;
  const { pixels, largura, altura } = rasterAtual;
  // imagens altas vão em faixas de 255 linhas para não estourar o buffer da impressora
  const p = new EscPos().init().align(1);
  for (let y = 0; y < altura; y += 255) {
    const h = Math.min(255, altura - y);
    p.raster(pixels.subarray(y * largura, (y + h) * largura), largura, h);
  }
  imprimir(p.feed(3).build());
});

// ---------- inicialização ----------
if (!Impressora.suportado()) {
  $("aviso").hidden = false;
  $("btnConectar").disabled = true;
}
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
log("Pronto. Toque em Conectar impressora.");
