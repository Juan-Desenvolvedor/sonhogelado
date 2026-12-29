import { test } from "node:test";
import assert from "node:assert/strict";
import { crc16, gerarPix, normalizarChave, cpfValido, limparTexto } from "../js/pix.js";
import {
  calcularTotais, subtotalItem, validarItem, validarPedido, viaMontagem, viaEntrega,
  viasDoPedido, mensagemWhatsApp, linkWhatsApp, resumoDia, viaFechamento, brl,
  LOJA_PADRAO, CARDAPIO_EXEMPLO,
} from "../js/pedido.js";
import { Store, normalizar, hojeISO } from "../js/store.js";

// ---------- Pix ----------
test("CRC16-CCITT: vetor padrão '123456789' = 29B1", () => {
  assert.equal(crc16("123456789"), "29B1");
});

test("CRC16 bate com o exemplo oficial do manual do BR Code (Bacen)", () => {
  const ex = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000" +
    "5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304";
  assert.equal(crc16(ex), "1D3D");
});

test("chave telefone vira +55, CPF válido fica só números", () => {
  assert.equal(normalizarChave("32988976551"), "+5532988976551");
  assert.equal(normalizarChave("(32) 98897-6551"), "+5532988976551");
  assert.equal(cpfValido("52998224725"), true);
  assert.equal(normalizarChave("529.982.247-25"), "52998224725");
  assert.equal(normalizarChave("Loja@Email.com"), "loja@email.com");
});

test("nome e cidade sem acento, em maiúsculas e no limite", () => {
  assert.equal(limparTexto("Sonho Gelado Açaí", 25), "SONHO GELADO ACAI");
  assert.equal(limparTexto("Juiz de Fora", 15), "JUIZ DE FORA");
});

test("BR Code da loja: campos e CRC corretos", () => {
  const c = gerarPix({ chave: "32988976551", nome: "Sonho Gelado Açaí", cidade: "Juiz de Fora", valor: 25, txid: "PED001" });
  assert.ok(c.startsWith("000201"));
  assert.ok(c.includes("0014br.gov.bcb.pix0114+5532988976551"));
  assert.ok(c.includes("540525.00"));
  assert.ok(c.includes("5917SONHO GELADO ACAI"));
  assert.ok(c.includes("6012JUIZ DE FORA"));
  assert.ok(c.includes("62100506PED001"));
  assert.equal(c.slice(-4), crc16(c.slice(0, -4)));
});

test("sem valor, o campo 54 não aparece", () => {
  assert.ok(!gerarPix({ chave: "a@b.com", nome: "X", cidade: "Y" }).includes("5404"));
});

// ---------- Pedido ----------
const item = (o = {}) => ({
  tamanhoId: "t500", nome: "Açaí 500 ml", preco: 18, qtd: 1,
  complementos: ["Granola", "Banana"], adicionais: [{ nome: "Nutella", preco: 5 }], obs: "", ...o,
});
const pedido = (o = {}) => ({
  numero: 1, criadoEm: "2026-11-29T19:30:00.000Z", origem: "whatsapp", entrega: true, taxaEntrega: 7,
  cliente: { nome: "Maria", telefone: "32999990000", endereco: "Rua A, 10", bairro: "Centro", referencia: "" },
  itens: [item()], pagamento: "pix", trocoPara: "", obs: "", ...o,
});

test("subtotal do item = (preço + adicionais) × quantidade", () => {
  assert.equal(subtotalItem(item()), 23);
  assert.equal(subtotalItem(item({ qtd: 2 })), 46);
});

test("totais com taxa de entrega e troco", () => {
  const t = calcularTotais(pedido({ pagamento: "dinheiro", trocoPara: "50" }));
  assert.deepEqual(t, { subtotal: 23, taxa: 7, total: 30, trocoPara: 50, troco: 20 });
});

test("retirada não cobra taxa", () => {
  assert.equal(calcularTotais(pedido({ entrega: false })).total, 23);
});

test("arredondamento de centavos não acumula erro", () => {
  const p = pedido({ itens: [item({ preco: 0.1, adicionais: [{ nome: "x", preco: 0.2 }], qtd: 3 })], entrega: false });
  assert.equal(calcularTotais(p).total, 0.9);
});

test("limite de complementos grátis", () => {
  const t = CARDAPIO_EXEMPLO.tamanhos[0]; // 300 ml, 3 grátis
  assert.equal(validarItem(item({ complementos: ["a", "b", "c"] }), t).length, 0);
  assert.equal(validarItem(item({ complementos: ["a", "b", "c", "d"] }), t).length, 1);
  assert.equal(validarItem(item(), undefined).length, 1);
});

test("validação do pedido", () => {
  assert.deepEqual(validarPedido(pedido()), []);
  assert.equal(validarPedido(pedido({ itens: [] })).length, 1);
  assert.equal(validarPedido(pedido({ cliente: { nome: "", endereco: "" } })).length, 1);
  assert.equal(validarPedido(pedido({ pagamento: "dinheiro", trocoPara: "10" })).length, 1);
  assert.equal(validarPedido(pedido({ origem: "ifood", codigoIfood: "" })).length, 1);
});

const txt = (bytes) => Buffer.from(bytes).toString("latin1");

test("via de montagem tem número, itens e complementos", () => {
  const s = txt(viaMontagem(pedido()));
  assert.ok(s.includes("#001"));
  assert.ok(s.includes("1x A\xe7a\xed 500 ml"));
  assert.ok(s.includes("+ Granola") && s.includes("++ Nutella"));
  assert.ok(!s.includes("R$"), "via da cozinha não mostra preços");
});

