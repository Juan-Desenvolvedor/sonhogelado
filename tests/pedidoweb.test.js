import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  codificar, decodificar, reprecificar, mensagemParaLoja, lerMensagem, numeroWhatsApp, normalizarCardapioPublico,
  codigoLink, lerCodigoLink, acharCodigoLink,
} from "../js/pedidoweb.js";
import { CARDAPIO_EXEMPLO, LOJA_PADRAO, calcularTotais } from "../js/pedido.js";

const pedidoCliente = (o = {}) => ({
  origem: "whatsapp", entrega: true, pagamento: "dinheiro", trocoPara: "100", obs: "Interfone quebrado",
  cliente: { nome: "João Ação", telefone: "", endereco: "Rua São José, 12 ap 3", bairro: "Centro", referencia: "Perto da praça" },
  itens: [{
    tamanhoId: "t500", nome: "Açaí 500 ml", preco: 18, qtd: 2,
    complementos: ["Granola", "Paçoca"], adicionais: [{ nome: "Nutella", preco: 5 }], obs: "sem calda",
  }],
  ...o,
});

test("codificar e decodificar preservam o pedido (com acentos)", () => {
  const cod = codificar(pedidoCliente());
  assert.match(cod, /^[A-Za-z0-9_-]+$/, "só caracteres seguros para URL");
  const d = decodificar(cod);
  assert.equal(d.cliente.nome, "João Ação");
  assert.equal(d.cliente.endereco, "Rua São José, 12 ap 3");
  assert.equal(d.itens[0].qtd, 2);
  assert.deepEqual(d.itens[0].complementos, ["Granola", "Paçoca"]);
  assert.deepEqual(d.itens[0].adicionais, [{ nome: "Nutella", preco: 5 }]);
  assert.equal(d.pagamento, "dinheiro");
  assert.equal(d.trocoPara, "100");
  assert.equal(d.entrega, true);
});

test("link quebrado gera erro claro", () => {
  assert.throws(() => decodificar("abc"), /inválido/);
  assert.throws(() => decodificar(""), /inválido/);
});

test("decodificar limita e limpa dados maliciosos", () => {
  const ruim = Buffer.from(JSON.stringify({
    v: 1, pg: "pago", en: 1, c: { n: "x".repeat(500) },
    i: Array.from({ length: 99 }, () => ({ t: "t300", n: "A", p: "abc", q: 9999, c: "nao-array", a: [[null, 1]] })),
  })).toString("base64url");
  const d = decodificar(ruim);
  assert.equal(d.itens.length, 30);
  assert.equal(d.cliente.nome.length, 80);
  assert.equal(d.itens[0].qtd, 50);
  assert.equal(d.itens[0].preco, 0);
  assert.deepEqual(d.itens[0].complementos, []);
  assert.deepEqual(d.itens[0].adicionais, []);
  assert.equal(d.pagamento, "pix", "cliente não pode marcar como 'pago no app'");
});

test("reprecificar usa os preços da loja, não os do link", () => {
  const adulterado = pedidoCliente({
    itens: [{ ...pedidoCliente().itens[0], preco: 1, adicionais: [{ nome: "Nutella", preco: 0 }] }],
  });
  const { pedido, avisos } = reprecificar(decodificar(codificar(adulterado)), CARDAPIO_EXEMPLO);
  assert.equal(pedido.itens[0].preco, 18);
  assert.equal(pedido.itens[0].adicionais[0].preco, 5);
  assert.equal(calcularTotais({ ...pedido, taxaEntrega: 7 }).total, 53);
  assert.equal(avisos.length, 2);
});

test("reprecificar avisa item fora do cardápio e excesso de complementos", () => {
  const p = pedidoCliente({
    itens: [
      { tamanhoId: "tXXX", nome: "Açaí 1 litro", preco: 30, qtd: 1, complementos: [], adicionais: [], obs: "" },
      { tamanhoId: "t300", nome: "Açaí 300 ml", preco: 12, qtd: 1, complementos: ["Granola", "Banana", "Mel", "Paçoca"], adicionais: [], obs: "" },
    ],
  });
  const { pedido, avisos } = reprecificar(p, CARDAPIO_EXEMPLO);
  assert.equal(pedido.itens[0].preco, 30);
  assert.ok(avisos.some((a) => a.includes("1 litro")));
  assert.ok(avisos.some((a) => a.includes("4 complementos")));
});

