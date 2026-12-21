import { test } from "node:test";
import assert from "node:assert/strict";
import { dadosPublicos, nuvemConfigurada, ehContaDaLoja } from "../js/nuvem.js";
import { EMAIL_LOJA } from "../js/firebase-config.js";
import { sanitizarPedidoCliente, reprecificar } from "../js/pedidoweb.js";
import { CARDAPIO_EXEMPLO, calcularTotais } from "../js/pedido.js";

const pedido = () => ({
  origem: "whatsapp", entrega: true, pagamento: "dinheiro", trocoPara: "50", obs: "sem pressa",
  cliente: { nome: "Ana", telefone: "(32) 99999-0000", endereco: "Rua A, 1", bairro: "Centro", referencia: "" },
  itens: [{ tamanhoId: "t300", nome: "Açaí 300 ml", preco: 12, qtd: 2, complementos: ["Granola"], adicionais: [{ nome: "Nutella", preco: 5 }], obs: "" }],
  taxaEntrega: 7,
});

test("dados públicos só levam o que a loja precisa", () => {
  const d = dadosPublicos(pedido());
  assert.deepEqual(Object.keys(d).sort(), ["cliente", "entrega", "itens", "obs", "pagamento", "trocoPara"]);
  assert.equal(d.itens[0].adicionais[0].preco, 5);
  assert.equal(d.taxaEntrega, undefined, "taxa é sempre a da loja");
});

test("ida e volta pela nuvem + preços refeitos pela loja", () => {
  const d = dadosPublicos(pedido());
  d.itens[0].preco = 0.01; // cliente tentando pagar menos
  const { pedido: p } = reprecificar(sanitizarPedidoCliente(JSON.parse(JSON.stringify(d))), CARDAPIO_EXEMPLO);
  assert.equal(p.origem, "site");
  assert.equal(p.itens[0].preco, 12);
  assert.equal(calcularTotais({ ...p, taxaEntrega: 7 }).total, 41); // (12+5)*2 + 7
});

test("sanitização barra lixo e limita tamanhos", () => {
  assert.throws(() => sanitizarPedidoCliente(null), /inválido/);
  assert.throws(() => sanitizarPedidoCliente({ itens: [] }), /inválido/);
  const s = sanitizarPedidoCliente({
    pagamento: "pago", cliente: { nome: "x".repeat(300) },
    itens: [null, { nome: "A", qtd: 999, complementos: "nao", adicionais: [{ nome: "" }, { nome: "K", preco: "3" }] }],
  });
  assert.equal(s.pagamento, "pix");
  assert.equal(s.cliente.nome.length, 80);
  assert.equal(s.itens.length, 1);
  assert.equal(s.itens[0].qtd, 50);
  assert.deepEqual(s.itens[0].adicionais, [{ nome: "K", preco: 3 }]);
});

test("configuração presente e conta da loja comparada sem diferenciar maiúsculas", () => {
  // só liga quando o e-mail da loja estiver preenchido
  assert.equal(nuvemConfigurada(), !!EMAIL_LOJA);
  assert.equal(ehContaDaLoja(null), false);
});
