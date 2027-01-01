// som.js — som do alarme de pedido novo. O navegador só libera som depois de um toque na página:
// enquanto isso, `liberado()` é false e a tela precisa avisar (senão o pedido chega em silêncio).
let ctx = null;

// Toque próprio (escolhido pela loja): diferente do alarme do Gestor do iFood, que roda no mesmo PC.
const FRASE = [[0, 1175], [0.12, 1175], [0.24, 1760], [0.42, 1480], [0.54, 1760]]; // [início em s, frequência]
const REPETIR = [0, 0.95, 1.9]; // início de cada repetição da frase
const TIMBRE = [[1, 1, 0.48], [2, 0.5, 0.288], [3.9, 0.5, 0.096]]; // [múltiplo da nota, volume, duração em s]
// satura a soma das notas: fica alto (para ouvir com liquidificador ligado) sem estourar
const CURVA = Float32Array.from({ length: 2049 }, (_, i) => 0.9 * Math.tanh(3 * (i / 1024 - 1)));

export const liberado = () => ctx?.state === "running";

/** Prepara o som ao abrir o app. aoMudar() a cada vez que ele é liberado ou bloqueado. */
export function prepararSom(aoMudar) {
  const Contexto = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Contexto) return;
  ctx = new Contexto();
  ctx.onstatechange = aoMudar;
  // no celular quem libera é o fim do toque (pointerup/click), não o começo
  for (const ev of ["pointerdown", "pointerup", "click", "keydown"]) {
    document.addEventListener(ev, () => { if (!liberado()) ctx.resume().catch(() => {}); }, { passive: true, capture: true });
  }
}

/** Toca o alarme. Retorna false se o navegador ainda está bloqueando o som. */
export async function tocarBipes() {
  if (!ctx) return false;
  if (!liberado()) {
    // resume() pode ficar pendente até o próximo toque: não espera por ele
    await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => { setTimeout(r, 300); })]);
    if (!liberado()) return false;
  }
  const t0 = ctx.currentTime + 0.05;
  const entrada = ctx.createGain();
  const saida = ctx.createWaveShaper();
  entrada.gain.value = 0.9;
  saida.curve = CURVA;
  saida.oversample = "4x";
  entrada.connect(saida).connect(ctx.destination);
  for (const r of REPETIR) for (const [inicio, freq] of FRASE) for (const [mult, volume, dura] of TIMBRE) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t = t0 + r + inicio;
    o.frequency.value = freq * mult;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + dura);
    o.connect(g).connect(entrada);
    o.start(t);
    o.stop(t + dura + 0.03);
  }
  return true;
}
