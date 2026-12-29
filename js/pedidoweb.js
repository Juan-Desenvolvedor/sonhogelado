// pedidoweb.js — pedido feito pelo cliente no cardápio digital (puro, testável).
// O cliente monta o pedido no cardápio (index.html da raiz), que gera uma mensagem de WhatsApp (só texto) para
// a loja. O app da loja lê essa mensagem (compartilhar/colar) com `lerMensagem` e RECALCULA
// os preços pelo próprio cardápio: o que vem do cliente nunca define o valor cobrado.
// `codificar`/`decodificar` ficam para links #importar antigos.
import { brl, subtotalItem, calcularTotais, PAGAMENTOS, EXTRAS, limiteExtra, contarExtra, extrasDoItem } from "./pedido.js";
import { crc16 } from "./pix.js";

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
const nomes = (v) => (Array.isArray(v) ? v : []).slice(0, 20).map((x) => txt(x, 60)).filter(Boolean);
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
      ...(i.frutas?.length ? { f: i.frutas } : {}), ...(i.caldas?.length ? { k: i.caldas } : {}),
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
      complementos: nomes(i.c), frutas: nomes(i.f), caldas: nomes(i.k),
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
    const tam = cardapio.tamanhos.find((t) => i.tamanhoId && t.id === i.tamanhoId)
      || cardapio.tamanhos.find((t) => semAcento(t.nome) === semAcento(i.nome));
    let preco = i.preco;
    let nome = i.nome;
    if (tam) {
      if (i.preco != null && Math.abs(numero(tam.preco) - i.preco) > 0.001) {
        avisos.push(`${tam.nome}: preço ajustado de ${brl(i.preco)} para ${brl(numero(tam.preco))}.`);
      }
      preco = numero(tam.preco);
      nome = tam.nome;
      if (tam.gratis >= 0 && i.complementos.length > tam.gratis) {
        avisos.push(`${tam.nome}: o cliente escolheu ${i.complementos.length} complementos (o copo leva ${tam.gratis}).`);
      }
      for (const x of EXTRAS) {
        const n = (i[x.campo] || []).length;
        if (n > limiteExtra(tam, x)) avisos.push(`${tam.nome}: o cliente escolheu ${contarExtra(x, n)} (o copo leva ${limiteExtra(tam, x)}).`);
      }
    } else {
      avisos.push(`"${i.nome}" não está no cardápio. Confira o preço${i.preco != null ? ` (${brl(i.preco)})` : ""}.`);
      preco = numero(i.preco);
    }
    const adicionais = i.adicionais.map((a) => {
      const real = cardapio.adicionais.find((x) => semAcento(x.nome) === semAcento(a.nome));
      if (!real) {
        avisos.push(`Adicional "${a.nome}" não está no cardápio. Confira o preço.`);
        return { nome: a.nome, preco: numero(a.preco) };
      }
      if (a.preco != null && Math.abs(numero(real.preco) - a.preco) > 0.001) {
        avisos.push(`${real.nome}: preço ajustado de ${brl(a.preco)} para ${brl(numero(real.preco))}.`);
      }
      return { nome: real.nome, preco: numero(real.preco) };
    });
    const faltando = i.complementos.filter((c) => !cardapio.complementos.some((x) => semAcento(x) === semAcento(c)));
    if (faltando.length) avisos.push(`Complemento fora do cardápio: ${faltando.join(", ")}.`);
    for (const x of EXTRAS) {
      const fora = (i[x.campo] || []).filter((c) => !(cardapio[x.campo] || []).some((y) => semAcento(y) === semAcento(c)));
      if (fora.length) avisos.push(`${x.um[0].toUpperCase() + x.um.slice(1)} fora do cardápio: ${fora.join(", ")}.`);
    }
    return { ...i, nome, preco, adicionais };
  });
  return { pedido: { ...cru, itens }, avisos: [...new Set(avisos)] };
}