test("via de entrega tem endereço, total e QR Pix", () => {
  const s = txt(viaEntrega(pedido(), LOJA_PADRAO, null));
  assert.ok(s.includes("Rua A, 10 - Centro"));
  assert.ok(s.includes("R$ 30,00"));
  assert.ok(s.includes("PAGUE COM PIX"));
  assert.ok(s.includes("br.gov.bcb.pix"));
});

test("via de entrega com dinheiro mostra o troco", () => {
  const s = txt(viaEntrega(pedido({ pagamento: "dinheiro", trocoPara: "50" }), LOJA_PADRAO, null));
  assert.ok(s.includes("LEVAR DE TROCO") && s.includes("R$ 20,00"));
  assert.ok(!s.includes("br.gov.bcb.pix"));
});

test("via de entrega com logo usa raster", () => {
  const logo = { pixels: new Uint8Array(16 * 300), largura: 16, altura: 300 };
  const b = [...viaEntrega(pedido(), LOJA_PADRAO, logo)];
  const rasters = b.filter((v, i) => v === 0x1d && b[i + 1] === 0x76 && b[i + 2] === 0x30).length;
  assert.equal(rasters, 2, "300 linhas viram 2 faixas (255 + 45)");
});

test("pedido iFood imprime só a comanda", () => {
  const vias = viasDoPedido(pedido({ origem: "ifood", codigoIfood: "4821" }), LOJA_PADRAO, null);
  assert.equal(vias.length, 1);
  assert.ok(txt(vias[0]).includes("IFOOD 4821"));
});

test("pedido WhatsApp imprime montagem + entrega", () => {
  assert.equal(viasDoPedido(pedido(), LOJA_PADRAO, null).length, 2);
  assert.equal(viasDoPedido(pedido(), { ...LOJA_PADRAO, imprimirMontagem: false }, null).length, 1);
});

test("mensagem e link do WhatsApp", () => {
  const m = mensagemWhatsApp(pedido(), LOJA_PADRAO);
  assert.ok(m.includes("Pedido #001") && m.includes("*Total: R$ 30,00*") && m.includes("br.gov.bcb.pix"));
  const l = linkWhatsApp("(32) 99999-0000", "oi & tchau");
  assert.equal(l, "https://wa.me/5532999990000?text=oi%20%26%20tchau");
});

test("resumo do dia ignora cancelados", () => {
  const r = resumoDia([pedido(), pedido({ pagamento: "dinheiro" }), pedido({ cancelado: true })]);
  assert.equal(r.qtd, 2);
  assert.equal(r.total, 60);
  assert.equal(r.taxas, 14);
  assert.deepEqual(r.porPagamento, { pix: 30, dinheiro: 30 });
  assert.equal(r.cancelados, 1);
  assert.ok(txt(viaFechamento([pedido()], LOJA_PADRAO)).includes("TOTAL DO DIA"));
});

test("brl formata em reais", () => {
  assert.equal(brl(7), "R$ 7,00");
  assert.equal(brl(12.5), "R$ 12,50");
});

// ---------- Store ----------
class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

test("store: numeração reinicia a cada dia e persiste", () => {
  const mem = new MemStorage();
  const s = new Store(mem);
  const d1 = new Date(2026, 10, 29, 15);
  assert.equal(s.adicionarPedido(pedido(), d1).numero, 1);
  assert.equal(s.adicionarPedido(pedido(), d1).numero, 2);
  assert.equal(s.adicionarPedido(pedido(), new Date(2026, 10, 30, 10)).numero, 1);
  const s2 = new Store(mem);
  assert.equal(s2.estado.pedidos.length, 3);
  assert.equal(s2.pedidosDoDia(hojeISO(d1)).length, 2);
});

test("store: apaga histórico com mais de 60 dias", () => {
  const s = new Store(new MemStorage());
  s.adicionarPedido(pedido(), new Date(2026, 0, 1));
  s.adicionarPedido(pedido(), new Date(2026, 10, 29));
  assert.equal(s.estado.pedidos.length, 1);
});

test("store: backup exporta e importa", () => {
  const a = new Store(new MemStorage());
  a.estado.loja.taxaEntrega = 9;
  a.adicionarPedido(pedido());
  const b = new Store(new MemStorage());
  b.importar(a.exportar());
  assert.equal(b.estado.loja.taxaEntrega, 9);
  assert.equal(b.estado.pedidos.length, 1);
  assert.throws(() => b.importar("{}"));
  assert.throws(() => b.importar("não é json"));
});

test("store: dados corrompidos voltam ao padrão sem quebrar", () => {
  const mem = new MemStorage();
  mem.setItem("sonhogelado.v1", "{quebrado");
  const s = new Store(mem);
  assert.equal(s.estado.loja.nome, "Sonho Gelado Açaí");
  assert.equal(normalizar({ loja: { taxaEntrega: 3 } }).loja.nome, "Sonho Gelado Açaí");
});

test("loja padrão vem com a chave Pix e taxa de R$ 7", () => {
  assert.equal(LOJA_PADRAO.pixChave, "64216395000147");
  assert.equal(LOJA_PADRAO.taxaEntrega, 7);
});

test("store: backup não aceita logo que não seja imagem embutida", () => {
  assert.equal(normalizar({ loja: { logoDataUrl: "javascript:alert(1)" } }).loja.logoDataUrl, undefined);
  assert.ok(normalizar({ loja: { logoDataUrl: "data:image/png;base64,AAAA" } }).loja.logoDataUrl);
});
