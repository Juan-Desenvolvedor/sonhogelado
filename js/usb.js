// usb.js — impressora USB pelo PC da loja, via a "ponte" local (ponte/ponte_impressora.py).
// Mesma interface da Impressora Bluetooth (js/ble.js), para o app trocar de transporte
// sem mudar o resto: conectada, device, escolher(), conectar(), esquecer(),
// reconectarSalva(), enviar(), enviarVias() e os eventos log/conectada/desconectada/progresso.

export const PONTE_URL = "http://127.0.0.1:9101";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function comTempo(promessa, ms) {
  let t;
  const limite = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("tempo esgotado")), ms); });
  try { return await Promise.race([promessa, limite]); } finally { clearTimeout(t); }
}

/** A ponte está rodando neste PC? Retorna o status ou null. */
export async function detectarPonte(url = PONTE_URL, fetchFn = globalThis.fetch) {
  try {
    const r = await comTempo(fetchFn(`${url}/status`, { cache: "no-store" }), 1500);
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.ok ? j : null;
  } catch {
    return null;
  }
}

export class ImpressoraUSB extends EventTarget {
  constructor({ url = PONTE_URL, fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
    super();
    this.url = url;
    this.fetchFn = fetchFn;
    this.tipo = "usb";
    this.device = { name: "Impressora USB (PC)" };
    this.descobertos = [];
    this.chunk = 0;   // não usados no USB (mantidos pela compatibilidade)
    this.atraso = 0;
    this._pronta = false;
    this.fila = Promise.resolve();
  }

  get conectada() { return this._pronta; }

  /** Confere a ponte e a impressora. Lança erro com mensagem clara se faltar algo. */
  async conectar() {
    const st = await detectarPonte(this.url, this.fetchFn);
    if (!st) {
      this._marcar(false);
      throw Object.assign(new Error("O serviço de impressão do PC não está rodando. Reinicie o PC ou rode o instalador de novo."), { name: "PonteOff" });
    }
    if (!st.impressora) {
      this._marcar(false);
      throw Object.assign(new Error("Impressora USB não encontrada. Confira o cabo USB e se ela está ligada."), { name: "SemImpressora" });
    }
    this.descobertos = [{ servico: "USB", caracteristica: st.dispositivo, props: `ponte ${st.versao}` }];
    this._marcar(true);
    return this.descobertos;
  }

  escolher() { return this.conectar(); }
  reconectarSalva() { return this.conectar().then(() => true, () => false); }
  esquecer() { this._marcar(false); }
  desconectar() { this._marcar(false); }

  enviar(bytes) {
    this.fila = this.fila.then(() => this._enviarAgora(bytes));
    return this.fila;
  }

  async enviarVias(vias, pausaMs = 1500) {
    for (let i = 0; i < vias.length; i++) {
      await this.enviar(vias[i]);
      if (i < vias.length - 1) await espera(pausaMs);
    }
  }

  async _enviarAgora(bytes) {
    let r;
    try {
      r = await comTempo(this.fetchFn(`${this.url}/imprimir`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes,
      }), 15000);
    } catch {
      this._marcar(false);
      throw Object.assign(new Error("O serviço de impressão do PC não respondeu."), { name: "PonteOff" });
    }
    let j = {};
    try { j = await r.json(); } catch { /* sem corpo */ }
    if (!r.ok || !j.ok) {
      this._marcar(false);
      throw Object.assign(new Error(j.erro || `Falha ao imprimir (erro ${r.status}).`), { name: "ErroUSB" });
    }
    this._marcar(true);
    this._evento("progresso", { enviados: bytes.length, total: bytes.length });
    this._log(`Enviados ${bytes.length} bytes pelo USB.`);
  }

  /** Manda o backup do app para a pasta ~/Backups-Loja do PC. */
  async backup(json) {
    const r = await comTempo(this.fetchFn(`${this.url}/backup`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: json,
    }), 15000);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.erro || "Não consegui salvar o backup no PC.");
    return j.arquivo;
  }

  _marcar(ok) {
    const antes = this._pronta;
    this._pronta = ok;
    if (ok && !antes) this._evento("conectada");
    if (!ok && antes) this._evento("desconectada");
  }

  _evento(tipo, detail) { this.dispatchEvent(new CustomEvent(tipo, { detail })); }
  _log(msg) { this._evento("log", msg); }
}
