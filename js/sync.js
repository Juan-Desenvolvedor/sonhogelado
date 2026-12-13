// sync.js — sincroniza os pedidos entre o PC da loja e o celular, pelo servidor próprio (servidor/).
// Funciona sem internet: os pedidos ficam no aparelho e vão quando a conexão voltar.
// O endereço e o código de acesso ficam só neste aparelho (fora do backup), como o token de publicação.

const CHAVE = "sonhogelado.sincronizacao";
const TEMPO_LIMITE = 15000;
const LOTE = 200; // pedidos por envio (o servidor aceita até 500)

export function lerSync(storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(CHAVE)) || {}; } catch { return {}; }
}
export function salvarSync(cfg, storage = globalThis.localStorage) {
  try { storage.setItem(CHAVE, JSON.stringify(cfg)); return true; } catch { return false; }
}

/** Endereço do servidor sem barra no fim; exige https (o app roda em https). */
export function normalizarUrl(url) {
  const u = String(url || "").trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https:\/\/[^\s/]+/.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(u)) {
    throw new Error("O endereço do servidor precisa começar com https://");
  }
  return u;
}

/**
 * Série do número dos pedidos deste aparelho: "" (caixa principal, #001) ou "C" (celular, C-001).
 * Sem sincronização, todo aparelho usa a numeração normal.
 */
export function serieDoAparelho(cfg, temPonteUSB) {
  if (!cfg.url || !cfg.token) return "";
  if (cfg.papel === "principal") return "";
  if (cfg.papel === "celular") return "C";
  return temPonteUSB ? "" : "C";
}

function mensagemHttp(status, corpo) {
  if (status === 401) return "Código de acesso errado.";
  if (corpo && corpo.erro) return corpo.erro;
  return `O servidor respondeu com erro ${status}.`;
}

async function chamar(cfg, caminho, opcoes, fetchFn) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TEMPO_LIMITE);
  let r;
  try {
    r = await fetchFn(cfg.url + caminho, {
      ...opcoes,
      signal: ctl.signal,
      cache: "no-store",
      headers: { Authorization: "Bearer " + cfg.token, ...(opcoes.body ? { "Content-Type": "application/json" } : {}) },
    });
  } catch {
    throw new Error("Sem conexão com o servidor.");
  } finally {
    clearTimeout(t);
  }
  let corpo = null;
  try { corpo = await r.json(); } catch { /* resposta sem JSON */ }
  if (!r.ok || !corpo || !corpo.ok) throw new Error(mensagemHttp(r.status, corpo));
  return corpo;
}

/** Confere endereço e código antes de salvar. */
export async function testarServidor(cfg, fetchFn = (...a) => globalThis.fetch(...a)) {
  return chamar({ ...cfg, url: normalizarUrl(cfg.url) }, "/api/saude", { method: "GET" }, fetchFn);
}

export class Sincronizador extends EventTarget {
  constructor({ store, storage = globalThis.localStorage, fetchFn = (...a) => globalThis.fetch(...a), agora = () => new Date() }) {
    super();
    this.store = store;
    this.storage = storage;
    this.fetchFn = fetchFn;
    this.agora = agora;
    this.rodando = null;
    this.ultimoErro = "";
  }

  get cfg() { return lerSync(this.storage); }
  get configurado() { const c = this.cfg; return !!(c.url && c.token); }

  /** Pedidos deste aparelho ainda não enviados. */
  pendentes() {
    return this.store.pendentesDeEnvio().length;
  }

  /** Uma rodada: manda o que mudou aqui e traz o que mudou lá. Chamadas juntas viram uma só. */
  sincronizar() {
    if (!this.configurado) return Promise.resolve(null);
    if (!this.rodando) this.rodando = this._rodada().finally(() => { this.rodando = null; });
    return this.rodando;
  }

  async _rodada() {
    const cfg = this.cfg;
    // cópia do que vai agora (o que mudar durante o envio continua pendente)
    const envio = this.store.pendentesDeEnvio().map(({ sincronizadoEm, ...p }) => JSON.parse(JSON.stringify(p)));
    let recebidos = 0;
    try {
      let desde = Number(cfg.cursor) || 0;
      let resto = envio;
      for (let volta = 0; volta < 50; volta++) { // envia em lotes e recebe em páginas
        const lote = resto.slice(0, LOTE);
        resto = resto.slice(LOTE);
        const r = await chamar(cfg, "/api/sincronizar", { method: "POST", body: JSON.stringify({ desde, pedidos: lote }) }, this.fetchFn);
        if (lote.length) this.store.marcarEnviados(lote);
        recebidos += this.store.mesclar(r.pedidos || [], this.agora());
        desde = r.cursor;
        if (!r.mais && !resto.length) break;
      }
      salvarSync({ ...this.cfg, cursor: desde, ultimaSync: this.agora().toISOString() }, this.storage);
      this.ultimoErro = "";
      const res = { enviados: envio.length, recebidos };
      this.dispatchEvent(new CustomEvent("sincronizado", { detail: res }));
      return res;
    } catch (e) {
      this.ultimoErro = e.message;
      this.dispatchEvent(new CustomEvent("erro", { detail: e.message }));
      throw e;
    }
  }

  /** Texto curto para a tela. */
  situacao() {
    if (!this.configurado) return "Sincronização desligada.";
    const p = this.pendentes();
    const espera = p ? ` ${p} ${p === 1 ? "pedido esperando" : "pedidos esperando"} para enviar.` : "";
    if (this.ultimoErro) return `Sem sincronizar: ${this.ultimoErro}${espera}`;
    const quando = this.cfg.ultimaSync;
    if (!quando) return "Ainda não sincronizou." + espera;
    const hora = new Date(quando).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    return `Sincronizado às ${hora}.${espera}`;
  }
}