/**
 * Mensagem que o cliente manda para a loja: texto legível com rótulos fixos (o app
 * consegue ler de volta com `lerMensagem`) e, no fim, o link curto para a loja abrir
 * o pedido com um toque.
 */
export function mensagemParaLoja(p, loja, linkLoja = "") {
  const t = calcularTotais({ ...p, taxaEntrega: p.entrega ? loja.taxaEntrega : 0 });
  const l = [`*Pedido — ${loja.nome}*`, ""];
  if (p.cliente.nome) l.push(`*Nome:* ${p.cliente.nome}`);
  if (p.cliente.telefone) l.push(`*WhatsApp:* ${p.cliente.telefone}`);
  if (p.entrega) {
    l.push(`*Endereço:* ${p.cliente.endereco}`);
    if (p.cliente.bairro) l.push(`*Bairro:* ${p.cliente.bairro}`);
    if (p.cliente.referencia) l.push(`*Referência:* ${p.cliente.referencia}`);
  } else {
    l.push("*Retirada no local*");
  }
  l.push("");
  for (const i of p.itens) {
    l.push(`• ${i.qtd}x ${i.nome} — ${brl(subtotalItem(i))}`);
    if (i.complementos.length) l.push(`   Complementos: ${i.complementos.join(", ")}`);
    for (const x of extrasDoItem(i)) l.push(`   ${x.titulo}: ${x.nomes.join(", ")}`);
    if (i.adicionais.length) l.push(`   Adicionais: ${i.adicionais.map((a) => a.nome).join(", ")}`);
    if (i.obs) l.push(`   Obs. do copo: ${i.obs}`);
  }
  l.push("");
  if (p.entrega) l.push(`Taxa de entrega: ${brl(t.taxa)}`);
  l.push(`*Total: ${brl(t.total)}*`);
  let pg = `*Pagamento:* ${PAGAMENTOS[p.pagamento] || p.pagamento}`;
  if (p.pagamento === "dinheiro" && t.trocoPara) pg += ` (troco para ${brl(t.trocoPara)})`;
  l.push(pg);
  if (p.obs) l.push(`*Observação:* ${p.obs}`);
  if (linkLoja) l.push("", `Pedido para a loja: ${linkLoja}`);
  return l.join("\n");
}