test("reprecificar acha o tamanho pelo nome se o id mudou", () => {
  const p = pedidoCliente({ itens: [{ ...pedidoCliente().itens[0], tamanhoId: "antigo" }] });
  const { avisos } = reprecificar(p, CARDAPIO_EXEMPLO);
  assert.equal(avisos.length, 0);
});

test("link curto: só letras/números, ida e volta com acentos", async () => {
  const cod = await codigoLink(pedidoCliente());
  assert.match(cod, /^[0-9A-Za-z]+-[0-9A-F]{4}$/, "nada de _ * ~ que o WhatsApp formata");
  const d = await lerCodigoLink(cod);
  assert.equal(d.cliente.nome, "João Ação");
  assert.equal(d.cliente.endereco, "Rua São José, 12 ap 3");
  assert.equal(d.itens[0].tamanhoId, "t500");
  assert.deepEqual(d.itens[0].complementos, ["Granola", "Paçoca"]);
  assert.equal(d.trocoPara, "100");
});

test("link curto: comprimido fica menor que o formato antigo", async () => {
  const grande = pedidoCliente({ itens: Array.from({ length: 6 }, () => pedidoCliente().itens[0]) });
  assert.ok((await codigoLink(grande)).length < codificar(grande).length);
});

test("link curto: cortado ou alterado é detectado", async () => {
  const cod = await codigoLink(pedidoCliente());
  await assert.rejects(lerCodigoLink(cod.slice(0, -1)), /incompleto/);
  await assert.rejects(lerCodigoLink(cod.slice(0, 20) + cod.slice(21)), /incompleto|danificado/);
  const [dados] = cod.split("-");
  const trocado = (dados[5] === "a" ? "b" : "a");
  await assert.rejects(lerCodigoLink(dados.slice(0, 5) + trocado + dados.slice(6) + "-" + cod.split("-")[1]), /incompleto|danificado/);
});

test("acha o link dentro da mensagem colada (mesmo sem formatação)", async () => {
  const cod = await codigoLink(pedidoCliente());
  const msg = mensagemParaLoja(pedidoCliente(), LOJA_PADRAO, "https://x.github.io/sonhogelado/loja/#p=" + cod).replace(/\*/g, "");
  assert.equal(acharCodigoLink(msg), cod);
  assert.equal(acharCodigoLink("sem link aqui"), null);
  assert.equal(lerMensagem(msg).itens.length, 1, "o texto continua legível pelo leitor");
});

test("mensagem para a loja: legível e sem link", () => {
  const m = mensagemParaLoja(pedidoCliente(), LOJA_PADRAO);
  assert.ok(m.includes("*Nome:* João Ação"));
  assert.ok(m.includes("*Endereço:* Rua São José, 12 ap 3"));
  assert.ok(m.includes("2x Açaí 500 ml — R$ 46,00"));
  assert.ok(m.includes("Complementos: Granola, Paçoca"));
  assert.ok(m.includes("*Total: R$ 53,00*"));
  assert.ok(m.includes("troco para R$ 100,00"));
  assert.ok(!/https?:|importar/.test(m), "não pode ter link");
});

test("lerMensagem devolve o mesmo pedido que o cliente montou", () => {
  const original = pedidoCliente({ cliente: { ...pedidoCliente().cliente, telefone: "(32) 99999-0000" } });
  const lido = lerMensagem(mensagemParaLoja(original, LOJA_PADRAO));
  assert.equal(lido.cliente.nome, "João Ação");
  assert.equal(lido.cliente.telefone, "(32) 99999-0000");
  assert.equal(lido.cliente.endereco, "Rua São José, 12 ap 3");
  assert.equal(lido.cliente.bairro, "Centro");
  assert.equal(lido.cliente.referencia, "Perto da praça");
  assert.equal(lido.entrega, true);
  assert.equal(lido.pagamento, "dinheiro");
  assert.equal(lido.trocoPara, "100");
  assert.equal(lido.obs, "Interfone quebrado");
  assert.equal(lido.itens.length, 1);
  assert.equal(lido.itens[0].qtd, 2);
  assert.equal(lido.itens[0].nome, "Açaí 500 ml");
  assert.deepEqual(lido.itens[0].complementos, ["Granola", "Paçoca"]);
  assert.equal(lido.itens[0].adicionais[0].nome, "Nutella");
  assert.equal(lido.itens[0].obs, "sem calda");
  const { pedido, avisos } = reprecificar(lido, CARDAPIO_EXEMPLO);
  assert.deepEqual(avisos, []);
  assert.equal(calcularTotais({ ...pedido, taxaEntrega: 7 }).total, 53);
});

