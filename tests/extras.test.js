// Frutas e caldas grátis: áreas próprias, fora do limite de complementos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validarItem, viaMontagem, viaEntrega, mensagemWhatsApp, extrasDoItem, LOJA_PADRAO, CARDAPIO_EXEMPLO } from "../js/pedido.js";
import {
  codigoLink, lerCodigoLink, mensagemParaLoja, lerMensagem, sanitizarPedidoCliente, reprecificar, normalizarCardapioPublico,
} from "../js/pedidoweb.js";
import { dadosPublicos } from "../js/nuvem.js";
import { montarCardapioPublico, aplicarPublicado, assinatura, lerBase, tirarRepetidos } from "../js/publicar.js";
import { estadoInicial, normalizar } from "../js/store.js";

const tam = { id: "t300", nome: "Açaí 300 ml", preco: 12, gratis: 3, gratisFrutas: 1, gratisCaldas: 1 };
const cardapio = { ...CARDAPIO_EXEMPLO, tamanhos: [tam], frutas: ["Morango", "Uva"], caldas: ["Chocolate"] };
const item = (o = {}) => ({
  tamanhoId: "t300", nome: "Açaí 300 ml", preco: 12, qtd: 1, complementos: ["Granola", "Paçoca", "Mel"],
  frutas: ["Morango"], caldas: ["Chocolate"], adicionais: [], obs: "", ...o,
});
const antigo = () => { const i = item(); delete i.frutas; delete i.caldas; return i; };
const pedido = (i = item()) => ({
  numero: 1, criadoEm: "2026-12-29T19:30:00.000Z", origem: "site", entrega: true, taxaEntrega: 7, pagamento: "pix", trocoPara: "", obs: "",
  cliente: { nome: "Ana", telefone: "32999990000", endereco: "Rua A, 1", bairro: "", referencia: "" }, itens: [i],
});
const texto = (bytes) => new TextDecoder("windows-1252").decode(bytes);

test("fruta e calda não gastam os complementos, e cada uma tem o seu limite", () => {
  assert.deepEqual(validarItem(item(), tam), []);
  assert.match(validarItem(item({ frutas: ["Morango", "Uva"] }), tam)[0], /até 1 fruta grátis/);
  assert.deepEqual(validarItem(item({ frutas: ["Morango", "Uva"] }), { ...tam, gratisFrutas: 2 }), []);
  assert.match(validarItem(item({ caldas: ["A", "B", "C"] }), { ...tam, gratisCaldas: 2 })[0], /até 2 caldas grátis/);
});

test("tamanho antigo, sem limite definido, leva 1 de cada", () => {
  const { gratisFrutas, gratisCaldas, ...velho } = tam;
  assert.deepEqual(validarItem(item(), velho), []);
  assert.equal(validarItem(item({ frutas: ["Morango", "Uva"] }), velho).length, 1);
});

test("saem em linhas próprias nas duas vias e no WhatsApp", () => {
  for (const t of [texto(viaMontagem(pedido())), texto(viaEntrega(pedido(), LOJA_PADRAO)), mensagemWhatsApp(pedido(), LOJA_PADRAO)]) {
    assert.match(t, /Frutas?: Morango/);
    assert.match(t, /Caldas?: Chocolate/);
  }
});

test("pedido antigo, sem frutas nem caldas, continua imprimindo", () => {
  const p = pedido(antigo());
  assert.deepEqual(extrasDoItem(p.itens[0]), []);
  for (const t of [texto(viaMontagem(p)), texto(viaEntrega(p, LOJA_PADRAO)), mensagemWhatsApp(p, LOJA_PADRAO), mensagemParaLoja(p, LOJA_PADRAO)]) {
    assert.doesNotMatch(t, /Fruta|Calda/);
  }
  assert.deepEqual(validarItem(p.itens[0], tam), []);
});

