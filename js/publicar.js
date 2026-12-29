// publicar.js — cardápio publicado: o que vai para o cliente e como os aparelhos da loja se
// mantêm iguais (puro, sem DOM). A gravação no Firebase fica em nuvem.js.
import { normalizarCardapioPublico, semAcento } from "./pedidoweb.js";
import { EXTRAS, limiteExtra } from "./pedido.js";

const CHAVE_BASE = "sonhogelado.publicado";

/** Monta o cardápio público a partir do estado do app (puro). */
export function montarCardapioPublico(estado) {
  const { loja, cardapio } = estado;
  return {
    loja: {
      nome: loja.nome,
      whatsapp: String(loja.whatsappPedidos || loja.telefone || "").replace(/\D/g, ""),
      taxaEntrega: Number(loja.taxaEntrega) || 0,
      aberto: loja.aberto !== false,
      aviso: loja.aviso || "",
      pix: loja.pixChave ? { chave: loja.pixChave, nome: loja.pixNome || loja.nome, cidade: loja.cidade || "" } : undefined,
    },
    tamanhos: cardapio.tamanhos.map((t) => ({
      id: t.id, nome: t.nome, preco: Number(t.preco) || 0, gratis: Number(t.gratis) || 0,
      ...Object.fromEntries(EXTRAS.map((x) => [x.limite, limiteExtra(t, x)])),
    })),
    complementos: [...cardapio.complementos],
    frutas: [...(cardapio.frutas || [])],
    caldas: [...(cardapio.caldas || [])],
    adicionais: cardapio.adicionais.map(({ nome, preco }) => ({ nome, preco: Number(preco) || 0 })),
  };
}

/** Quem passa uma fruta ou calda para a área nova não precisa apagar dos complementos. */
export function tirarRepetidos(cardapio) {
  const extras = new Set(EXTRAS.flatMap((x) => cardapio[x.campo] || []).map(semAcento));
  return { ...cardapio, complementos: cardapio.complementos.filter((c) => !extras.has(semAcento(c))) };
}

/** Problemas que impedem publicar (lista vazia = ok). */
export function validarCardapioPublico(c) {
  const erros = [];
  if (!c.loja.whatsapp || c.loja.whatsapp.length < 10) erros.push("Informe o WhatsApp que recebe os pedidos.");
  if (!c.tamanhos.length) erros.push("Cadastre pelo menos um tamanho.");
  if (c.tamanhos.some((t) => !(t.preco > 0))) erros.push("Todo tamanho precisa de preço.");
  const ids = new Set(c.tamanhos.map((t) => t.id));
  if (ids.size !== c.tamanhos.length) erros.push("Há tamanhos repetidos.");
  return erros;
}

/** Texto que identifica o conteúdo de um cardápio público (para comparar dois). */
export const assinatura = (c) => JSON.stringify(normalizarCardapioPublico(c));

/**
 * O que fazer quando chega o cardápio publicado. `base` é a assinatura do último cardápio
 * que este aparelho publicou ou recebeu; sem ela, não dá para saber se há mudança só daqui.
 *  - "nao-publicado": ainda não há cardápio no Firebase
 *  - "igual": nada a fazer
 *  - "aplicar": só o publicado mudou, pode trocar
 *  - "conflito": este aparelho tem algo diferente que se perderia; a pessoa decide
 */
export function decidirSincronia({ nuvem, local, base }) {
  if (!nuvem) return "nao-publicado";
  let daqui = null;
  try { daqui = assinatura(local); } catch { /* cardápio local sem tamanhos */ }
  if (assinatura(nuvem) === daqui) return "igual";
  return base && daqui === base ? "aplicar" : "conflito";
}

/** Novo { loja, cardapio } com o conteúdo publicado, mantendo o que é só do aparelho. */
export function aplicarPublicado({ loja, cardapio }, publicado) {
  const c = normalizarCardapioPublico(publicado);
  const { nome, taxaEntrega, aberto, aviso, whatsapp, pix } = c.loja;
  return {
    loja: {
      ...loja, nome, taxaEntrega, aberto, aviso,
      whatsappPedidos: whatsapp.replace(/^55(?=\d{10,11}$)/, ""),
      ...(pix ? { pixChave: pix.chave, pixNome: pix.nome, cidade: pix.cidade } : { pixChave: "" }),
    },
    cardapio: { ...cardapio, tamanhos: c.tamanhos, complementos: c.complementos, frutas: c.frutas, caldas: c.caldas, adicionais: c.adicionais },
  };
}

export function lerBase(storage = globalThis.localStorage) {
  // refaz a assinatura: a base pode ter sido guardada por uma versão com menos campos
  try { return assinatura(JSON.parse(storage.getItem(CHAVE_BASE))); } catch { return null; }
}
export function salvarBase(publicado, storage = globalThis.localStorage) {
  try { storage.setItem(CHAVE_BASE, assinatura(publicado)); } catch { /* sem storage */ }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Lê o cardápio publicado (REST do Firestore, sem carregar o SDK no celular do cliente).
 * O cardapio.json só vale enquanto nada foi publicado (404) ou as regras novas não foram
 * coladas no console (403). Se o Firebase falhar, lança erro: melhor não abrir do que
 * mostrar preço antigo.
 */
export async function buscarCardapioPublicado({ nuvem, arquivo = "cardapio.json", fetchFn = fetch, espera = 800 } = {}) {
  if (nuvem) {
    const url = `https://firestore.googleapis.com/v1/projects/${nuvem.projectId}/databases/(default)/documents/publico/cardapio?key=${nuvem.apiKey}`;
    const ler = async () => {
      const r = await fetchFn(url, { cache: "no-store", signal: AbortSignal.timeout?.(8000) });
      if (r.status === 404 || r.status === 403) return null;
      if (!r.ok) throw new Error(`Firebase respondeu ${r.status}`);
      return JSON.parse((await r.json()).fields.json.stringValue);
    };
    let c;
    try { c = await ler(); } catch { await esperar(espera); c = await ler(); }
    if (c) return normalizarCardapioPublico(c);
  }
  const r = await fetchFn(arquivo, { cache: "no-cache" });
  if (!r.ok) throw new Error("não encontrei o cardápio do site");
  return normalizarCardapioPublico(await r.json());
}