/** Tira a formatação do WhatsApp (*negrito*, _itálico_, ~riscado~) e espaços sobrando. */
function limparLinha(s) {
  return s.replace(/[*_~`‎‏]/g, "").replace(/\s+/g, " ").trim();
}

export const semAcento = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Lê de volta a mensagem do cardápio digital (colada ou compartilhada do WhatsApp).
 * Tolera formatação removida, recuo perdido e linhas extras (encaminhada, data/hora).
 * Os preços NÃO vêm da mensagem: ficam nulos e são definidos por `reprecificar`.
 */
export function lerMensagem(texto) {
  const linhas = String(texto || "").split(/\r?\n/).map(limparLinha).filter(Boolean);
  const p = {
    origem: "whatsapp", entrega: true, pagamento: "pix", trocoPara: "", obs: "",
    cliente: { nome: "", telefone: "", endereco: "", bairro: "", referencia: "" },
    itens: [],
  };
  const campo = (linha, rotulo) => {
    const m = linha.match(new RegExp("^" + rotulo + "\\s*:\\s*(.*)$", "i"));
    return m ? m[1].trim() : null;
  };
  let atual = null;
  for (const linha of linhas) {
    let v;
    const item = linha.match(/^[•·\-]?\s*(\d{1,2})\s*x\s+(.+?)(?:\s+[—–-]\s+R\$\s*[\d.,]+)?$/i);
    if (item && !/^(taxa|total)/i.test(item[2])) {
      atual = {
        tamanhoId: "", nome: item[2].trim(), preco: null, qtd: Math.min(50, Math.max(1, Number(item[1]))),
        complementos: [], frutas: [], caldas: [], adicionais: [], obs: "",
      };
      p.itens.push(atual);
    } else if ((v = campo(linha, "complementos")) !== null && atual) {
      atual.complementos = v.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
    } else if ((v = campo(linha, "frutas")) !== null && atual) {
      atual.frutas = nomes(v.split(","));
    } else if ((v = campo(linha, "caldas")) !== null && atual) {
      atual.caldas = nomes(v.split(","));
    } else if ((v = campo(linha, "adicionais")) !== null && atual) {
      atual.adicionais = v.split(",").map((x) => ({ nome: x.trim(), preco: null })).filter((a) => a.nome).slice(0, 20);
    } else if ((v = campo(linha, "obs\\.? do copo")) !== null && atual) {
      atual.obs = txt(v);
    } else if ((v = campo(linha, "nome")) !== null) p.cliente.nome = txt(v, 80);
    else if ((v = campo(linha, "whatsapp")) !== null) p.cliente.telefone = txt(v, 30);
    else if ((v = campo(linha, "endere[cç]o")) !== null) { p.cliente.endereco = txt(v); p.entrega = true; }
    else if ((v = campo(linha, "bairro")) !== null) p.cliente.bairro = txt(v, 80);
    else if ((v = campo(linha, "refer[eê]ncia")) !== null) p.cliente.referencia = txt(v);
    else if ((v = campo(linha, "observa[cç][aã]o")) !== null) p.obs = txt(v);
    else if ((v = campo(linha, "pagamento")) !== null) {
      const s = semAcento(v);
      p.pagamento = s.startsWith("dinheiro") ? "dinheiro" : s.startsWith("cart") ? "cartao" : "pix";
      const troco = v.match(/troco para R\$\s*([\d.]*\d(?:,\d{1,2})?)/i);
      if (troco) p.trocoPara = String(Number(troco[1].replace(/\./g, "").replace(",", ".")));
    } else if (/^retirada no local$/i.test(linha)) {
      p.entrega = false;
    }
  }
  if (!p.itens.length) throw new Error("Não encontrei nenhum açaí nessa mensagem. Copie a mensagem inteira do pedido.");
  if (p.itens.length > MAX_ITENS) p.itens.length = MAX_ITENS;
  return p;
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
      pedidosOnline: c.loja?.pedidosOnline !== false,
      pix: c.loja?.pix?.chave ? {
        chave: txt(c.loja.pix.chave, 77), nome: txt(c.loja.pix.nome, 25) || "LOJA", cidade: txt(c.loja.pix.cidade, 15) || "BRASIL",
      } : null,
    },
    tamanhos: c.tamanhos.map((t) => ({
      id: txt(t.id, 40), nome: txt(t.nome, 60), preco: numero(t.preco), gratis: Math.max(0, Math.round(numero(t.gratis))),
      ...Object.fromEntries(EXTRAS.map((x) => [x.limite, Math.max(0, Math.round(numero(limiteExtra(t, x))))])),
    })).filter((t) => t.id && t.nome),
    complementos: (c.complementos || []).map((x) => txt(x, 60)).filter(Boolean),
    frutas: nomes(c.frutas),
    caldas: nomes(c.caldas),
    adicionais: (c.adicionais || []).map((a) => ({ nome: txt(a.nome, 60), preco: numero(a.preco) })).filter((a) => a.nome),
  };
}

// ======================================================================
// Link curto e "à prova de WhatsApp" para a loja abrir o pedido com um toque.
// Formato: …/loja/#p=<base62>-<CRC16>
//  - base62 (só letras e números): o WhatsApp não tem como aplicar *negrito*,
//    _itálico_ ou ~riscado~ no meio do código;
//  - JSON comprimido (deflate-raw) para o link ficar curto;
//  - CRC16 no final: se o link chegar cortado ou alterado, o app avisa.
// ======================================================================

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function bytesParaBase62(bytes) {
  // prefixo 0x01 preserva zeros à esquerda
  let n = 1n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) { s = B62[Number(n % 62n)] + s; n /= 62n; }
  return s;
}

function base62ParaBytes(s) {
  let n = 0n;
  for (const ch of s) {
    const v = B62.indexOf(ch);
    if (v < 0) throw new Error("caractere inválido");
    n = n * 62n + BigInt(v);
  }
  const out = [];
  while (n > 1n) { out.unshift(Number(n & 0xffn)); n >>= 8n; }
  if (n !== 1n) throw new Error("prefixo inválido");
  return Uint8Array.from(out);
}

async function transformar(bytes, stream) {
  const resp = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await resp.arrayBuffer());
}

/** Pedido → código do link (assíncrono por causa da compressão). */
export async function codigoLink(p) {
  const json = new TextEncoder().encode(deBase64UrlParaTexto(codificar(p)));
  const comprimido = await transformar(json, new CompressionStream("deflate-raw"));
  const dados = bytesParaBase62(comprimido);
  return `${dados}-${crc16(dados)}`;
}

/** Código do link → pedido cru (mesmo formato de `decodificar`). */
export async function lerCodigoLink(codigo) {
  const m = String(codigo).match(/^([0-9A-Za-z]+)-([0-9A-F]{4})$/);
  if (!m || crc16(m[1]) !== m[2]) {
    throw new Error("O link do pedido chegou incompleto. Use Colar pedido do WhatsApp com a mensagem inteira.");
  }
  let texto;
  try {
    const bytes = await transformar(base62ParaBytes(m[1]), new DecompressionStream("deflate-raw"));
    texto = new TextDecoder().decode(bytes);
  } catch {
    throw new Error("O link do pedido está danificado. Use Colar pedido do WhatsApp.");
  }
  return decodificar(paraBase64UrlDeTexto(texto));
}

/** Acha o link do pedido dentro de um texto (mensagem colada/compartilhada). */
export function acharCodigoLink(texto) {
  const m = String(texto || "").match(/#p=([0-9A-Za-z]+-[0-9A-F]{4})/);
  return m ? m[1] : null;
}

// reaproveita o JSON compacto de `codificar` sem o base64 intermediário
function deBase64UrlParaTexto(s) { return deBase64Url(s); }
function paraBase64UrlDeTexto(t) { return paraBase64Url(t); }

/**
 * Valida e limita um pedido vindo da nuvem (Firestore), no formato completo
 * (cliente{...}, itens[{tamanhoId, nome, preco, qtd, complementos, frutas, caldas, adicionais[{nome, preco}], obs}]).
 * Mesmo cuidado do link: nada do cliente é confiável; os preços são refeitos por `reprecificar`.
 */
export function sanitizarPedidoCliente(d) {
  if (!d || typeof d !== "object" || !Array.isArray(d.itens) || !d.itens.length) {
    throw new Error("Pedido online inválido.");
  }
  const c = d.cliente && typeof d.cliente === "object" ? d.cliente : {};
  return {
    origem: "site",
    entrega: !!d.entrega,
    pagamento: Object.hasOwn(PAGAMENTOS, d.pagamento) && d.pagamento !== "pago" ? d.pagamento : "pix",
    trocoPara: String(numero(d.trocoPara) || ""),
    obs: txt(d.obs),
    cliente: {
      nome: txt(c.nome, 80), telefone: txt(c.telefone, 30), endereco: txt(c.endereco),
      bairro: txt(c.bairro, 80), referencia: txt(c.referencia),
    },
    itens: d.itens.slice(0, MAX_ITENS).filter((i) => i && typeof i === "object").map((i) => ({
      tamanhoId: txt(i.tamanhoId, 40), nome: txt(i.nome, 80), preco: numero(i.preco),
      qtd: Math.min(50, Math.max(1, Math.round(numero(i.qtd)) || 1)),
      complementos: nomes(i.complementos), frutas: nomes(i.frutas), caldas: nomes(i.caldas),
      adicionais: (Array.isArray(i.adicionais) ? i.adicionais : []).slice(0, 20)
        .map((a) => ({ nome: txt(a?.nome, 60), preco: numero(a?.preco) }))
        .filter((a) => a.nome),
      obs: txt(i.obs),
    })),
  };
}
