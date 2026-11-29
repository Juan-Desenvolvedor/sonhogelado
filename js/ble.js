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
    this._usar(device);
    return this.conectar();
  }

  _usar(device) {
    if (this.device === device) return;
    this.device = device;
    this.desconexaoManual = false;
    try { localStorage.setItem("impressora.id", device.id); } catch { /* sem storage */ }
    device.addEventListener("gattserverdisconnected", () => {
      this.caracteristica = null;
      this._evento("desconectada");
      if (!this.desconexaoManual) this._reconectarAuto();
    });
  }

  /** Tenta reconectar sozinho 3 vezes (1 s, 3 s, 6 s) quando a conexão cai. */
  async _reconectarAuto() {
    for (const ms of [1000, 3000, 6000]) {
      await espera(ms);
      if (this.conectada || this.desconexaoManual) return;
      try { await this.conectar(); return; } catch { /* tenta de novo */ }
    }
    this._log("Não consegui reconectar. Toque no status da impressora.");
  }

  /**
   * Reabre a última impressora usada sem mostrar a lista (quando o Chrome permite
   * navigator.bluetooth.getDevices). Retorna true se conectou.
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
    try { await this.conectar(); return true; } catch { return false; }
  }

  async conectar() {
    if (!this.device) throw new Error("Nenhuma impressora escolhida.");
    this._log(`Conectando em ${this.device.name || "dispositivo sem nome"}…`);
    const gatt = await this.device.gatt.connect();
    const servicos = await gatt.getPrimaryServices();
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
      throw new Error(
        "Nenhuma característica de escrita encontrada. Abra o nRF Connect, conecte, " +
        "anote o UUID do serviço com WRITE e adicione em SERVICOS_CONHECIDOS (js/ble.js).",
      );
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
