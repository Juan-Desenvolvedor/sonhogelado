// publicar.js — publica o cardápio no site (cardapio.json no GitHub) direto do app.
// Sem servidor: usa a API do GitHub com um token "fine-grained" que só tem acesso
// de escrita ao conteúdo deste repositório. O token fica salvo só no celular da loja
// (fora do backup) e nunca é mostrado na tela.

export const REPO_PADRAO = "Juan-Desenvolvedor/sonhogelado";
const REPO_ANTIGO = "Juan-Desenvolvedor/termica-58";
export const ARQUIVO = "cardapio.json";
const CHAVE_TOKEN = "sonhogelado.publicacao";

/** Monta o cardapio.json público a partir do estado do app (puro). */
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
    tamanhos: cardapio.tamanhos.map(({ id, nome, preco, gratis }) => ({ id, nome, preco: Number(preco) || 0, gratis: Number(gratis) || 0 })),
    complementos: [...cardapio.complementos],
    adicionais: cardapio.adicionais.map(({ nome, preco }) => ({ nome, preco: Number(preco) || 0 })),
  };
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

function utf8ParaBase64(texto) {
  const bytes = new TextEncoder().encode(texto);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// ---------- token (só neste aparelho) ----------
export function lerConfig(storage = globalThis.localStorage) {
  let cfg;
  try { cfg = JSON.parse(storage.getItem(CHAVE_TOKEN)) || {}; } catch { return {}; }
  if (cfg.repo === REPO_ANTIGO) cfg.repo = REPO_PADRAO; // repositório foi renomeado
  return cfg;
}
export function salvarConfig(cfg, storage = globalThis.localStorage) {
  try { storage.setItem(CHAVE_TOKEN, JSON.stringify(cfg)); return true; } catch { return false; }
}
export function apagarConfig(storage = globalThis.localStorage) {
  try { storage.removeItem(CHAVE_TOKEN); } catch { /* ignora */ }
}

function erroGitHub(status) {
  if (status === 401) return "O código de acesso está errado ou venceu. Gere um novo e cole em Ajustes.";
  if (status === 403) return "O código de acesso não tem permissão de escrita neste repositório.";
  if (status === 404) return "Repositório não encontrado. Confira o nome em Ajustes.";
  if (status === 409 || status === 422) return "O site mudou ao mesmo tempo. Toque em publicar de novo.";
  return `O GitHub recusou (erro ${status}). Tente de novo em instantes.`;
}

/**
 * Envia o cardapio.json para o GitHub. `fetchFn` é injetável para testes.
 * Retorna { commit } ou lança Error com mensagem em português.
 */
export async function publicarCardapio(cardapioPublico, { token, repo = REPO_PADRAO, fetchFn = fetch } = {}) {
  if (!token) throw new Error("Falta o código de acesso do site. Configure em Ajustes → Publicação do site.");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Nome do repositório inválido.");
  const url = `https://api.github.com/repos/${repo}/contents/${ARQUIVO}`;
  const cab = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  let resp;
  try {
    resp = await fetchFn(url + "?ref=main", { headers: cab, cache: "no-store" });
  } catch {
    throw new Error("Sem internet para publicar. Tente de novo.");
  }
  let sha;
  if (resp.status === 200) sha = (await resp.json()).sha;
  else if (resp.status !== 404) throw new Error(erroGitHub(resp.status));

  const corpo = {
    message: "cardápio: atualizado pelo app da loja",
    content: utf8ParaBase64(JSON.stringify(cardapioPublico, null, 2) + "\n"),
    branch: "main",
    ...(sha ? { sha } : {}),
  };
  try {
    resp = await fetchFn(url, { method: "PUT", headers: { ...cab, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  } catch {
    throw new Error("Sem internet para publicar. Tente de novo.");
  }
  if (resp.status !== 200 && resp.status !== 201) throw new Error(erroGitHub(resp.status));
  const dados = await resp.json();
  return { commit: dados.commit?.sha };
}

/** Confere se o token consegue ler o repositório (botão "Testar"). */
export async function testarAcesso({ token, repo = REPO_PADRAO, fetchFn = fetch }) {
  if (!token) throw new Error("Cole o código de acesso primeiro.");
  let r;
  try {
    r = await fetchFn(`https://api.github.com/repos/${repo}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    });
  } catch {
    throw new Error("Sem internet para testar.");
  }
  if (r.status !== 200) throw new Error(erroGitHub(r.status));
  const d = await r.json();
  if (d.permissions && !d.permissions.push) throw new Error(erroGitHub(403));
  return true;
}
