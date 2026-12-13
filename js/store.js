// store.js — dados salvos no próprio celular (localStorage), com backup em JSON.
import { CARDAPIO_EXEMPLO, LOJA_PADRAO } from "./pedido.js";

const CHAVE = "sonhogelado.v1";
const MAX_DIAS_HISTORICO = 60;
export const DIAS_LEMBRETE_BACKUP = 7;
const DIA_ISO = /^\d{4}-\d{2}-\d{2}$/;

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
    ultimoBackup: "",   // data/hora ISO do último backup (baixado ou salvo no PC)
  };
}

const texto = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Um copo do pedido; null se não der para aproveitar. */
function normalizarItem(i) {
  if (!i || typeof i !== "object" || !texto(i.nome).trim()) return null;
  const qtd = Math.round(numero(i.qtd));
  return {
    ...i,
    nome: texto(i.nome),
    preco: numero(i.preco),
    qtd: qtd >= 1 ? qtd : 1,
    complementos: Array.isArray(i.complementos) ? i.complementos.filter((c) => typeof c === "string") : [],
    adicionais: Array.isArray(i.adicionais)
      ? i.adicionais.filter((a) => a && typeof a === "object" && texto(a.nome).trim())
        .map((a) => ({ nome: texto(a.nome), preco: numero(a.preco) }))
      : [],
    obs: texto(i.obs),
  };
}

/** Um pedido salvo; null se faltar o que as telas precisam (id, dia, número, itens). */
export function normalizarPedido(p) {
  if (!p || typeof p !== "object") return null;
  if (typeof p.id !== "string" || !p.id || !DIA_ISO.test(p.dia)) return null;
  const numeroPedido = Math.round(numero(p.numero));
  if (numeroPedido < 0 || !Array.isArray(p.itens)) return null;
  const itens = p.itens.map(normalizarItem).filter(Boolean);
  if (!itens.length) return null;
  const criado = new Date(p.criadoEm);
  const c = p.cliente && typeof p.cliente === "object" ? p.cliente : {};
  return {
    ...p,
    numero: numeroPedido,
    itens,
    criadoEm: Number.isNaN(criado.getTime()) ? `${p.dia}T12:00:00.000Z` : criado.toISOString(),
    origem: texto(p.origem) || "balcao",
    pagamento: texto(p.pagamento) || "pix",
    entrega: !!p.entrega,
    taxaEntrega: numero(p.taxaEntrega),
    cliente: {
      nome: texto(c.nome), telefone: texto(c.telefone), endereco: texto(c.endereco),
      bairro: texto(c.bairro), referencia: texto(c.referencia),
    },
    cancelado: !!p.cancelado,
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
      adicionais: Array.isArray(e.cardapio?.adicionais) ? e.cardapio.adicionais : base.cardapio.adicionais,
    },
    pedidos: Array.isArray(e.pedidos) ? e.pedidos.map(normalizarPedido).filter(Boolean) : [],
    contador: e.contador && typeof e.contador === "object" && DIA_ISO.test(e.contador.dia)
      ? { dia: e.contador.dia, ultimo: Math.max(0, Math.round(numero(e.contador.ultimo))) }
      : base.contador,
    ultimoBackup: typeof e.ultimoBackup === "string" && !Number.isNaN(new Date(e.ultimoBackup).getTime())
      ? e.ultimoBackup : "",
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

  /** Anota que um backup foi feito agora. */
  marcarBackup(agora = new Date()) {
    this.estado.ultimoBackup = agora.toISOString();
    this.salvar();
  }

  /** Dias desde o último backup (Infinity se nunca houve). */
  diasSemBackup(agora = new Date()) {
    if (!this.estado.ultimoBackup) return Infinity;
    return Math.floor((agora - new Date(this.estado.ultimoBackup)) / 86400000);
  }

  /** Só lembra do backup quando há pedidos a perder e o último é antigo. */
  precisaBackup(agora = new Date()) {
    return this.estado.pedidos.length > 0 && this.diasSemBackup(agora) >= DIAS_LEMBRETE_BACKUP;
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

  /** Restaura um backup. Devolve quantos pedidos foram descartados por estarem estragados. */
  importar(conteudo) {
    const dados = JSON.parse(conteudo); // lança erro se o arquivo não for JSON
    if (!dados || typeof dados !== "object" || !dados.loja || !dados.cardapio) {
      throw new Error("Arquivo de backup inválido.");
    }
    const novo = normalizar(dados);
    const recebidos = Array.isArray(dados.pedidos) ? dados.pedidos.length : 0;
    this.estado = novo;
    this.salvar();
    return recebidos - novo.pedidos.length;
  }
}
