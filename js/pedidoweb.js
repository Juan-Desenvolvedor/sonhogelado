// pedidoweb.js — pedido feito pelo cliente no cardápio digital (puro, testável).
// O cliente monta o pedido em pedir.html, que gera uma mensagem de WhatsApp para a loja
// com um link "#importar=…". O app da loja abre esse link e RECALCULA os preços pelo
// próprio cardápio: o que vem do cliente nunca define o valor cobrado.
import { brl, subtotalItem, calcularTotais, PAGAMENTOS } from "./pedido.js";

const VERSAO = 1;
const MAX_ITENS = 30;
const MAX_TEXTO = 200;

// ---------- base64url com UTF-8 ----------
function paraBase64Url(texto) {
  const bytes = new TextEncoder().encode(texto);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function deBase64Url(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const txt = (v, max = MAX_TEXTO) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Pedido do cliente → texto curto para ir no link. */
export function codificar(p) {
  const dados = {
    v: VERSAO,
    c: { n: p.cliente.nome, t: p.cliente.telefone, e: p.cliente.endereco, b: p.cliente.bairro, r: p.cliente.referencia },
    en: p.entrega ? 1 : 0,
    pg: p.pagamento,
    tr: p.trocoPara || "",
    o: p.obs || "",
    i: p.itens.map((i) => ({
      t: i.tamanhoId, n: i.nome, p: i.preco, q: i.qtd,
      c: i.complementos, a: i.adicionais.map((a) => [a.nome, a.preco]), o: i.obs || "",
    })),
  };
  return paraBase64Url(JSON.stringify(dados));
}

/**
 * Texto do link → pedido "cru" (ainda com os preços que o cliente viu).
 * Valida formato e limita tamanhos; lança erro se o link estiver quebrado.
 */
export function decodificar(codigo) {
  let d;
  try { d = JSON.parse(deBase64Url(String(codigo))); } catch { throw new Error("Link de pedido inválido ou incompleto."); }
  if (!d || d.v !== VERSAO || !Array.isArray(d.i)) throw new Error("Link de pedido inválido ou incompleto.");
  const c = d.c || {};
  return {
    origem: "whatsapp",
    entrega: !!d.en,
    pagamento: Object.hasOwn(PAGAMENTOS, d.pg) && d.pg !== "pago" ? d.pg : "pix",
    trocoPara: String(numero(d.tr) || ""),
    obs: txt(d.o),
    cliente: {
      nome: txt(c.n, 80), telefone: txt(c.t, 30), endereco: txt(c.e), bairro: txt(c.b, 80), referencia: txt(c.r),
    },
    itens: d.i.slice(0, MAX_ITENS).map((i) => ({
      tamanhoId: txt(i.t, 40), nome: txt(i.n, 80), preco: numero(i.p),
      qtd: Math.min(50, Math.max(1, Math.round(numero(i.q)) || 1)),
      complementos: (Array.isArray(i.c) ? i.c : []).slice(0, 20).map((x) => txt(x, 60)).filter(Boolean),
      adicionais: (Array.isArray(i.a) ? i.a : []).slice(0, 20)
        .map((a) => ({ nome: txt(Array.isArray(a) ? a[0] : "", 60), preco: numero(Array.isArray(a) ? a[1] : 0) }))
        .filter((a) => a.nome),
      obs: txt(i.o),
    })),
  };
}

/**
 * Refaz os preços com o cardápio da loja. Devolve { pedido, avisos }.
 * Itens que não existem mais no cardápio mantêm o preço do cliente e geram aviso.
 */
export function reprecificar(cru, cardapio) {
  const avisos = [];
  const itens = cru.itens.map((i) => {
    const tam = cardapio.tamanhos.find((t) => t.id === i.tamanhoId)
      || cardapio.tamanhos.find((t) => t.nome.toLowerCase() === i.nome.toLowerCase());
    let preco = i.preco;
    let nome = i.nome;
    if (tam) {
      if (Math.abs(numero(tam.preco) - i.preco) > 0.001) {
        avisos.push(`${tam.nome}: preço ajustado de ${brl(i.preco)} para ${brl(numero(tam.preco))}.`);
      }
      preco = numero(tam.preco);
      nome = tam.nome;
      if (tam.gratis >= 0 && i.complementos.length > tam.gratis) {
        avisos.push(`${tam.nome}: o cliente escolheu ${i.complementos.length} complementos (o copo leva ${tam.gratis}).`);
      }
    } else {
      avisos.push(`"${i.nome}" não está no cardápio. Confira o preço (${brl(i.preco)}).`);
    }
    const adicionais = i.adicionais.map((a) => {
      const real = cardapio.adicionais.find((x) => x.nome.toLowerCase() === a.nome.toLowerCase());
      if (!real) {
        avisos.push(`Adicional "${a.nome}" não está no cardápio. Confira o preço (${brl(a.preco)}).`);
        return a;
      }
      if (Math.abs(numero(real.preco) - a.preco) > 0.001) {
        avisos.push(`${real.nome}: preço ajustado de ${brl(a.preco)} para ${brl(numero(real.preco))}.`);
      }
      return { nome: real.nome, preco: numero(real.preco) };
    });
    const faltando = i.complementos.filter((c) => !cardapio.complementos.some((x) => x.toLowerCase() === c.toLowerCase()));
    if (faltando.length) avisos.push(`Complemento fora do cardápio: ${faltando.join(", ")}.`);
    return { ...i, nome, preco, adicionais };
  });
  return { pedido: { ...cru, itens }, avisos: [...new Set(avisos)] };
}

/** Mensagem que o cliente manda para a loja (legível + link para abrir no app). */
export function mensagemParaLoja(p, loja, linkApp) {
  const t = calcularTotais({ ...p, taxaEntrega: p.entrega ? loja.taxaEntrega : 0 });
  const l = [`*Novo pedido — ${loja.nome}*`, ""];
  if (p.cliente.nome) l.push(`*Nome:* ${p.cliente.nome}`);
  if (p.cliente.telefone) l.push(`*WhatsApp:* ${p.cliente.telefone}`);
  if (p.entrega) {
    l.push(`*Entrega:* ${p.cliente.endereco}${p.cliente.bairro ? ", " + p.cliente.bairro : ""}`);
    if (p.cliente.referencia) l.push(`*Referência:* ${p.cliente.referencia}`);
  } else {
    l.push("*Retirada no local*");
  }
  l.push("");
  for (const i of p.itens) {
    l.push(`• ${i.qtd}x ${i.nome} — ${brl(subtotalItem(i))}`);
    if (i.complementos.length) l.push(`   ${i.complementos.join(", ")}`);
    for (const a of i.adicionais) l.push(`   + ${a.nome}`);
    if (i.obs) l.push(`   Obs: ${i.obs}`);
  }
  l.push("");
  if (p.entrega) l.push(`Taxa de entrega: ${brl(t.taxa)}`);
  l.push(`*Total: ${brl(t.total)}*`);
  let pg = `Pagamento: ${PAGAMENTOS[p.pagamento] || p.pagamento}`;
  if (p.pagamento === "dinheiro" && t.trocoPara) pg += ` (troco para ${brl(t.trocoPara)})`;
  l.push(pg);
  if (p.obs) l.push(`Obs: ${p.obs}`);
  l.push("", "Para a loja abrir no app:", linkApp);
  return l.join("\n");
}

/** Número de WhatsApp da loja no formato do wa.me (55 + DDD + número). */
export function numeroWhatsApp(telefone) {
  let d = String(telefone || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d;
}

/** Valida o cardápio público (cardapio.json) e completa campos que faltarem. */
export function normalizarCardapioPublico(c) {
  if (!c || !Array.isArray(c.tamanhos) || !c.tamanhos.length) throw new Error("Cardápio sem tamanhos.");
  return {
    loja: {
      nome: txt(c.loja?.nome, 60) || "Loja",
      whatsapp: numeroWhatsApp(c.loja?.whatsapp),
      taxaEntrega: numero(c.loja?.taxaEntrega),
      aviso: txt(c.loja?.aviso, 200),
      aberto: c.loja?.aberto !== false,
    },
    tamanhos: c.tamanhos.map((t) => ({
      id: txt(t.id, 40), nome: txt(t.nome, 60), preco: numero(t.preco), gratis: Math.max(0, Math.round(numero(t.gratis))),
    })).filter((t) => t.id && t.nome),
    complementos: (c.complementos || []).map((x) => txt(x, 60)).filter(Boolean),
    adicionais: (c.adicionais || []).map((a) => ({ nome: txt(a.nome, 60), preco: numero(a.preco) })).filter((a) => a.nome),
  };
}
