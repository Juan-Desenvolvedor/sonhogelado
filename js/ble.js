// ble.js — conexão Web Bluetooth (BLE) com impressoras térmicas genéricas.
// Descobre sozinho a característica de escrita: não é preciso saber o UUID antes.

// Serviços usados pela maioria das impressoras térmicas chinesas.
// O Web Bluetooth só deixa acessar serviços listados aqui.
export const SERVICOS_CONHECIDOS = [
  "000018f0-0000-1000-8000-00805f9b34fb", // escrita em 2af1 (mais comum)
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "0000ae30-0000-1000-8000-00805f9b34fb",
  "0000ae3a-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // ISSC / Microchip
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rejeita a promessa se ela demorar mais que `ms` (o gatt.connect do Android pode travar). */
function comTempo(promessa, ms, msg) {
  let t;
  const limite = new Promise((_, rej) => {
    t = setTimeout(() => { const e = new Error(msg); e.name = "TimeoutError"; rej(e); }, ms);
  });
  return Promise.race([promessa, limite]).finally(() => clearTimeout(t));
}

/** Traduz os erros do Web Bluetooth para algo que a pessoa consiga resolver. */
export function mensagemErro(e) {
  const m = (e && e.message) || String(e);
  if (e?.name === "NotFoundError" && /cancel/i.test(m)) return null; // fechou a lista
  if (e?.name === "NotFoundError" || /adapter|bluetooth.*(off|not available)/i.test(m)) {
    return "Ligue o Bluetooth e a localização do celular e tente de novo.";
  }
  if (e?.name === "SecurityError") return "Toque no botão de conectar de novo.";
  if (e?.name === "NotAllowedError") return "O Chrome bloqueou o Bluetooth. Libere em Configurações do site.";
  if (e?.name === "TimeoutError" || e?.name === "NetworkError" || /GATT|connect/i.test(m)) {
    return "A impressora não respondeu. Confira se está ligada, perto do celular e sem outro app conectado (feche o nRF Connect).";
  }
  return m;
}

export class Impressora extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.caracteristica = null;
    this.descobertos = []; // [{servico, caracteristica, props}]
    this.fila = Promise.resolve();
    this.chunk = 100;  // bytes por pacote
    this.atraso = 20;  // ms entre pacotes
  }

  static suportado() {
    return typeof navigator !== "undefined" && !!navigator.bluetooth;
  }

  get conectada() {
    return !!(this.device?.gatt?.connected && this.caracteristica);
  }

  async escolher() {
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: SERVICOS_CONHECIDOS,
    });
    if (this.device && this.device !== device) this.esquecer();
    this._usar(device);
    return this.conectar();
  }

  /** Solta a impressora atual: o próximo toque em "Conectar" abre a lista de novo. */
  esquecer() {
    this.desconexaoManual = true;
    try { if (this.device?.gatt?.connected) this.device.gatt.disconnect(); } catch { /* ignora */ }
    this.device = null;
    this.caracteristica = null;
    try { localStorage.removeItem("impressora.id"); } catch { /* sem storage */ }
  }

  _usar(device) {
    this.desconexaoManual = false;
    if (this.device === device) return;
    this.device = device;
    try { localStorage.setItem("impressora.id", device.id); } catch { /* sem storage */ }
    device.addEventListener("gattserverdisconnected", () => {
      if (this.device !== device) return;
      this.caracteristica = null;
      this._evento("desconectada");
      if (!this.desconexaoManual) this._reconectarAuto();
    });
  }

  /** Tenta reconectar sozinho 3 vezes (1 s, 3 s, 6 s) quando a conexão cai. */
  async _reconectarAuto() {
    for (const ms of [1000, 3000, 6000]) {
      await espera(ms);
      if (this.conectada || this.desconexaoManual || !this.device) return;
      try { await this.conectar(); return; } catch { /* tenta de novo */ }
    }
    this._log("Não consegui reconectar. Toque no status da impressora.");
  }

  /**
   * Reabre a última impressora usada sem mostrar a lista (quando o Chrome permite
   * navigator.bluetooth.getDevices). Se falhar, esquece o aparelho para o próximo
   * toque abrir a lista normal.
   */
  async reconectarSalva() {
    if (!navigator.bluetooth?.getDevices) return false;
    let id = null;
    try { id = localStorage.getItem("impressora.id"); } catch { return false; }
    if (!id) return false;
    const devices = await navigator.bluetooth.getDevices();
    const d = devices.find((x) => x.id === id);
    if (!d) return false;
    this._usar(d);
    try {
      await this.conectar(1);
      return true;
    } catch {
      this.device = null; // não fica preso num aparelho que não responde
      return false;
    }
  }

  /** Conecta com tempo limite e novas tentativas (o Android às vezes falha na 1ª). */
  conectar(tentativas = 3) {
    if (!this._conectando) {
      this._conectando = this._conectarComTentativas(tentativas)
        .finally(() => { this._conectando = null; });
    }
    return this._conectando;
  }

  async _conectarComTentativas(tentativas) {
    if (!this.device) throw new Error("Nenhuma impressora escolhida.");
    let ultimoErro;
    for (let i = 1; i <= tentativas; i++) {
      try {
        this._log(`Conectando em ${this.device.name || "impressora"} (tentativa ${i})…`);
        return await this._conectarUmaVez();
      } catch (e) {
        ultimoErro = e;
        this._log(`Falhou: ${e.name || ""} ${e.message}`);
        try { this.device?.gatt?.disconnect(); } catch { /* ignora */ }
        if (i < tentativas) await espera(700 * i);
      }
    }
    throw ultimoErro;
  }

  async _conectarUmaVez() {
    const gatt = await comTempo(this.device.gatt.connect(), 12000, "A impressora não respondeu.");
    const servicos = await comTempo(gatt.getPrimaryServices(), 8000, "A impressora não mostrou os serviços.");
    this.descobertos = [];
    let escolhida = null;

    for (const s of servicos) {
      let chars = [];
      try { chars = await s.getCharacteristics(); } catch { continue; }
      for (const c of chars) {
        const p = c.properties;
        const props = ["read", "write", "writeWithoutResponse", "notify", "indicate"]
          .filter((k) => p[k]).join(", ");
        this.descobertos.push({ servico: s.uuid, caracteristica: c.uuid, props });
        if (!escolhida && (p.writeWithoutResponse || p.write)) escolhida = c;
      }
    }

    if (!escolhida) {
      gatt.disconnect();
      const e = new Error("Esse aparelho não aceita impressão. Escolha a impressora na lista.");
      e.name = "SemEscrita";
      throw e;
    }
    this.caracteristica = escolhida;
    this._log(`Escrita em ${escolhida.service.uuid} → ${escolhida.uuid}`);
    this._evento("conectada");
    return this.descobertos;
  }

  desconectar() {
    this.desconexaoManual = true;
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }

  /** Envia várias vias em sequência, com uma pausa para destacar o papel entre elas. */
  async enviarVias(vias, pausaMs = 1500) {
    for (let i = 0; i < vias.length; i++) {
      await this.enviar(vias[i]);
      if (i < vias.length - 1) await espera(pausaMs);
    }
  }

  /** Envia bytes em pacotes, em fila (um trabalho por vez). */
  enviar(bytes) {
    this.fila = this.fila.then(() => this._enviarAgora(bytes));
    return this.fila;
  }

  async _enviarAgora(bytes) {
    if (!this.conectada) throw new Error("Impressora desconectada.");
    const c = this.caracteristica;
    const semResposta = c.properties.writeWithoutResponse;
    for (let i = 0; i < bytes.length; i += this.chunk) {
      const parte = bytes.slice(i, i + this.chunk);
      if (semResposta) await c.writeValueWithoutResponse(parte);
      else await c.writeValueWithResponse(parte);
      if (this.atraso) await espera(this.atraso);
      this._evento("progresso", { enviados: Math.min(i + this.chunk, bytes.length), total: bytes.length });
    }
    this._log(`Enviados ${bytes.length} bytes.`);
  }

  _evento(tipo, detail) { this.dispatchEvent(new CustomEvent(tipo, { detail })); }
  _log(msg) { this._evento("log", msg); }
}
