// store.js — dados salvos no próprio celular (localStorage), com backup em JSON.
import { CARDAPIO_EXEMPLO, LOJA_PADRAO } from "./pedido.js";

const CHAVE = "sonhogelado.v1";
const MAX_DIAS_HISTORICO = 60;

const clonar = (o) => JSON.parse(JSON.stringify(o));

export function hojeISO(d = new Date()) {
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export function estadoInicial() {
  return {
    versao: 1,
    loja: clonar(LOJA_PADRAO),
    cardapio: clonar(CARDAPIO_EXEMPLO),
    pedidos: [],        // todos os pedidos (com campo dia = AAAA-MM-DD)
    contador: { dia: "", ultimo: 0 },
  };
}

/** Garante que um estado lido (ou importado) tem todos os campos. */
export function normalizar(e) {
  const base = estadoInicial();
  if (!e || typeof e !== "object") return base;
  const loja = { ...base.loja, ...(e.loja || {}) };
  // só aceita logo como imagem embutida (backup adulterado não injeta outra URL)
  if (loja.logoDataUrl && !/^data:image\/(png|jpeg|webp);base64,/.test(loja.logoDataUrl)) delete loja.logoDataUrl;
  loja.taxaEntrega = Number(loja.taxaEntrega) || 0;
  return {
    versao: 1,
    loja,
    cardapio: {
      tamanhos: Array.isArray(e.cardapio?.tamanhos) ? e.cardapio.tamanhos : base.cardapio.tamanhos,
      complementos: Array.isArray(e.cardapio?.complementos) ? e.cardapio.complementos : base.cardapio.complementos,
      frutas: Array.isArray(e.cardapio?.frutas) ? e.cardapio.frutas : [],
      caldas: Array.isArray(e.cardapio?.caldas) ? e.cardapio.caldas : [],
      adicionais: Array.isArray(e.cardapio?.adicionais) ? e.cardapio.adicionais : base.cardapio.adicionais,
    },
    pedidos: Array.isArray(e.pedidos) ? e.pedidos : [],
    contador: e.contador && typeof e.contador === "object" ? e.contador : base.contador,
  };
}

export class Store {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.estado = this.carregar();
  }

  carregar() {
    try {
      const txt = this.storage?.getItem(CHAVE);
      return normalizar(txt ? JSON.parse(txt) : null);
    } catch {
      return estadoInicial();
    }
  }

  salvar() {
    try {
      this.storage?.setItem(CHAVE, JSON.stringify(this.estado));
      return true;
    } catch {
      return false; // armazenamento cheio ou bloqueado
    }
  }

  /** Próximo número de pedido; reinicia em #001 todo dia. */
  proximoNumero(agora = new Date()) {
    const dia = hojeISO(agora);
    if (this.estado.contador.dia !== dia) this.estado.contador = { dia, ultimo: 0 };
    return this.estado.contador.ultimo + 1;
  }

  adicionarPedido(pedido, agora = new Date()) {
    const numero = this.proximoNumero(agora);
    const p = {
      ...pedido,
      id: `${hojeISO(agora)}-${numero}-${Math.random().toString(36).slice(2, 7)}`,
      numero,
      dia: hojeISO(agora),
      criadoEm: agora.toISOString(),
    };
    this.estado.contador.ultimo = numero;
    this.estado.pedidos.push(p);
    this.limparAntigos(agora);
    this.salvar();
    return p;
  }

  atualizarPedido(id, mudancas) {
    const p = this.estado.pedidos.find((x) => x.id === id);
    if (p) { Object.assign(p, mudancas); this.salvar(); }
    return p;
  }

  pedidosDoDia(dia = hojeISO()) {
    return this.estado.pedidos.filter((p) => p.dia === dia);
  }

  limparAntigos(agora = new Date()) {
    const limite = new Date(agora);
    limite.setDate(limite.getDate() - MAX_DIAS_HISTORICO);
    const corte = hojeISO(limite);
    this.estado.pedidos = this.estado.pedidos.filter((p) => p.dia >= corte);
  }

  exportar() {
    return JSON.stringify({ ...this.estado, exportadoEm: new Date().toISOString() }, null, 2);
  }

  importar(texto) {
    const dados = JSON.parse(texto); // lança erro se o arquivo não for JSON
    if (!dados || !dados.loja || !dados.cardapio) throw new Error("Arquivo de backup inválido.");
    this.estado = normalizar(dados);
    this.salvar();
  }
}