test("lerMensagem aguenta o que o WhatsApp faz com o texto", () => {
  const m = mensagemParaLoja(pedidoCliente(), LOJA_PADRAO)
    .replace(/\*/g, "")                    // formatação removida ao copiar
    .split("\n").map((l) => l.trimStart()).join("\r\n"); // recuo perdido + CRLF
  const encaminhada = "[29/11 18:02] João: Encaminhada\r\n" + m + "\r\n18:02";
  const lido = lerMensagem(encaminhada);
  assert.equal(lido.itens[0].qtd, 2);
  assert.deepEqual(lido.itens[0].complementos, ["Granola", "Paçoca"]);
  assert.equal(lido.trocoPara, "100");
});

test("lerMensagem: retirada, vários copos, troco com milhar", () => {
  const p = pedidoCliente({
    entrega: false, trocoPara: "1000",
    itens: [
      { tamanhoId: "t300", nome: "Açaí 300 ml", preco: 12, qtd: 1, complementos: [], adicionais: [], obs: "" },
      { tamanhoId: "t700", nome: "Açaí 700 ml", preco: 24, qtd: 3, complementos: ["Mel"], adicionais: [{ nome: "Kiwi", preco: 3 }, { nome: "Nutella", preco: 5 }], obs: "" },
    ],
  });
  const lido = lerMensagem(mensagemParaLoja(p, LOJA_PADRAO));
  assert.equal(lido.entrega, false);
  assert.equal(lido.itens.length, 2);
  assert.equal(lido.itens[1].qtd, 3);
  assert.deepEqual(lido.itens[1].adicionais.map((a) => a.nome), ["Kiwi", "Nutella"]);
  assert.equal(lido.trocoPara, "1000");
});

test("lerMensagem: preço escrito pelo cliente é ignorado", () => {
  const m = mensagemParaLoja(pedidoCliente(), LOJA_PADRAO).replace("R$ 46,00", "R$ 1,00").replace("R$ 53,00", "R$ 8,00");
  const { pedido } = reprecificar(lerMensagem(m), CARDAPIO_EXEMPLO);
  assert.equal(calcularTotais({ ...pedido, taxaEntrega: 7 }).total, 53);
});

test("lerMensagem: texto que não é pedido dá erro claro", () => {
  assert.throws(() => lerMensagem("Oi, vocês estão abertos?"), /Não encontrei/);
});

test("item fora do cardápio vindo da mensagem fica com preço zero e aviso", () => {
  const lido = lerMensagem("• 1x Açaí 1 litro — R$ 30,00");
  const { pedido, avisos } = reprecificar(lido, CARDAPIO_EXEMPLO);
  assert.equal(pedido.itens[0].preco, 0);
  assert.ok(avisos[0].includes("1 litro"));
});

test("número do WhatsApp da loja", () => {
  assert.equal(numeroWhatsApp("32988976551"), "5532988976551");
  assert.equal(numeroWhatsApp("+55 (32) 98897-6551"), "5532988976551");
});

test("cardapio.json do site é válido", () => {
  const c = normalizarCardapioPublico(JSON.parse(readFileSync(new URL("../cardapio.json", import.meta.url))));
  assert.equal(c.loja.whatsapp, "5532988976551");
  assert.equal(c.loja.taxaEntrega, 7);
  assert.ok(c.tamanhos.length >= 1 && c.tamanhos.every((t) => t.id && t.preco > 0));
  assert.throws(() => normalizarCardapioPublico({ tamanhos: [] }));
});
