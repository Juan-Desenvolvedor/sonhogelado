// ui.js — utilitários de interface do app da loja (criar elementos, avisos, log).

export const $ = (id) => document.getElementById(id);

/** Cria elemento com segurança (texto sempre via textContent/append, nunca innerHTML). */
export function h(tag, props = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const f of filhos.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}

/** Ícone SVG do sprite do index.html. */
export function icone(id) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

/** Número digitado pelo usuário (aceita vírgula); 0 se inválido. */
export const num = (v) => {
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

let toastTimer;
export function toast(msg, erro = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (erro ? " erro" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, erro ? 4500 : 2500);
}

export function log(msg, erro = false) {
  const li = h("li", { class: erro ? "erro" : "" }, `${new Date().toLocaleTimeString("pt-BR")} ${msg}`);
  $("log").prepend(li);
  while ($("log").children.length > 60) $("log").lastChild.remove();
}

/** Grupo de botões de escolha única; devolve a função que marca um valor. */
export function segmento(id, aoMudar) {
  const el = $(id);
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    el.querySelectorAll("button").forEach((x) => x.classList.toggle("sel", x === b));
    aoMudar(b.dataset.v);
  });
  return (v) => el.querySelectorAll("button").forEach((x) => x.classList.toggle("sel", x.dataset.v === v));
}

export async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); toast("Mensagem copiada."); }
  catch { toast("Não consegui copiar.", true); }
}
