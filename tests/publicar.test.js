import { test } from "node:test";
import assert from "node:assert/strict";
import {
  montarCardapioPublico, validarCardapioPublico, assinatura, decidirSincronia, aplicarPublicado,
  buscarCardapioPublicado, lerBase, salvarBase,
} from "../js/publicar.js";
import { normalizarCardapioPublico } from "../js/pedidoweb.js";
import { estadoInicial } from "../js/store.js";

const comPreco = (preco) => {
  const e = estadoInicial();
  e.cardapio.tamanhos[0].preco = preco;
  return e;
};
const publico = (preco) => montarCardapioPublico(comPreco(preco));

test("cardápio público sai do estado do app e é aceito pela página do cliente", () => {
  const e = estadoInicial();
  e.loja.aberto = false;
  e.loja.aviso = "Hoje até 22h";
  const c = montarCardapioPublico(e);
  assert.equal(c.loja.whatsapp, "32991158017");
  assert.equal(c.loja.aberto, false);
  assert.equal(c.loja.aviso, "Hoje até 22h");
  assert.deepEqual(validarCardapioPublico(c), []);
  const lido = normalizarCardapioPublico(JSON.parse(JSON.stringify(c)));
  assert.equal(lido.loja.whatsapp, "5532991158017");
  assert.equal(lido.loja.aberto, false);
  assert.equal(lido.tamanhos.length, 3);
});

test("validação bloqueia cardápio sem preço, sem WhatsApp ou com tamanho repetido", () => {
  const e = estadoInicial();
  e.cardapio.tamanhos[0].preco = 0;
  e.cardapio.tamanhos[1].id = e.cardapio.tamanhos[2].id;
  e.loja.whatsappPedidos = "123";
  e.loja.telefone = "";
  assert.equal(validarCardapioPublico(montarCardapioPublico(e)).length, 3);
});

// ---------- decisão entre o cardápio deste aparelho e o publicado ----------
test("sincronia: nada publicado ainda não mexe no aparelho", () => {
  assert.equal(decidirSincronia({ nuvem: null, local: publico(13), base: null }), "nao-publicado");
});

test("sincronia: cardápios iguais", () => {
  assert.equal(decidirSincronia({ nuvem: publico(13), local: publico(13), base: null }), "igual");
});

test("sincronia: aparelho sem mudança própria recebe o novo", () => {
  assert.equal(decidirSincronia({ nuvem: publico(15), local: publico(12), base: assinatura(publico(12)) }), "aplicar");
});

test("sincronia: aparelho que nunca publicou nem recebeu não perde o que tem", () => {
  assert.equal(decidirSincronia({ nuvem: publico(12), local: publico(15), base: null }), "conflito");
});

test("sincronia: mudança local ainda não publicada não é apagada", () => {
  assert.equal(decidirSincronia({ nuvem: publico(20), local: publico(15), base: assinatura(publico(12)) }), "conflito");
});

test("aplicar o publicado deixa o aparelho igual e preserva o que é só dele", () => {
  const origem = comPreco(15);
  Object.assign(origem.loja, { taxaEntrega: 9, aviso: "Promoção", aberto: false, pixChave: "32900000000", pixNome: "Loja Teste", whatsappPedidos: "(32) 98888-7777" });
  const destino = estadoInicial();
  destino.loja.rodape = "Só deste aparelho";
  const novo = aplicarPublicado(destino, montarCardapioPublico(origem));
  assert.equal(assinatura(montarCardapioPublico(novo)), assinatura(montarCardapioPublico(origem)));
  assert.equal(novo.loja.rodape, "Só deste aparelho");
  assert.equal(novo.loja.whatsappPedidos, "32988887777");
  assert.equal(novo.cardapio.tamanhos[0].preco, 15);
  assert.equal(destino.loja.taxaEntrega, 7, "não altera o estado recebido");
});

test("aplicar o publicado sem Pix tira a chave do aparelho", () => {
  const origem = estadoInicial();
  origem.loja.pixChave = "";
  const novo = aplicarPublicado(estadoInicial(), montarCardapioPublico(origem));
  assert.equal(novo.loja.pixChave, "");
});

test("base sincronizada fica guardada no aparelho", () => {
  const mem = { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, v); } };
  assert.equal(lerBase(mem), null);
  salvarBase(publico(12), mem);
  assert.equal(lerBase(mem), assinatura(publico(12)));
});

// ---------- leitura do cardápio publicado (cliente) ----------
function fakeFetch(...respostas) {
  const fn = async (url) => {
    fn.urls.push(url);
    const r = respostas.shift();
    if (r instanceof Error) throw r;
    return { status: r.status, ok: r.status === 200, json: async () => r.body };
  };
  fn.urls = [];
  return fn;
}
const documento = (c) => ({ status: 200, body: { fields: { v: { integerValue: "1" }, json: { stringValue: JSON.stringify(c) } } } });
const nuvem = { projectId: "proj", apiKey: "chave" };

test("cliente lê o cardápio do Firebase", async () => {
  const f = fakeFetch(documento(publico(15)));
  const c = await buscarCardapioPublicado({ nuvem, fetchFn: f, espera: 0 });
  assert.equal(c.tamanhos[0].preco, 15);
  assert.equal(f.urls.length, 1);
  assert.match(f.urls[0], /projects\/proj\/databases\/\(default\)\/documents\/publico\/cardapio\?key=chave$/);
});

for (const status of [403, 404]) {
  test(`antes da primeira publicação (${status}) usa o cardapio.json`, async () => {
    const f = fakeFetch({ status }, { status: 200, body: publico(12) });
    const c = await buscarCardapioPublicado({ nuvem, arquivo: "../cardapio.json", fetchFn: f, espera: 0 });
    assert.equal(c.tamanhos[0].preco, 12);
    assert.equal(f.urls[1], "../cardapio.json");
  });
}

test("falha passageira tenta de novo", async () => {
  const f = fakeFetch(new Error("off"), documento(publico(15)));
  assert.equal((await buscarCardapioPublicado({ nuvem, fetchFn: f, espera: 0 })).tamanhos[0].preco, 15);
});

test("Firebase fora do ar dá erro, nunca o preço antigo do cardapio.json", async () => {
  const f = fakeFetch({ status: 503 }, { status: 503 }, { status: 200, body: publico(12) });
  await assert.rejects(buscarCardapioPublicado({ nuvem, fetchFn: f, espera: 0 }));
  assert.ok(f.urls.every((u) => u.includes("firestore")), f.urls.join());
});

test("sem Firebase configurado lê só o cardapio.json", async () => {
  const f = fakeFetch({ status: 200, body: publico(12) });
  await buscarCardapioPublicado({ nuvem: null, fetchFn: f });
  assert.deepEqual(f.urls, ["cardapio.json"]);
});
