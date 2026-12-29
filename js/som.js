// som.js — som do alarme de pedido novo. O navegador só libera som depois de um toque na página:
// enquanto isso, `liberado()` é false e a tela precisa avisar (senão o pedido chega em silêncio).
let ctx = null;

const BIPES = [880, 1320, 880, 1320, 880, 1320]; // agudo e alternado, para ouvir com liquidificador ligado
const PASSO = 0.28;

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
  BIPES.forEach((freq, i) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t = t0 + i * PASSO;
    o.type = "square";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.8, t + 0.01);
    g.gain.setValueAtTime(0.8, t + PASSO - 0.06);
    g.gain.linearRampToValueAtTime(0, t + PASSO - 0.03);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + PASSO);
  });
  return true;
}
