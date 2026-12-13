import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, normalizar, normalizarPedido, DIAS_LEMBRETE_BACKUP } from "../js/store.js";
import { calcularTotais, resumoDia } from "../js/pedido.js";

class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

const bom = () => ({
  id: "2026-11-29-1-abcde", numero: 1, dia: "2026-11-29", criadoEm: "2026-11-29T18:00:00.000Z",
  origem: "whatsapp", entrega: true, taxaEntrega: 7, pagamento: "pix",
  cliente: { nome: "Ana", telefone: "32999990000", endereco: "Rua A, 1", bairro: "Centro", referencia: "" },
  itens: [{ nome: "Açaí 500 ml", preco: 18, qtd: 1, complementos: ["Granola"], adicionais: [{ nome: "Nutella", preco: 5 }], obs: "" }],
});

test("pedido válido passa sem mudar os valores", () => {
  const p = normalizarPedido(bom());
  assert.equal(p.numero, 1);
  assert.equal(calcularTotais(p).total, 30);
  assert.deepEqual(p.itens[0].complementos, ["Granola"]);
});

test("pedido sem id, sem dia, sem itens ou que não é objeto é descartado", () => {
  assert.equal(normalizarPedido(null), null);
  assert.equal(normalizarPedido("texto"), null);
  assert.equal(normalizarPedido({ ...bom(), id: undefined }), null);
  assert.equal(normalizarPedido({ ...bom(), dia: "ontem" }), null);
  assert.equal(normalizarPedido({ ...bom(), itens: "muitos" }), null);
  assert.equal(normalizarPedido({ ...bom(), itens: [] }), null);
  assert.equal(normalizarPedido({ ...bom(), itens: [null, 5, { preco: 3 }] }), null);
});

test("campos estragados são consertados em vez de quebrar a tela", () => {
  const p = normalizarPedido({
    ...bom(), cliente: "Ana", criadoEm: "quando?", taxaEntrega: "abc",
    itens: [{ nome: "Açaí 300 ml", preco: "12", qtd: -2, complementos: "Granola", adicionais: [null, { nome: "Kiwi", preco: "3" }] }],
  });
  assert.equal(p.cliente.nome, "");
  assert.equal(p.taxaEntrega, 0);
  assert.equal(p.criadoEm, "2026-11-29T12:00:00.000Z");
  assert.deepEqual(p.itens[0], { nome: "Açaí 300 ml", preco: 12, qtd: 1, complementos: [], adicionais: [{ nome: "Kiwi", preco: 3 }], obs: "" });
  assert.equal(calcularTotais(p).total, 15); // 12 + 3, taxa estragada vira 0
});

test("normalizar tira pedidos estragados e conserta o contador", () => {
  const e = normalizar({ pedidos: [bom(), { lixo: true }, 42], contador: { dia: 1, ultimo: "x" } });
  assert.equal(e.pedidos.length, 1);
  assert.deepEqual(e.contador, { dia: "", ultimo: 0 });
  assert.doesNotThrow(() => resumoDia(e.pedidos));
});

test("importar devolve quantos pedidos foram descartados", () => {
  const s = new Store(new MemStorage());
  const backup = { loja: {}, cardapio: {}, pedidos: [bom(), { ...bom(), id: 7 }, "x"] };
  assert.equal(s.importar(JSON.stringify(backup)), 2);
  assert.equal(s.estado.pedidos.length, 1);
  assert.throws(() => s.importar("[]"));
  assert.throws(() => s.importar("null"));
});

test("lembrete de backup: só com pedidos e depois de 7 dias", () => {
  const s = new Store(new MemStorage());
  const hoje = new Date(2026, 10, 29, 15);
  assert.equal(s.precisaBackup(hoje), false, "sem pedidos não precisa");
  s.adicionarPedido({ ...bom(), id: undefined }, hoje);
  assert.equal(s.diasSemBackup(hoje), Infinity);
  assert.equal(s.precisaBackup(hoje), true, "nunca fez backup");
  s.marcarBackup(hoje);
  assert.equal(s.precisaBackup(hoje), false);
  const depois = new Date(hoje.getTime() + DIAS_LEMBRETE_BACKUP * 86400000);
  assert.equal(s.diasSemBackup(depois), DIAS_LEMBRETE_BACKUP);
  assert.equal(s.precisaBackup(depois), true);
});

test("a data do último backup fica salva e volta ao abrir", () => {
  const mem = new MemStorage();
  const s = new Store(mem);
  s.marcarBackup(new Date("2026-11-29T15:00:00Z"));
  assert.equal(new Store(mem).estado.ultimoBackup, "2026-11-29T15:00:00.000Z");
  assert.equal(normalizar({ ultimoBackup: "lixo" }).ultimoBackup, "");
});