test("chegam inteiras na loja pelo pedido online, pelo link e pela mensagem colada", async () => {
  const online = sanitizarPedidoCliente(JSON.parse(JSON.stringify(dadosPublicos(pedido()))));
  const link = await lerCodigoLink(await codigoLink(pedido()));
  const colado = lerMensagem(mensagemParaLoja(pedido(), LOJA_PADRAO));
  for (const p of [online, link, colado]) {
    assert.deepEqual(p.itens[0].frutas, ["Morango"]);
    assert.deepEqual(p.itens[0].caldas, ["Chocolate"]);
    assert.equal(p.itens[0].complementos.length, 3);
  }
});

test("link e pedido online antigos abrem sem frutas nem caldas", async () => {
  const link = await lerCodigoLink(await codigoLink(pedido(antigo())));
  assert.deepEqual([link.itens[0].frutas, link.itens[0].caldas], [[], []]);
  const online = sanitizarPedidoCliente({ ...pedido(antigo()) });
  assert.deepEqual([online.itens[0].frutas, online.itens[0].caldas], [[], []]);
});

test("a loja é avisada de excesso e de fruta fora do cardápio, sem mudar o preço", () => {
  const r = reprecificar(pedido(item({ frutas: ["Morango", "Kiwi"] })), cardapio);
  assert.ok(r.avisos.some((a) => /2 frutas \(o copo leva 1\)/.test(a)), r.avisos.join());
  assert.ok(r.avisos.some((a) => /Fruta fora do cardápio: Kiwi/.test(a)), r.avisos.join());
  assert.equal(r.pedido.itens[0].preco, 12);
  assert.deepEqual(reprecificar(pedido(antigo()), cardapio).avisos, []);
});

test("cardápio publicado leva as listas e os limites para os outros aparelhos", () => {
  const e = estadoInicial();
  e.cardapio = { ...cardapio, tamanhos: [{ ...tam, gratisFrutas: 2, gratisCaldas: 0 }] };
  const novo = aplicarPublicado(estadoInicial(), montarCardapioPublico(e));
  assert.deepEqual(novo.cardapio.frutas, ["Morango", "Uva"]);
  assert.deepEqual(novo.cardapio.caldas, ["Chocolate"]);
  assert.equal(novo.cardapio.tamanhos[0].gratisFrutas, 2);
  assert.equal(novo.cardapio.tamanhos[0].gratisCaldas, 0);
});

test("cardápio e dados antigos ganham listas vazias e 1 grátis de cada", () => {
  const c = normalizarCardapioPublico({ tamanhos: [{ id: "a", nome: "A", preco: 1, gratis: 3 }] });
  assert.deepEqual([c.frutas, c.caldas, c.tamanhos[0].gratisFrutas, c.tamanhos[0].gratisCaldas], [[], [], 1, 1]);
  const e = normalizar({ loja: {}, cardapio: { tamanhos: [], complementos: [], adicionais: [] } });
  assert.deepEqual([e.cardapio.frutas, e.cardapio.caldas], [[], []]);
  const novo = normalizar(null); // aparelho sem nada salvo
  assert.deepEqual([novo.cardapio.frutas, novo.cardapio.caldas], [[], []]);
});

test("a atualização do app não vira conflito: a base guardada pela versão anterior ainda vale", () => {
  const publico = montarCardapioPublico(estadoInicial());
  const velha = JSON.parse(assinatura(publico));
  delete velha.frutas; delete velha.caldas;
  velha.tamanhos.forEach((t) => { delete t.gratisFrutas; delete t.gratisCaldas; });
  assert.equal(lerBase({ getItem: () => JSON.stringify(velha) }), assinatura(publico));
  assert.equal(lerBase({ getItem: () => "lixo" }), null);
});

test("fruta passada para a área nova sai dos complementos", () => {
  const c = tirarRepetidos({ ...cardapio, complementos: ["Granola", "morango", "Calda", "CHOCOLATE"] });
  assert.deepEqual(c.complementos, ["Granola", "Calda"]);
});
