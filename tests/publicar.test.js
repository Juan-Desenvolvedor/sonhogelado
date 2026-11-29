import { test } from "node:test";
import assert from "node:assert/strict";
import {
  montarCardapioPublico, validarCardapioPublico, publicarCardapio, testarAcesso,
  lerConfig, salvarConfig, apagarConfig,
} from "../js/publicar.js";
import { normalizarCardapioPublico } from "../js/pedidoweb.js";
import { estadoInicial } from "../js/store.js";

test("cardápio público sai do estado do app e é aceito pela página do cliente", () => {
  const e = estadoInicial();
  e.loja.aberto = false;
  e.loja.aviso = "Hoje até 22h";
  const c = montarCardapioPublico(e);
  assert.equal(c.loja.whatsapp, "32988976551");
  assert.equal(c.loja.aberto, false);
  assert.equal(c.loja.aviso, "Hoje até 22h");
  assert.deepEqual(validarCardapioPublico(c), []);
  const lido = normalizarCardapioPublico(JSON.parse(JSON.stringify(c)));
  assert.equal(lido.loja.whatsapp, "5532988976551");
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

function fakeFetch(respostas) {
  const chamadas = [];
  const fn = async (url, opts = {}) => {
    chamadas.push({ url, opts });
    const r = respostas.shift();
    return { status: r.status, json: async () => r.body || {} };
  };
  fn.chamadas = chamadas;
  return fn;
}

test("publicar: lê o sha atual e envia o arquivo em base64 (UTF-8)", async () => {
  const f = fakeFetch([{ status: 200, body: { sha: "abc123" } }, { status: 200, body: { commit: { sha: "c1" } } }]);
  const r = await publicarCardapio({ loja: { nome: "Açaí" } }, { token: "tok", fetchFn: f });
  assert.equal(r.commit, "c1");
  const put = f.chamadas[1];
  assert.equal(put.opts.method, "PUT");
  assert.equal(put.opts.headers.Authorization, "Bearer tok");
  const corpo = JSON.parse(put.opts.body);
  assert.equal(corpo.sha, "abc123");
  assert.equal(corpo.branch, "main");
  assert.equal(JSON.parse(Buffer.from(corpo.content, "base64").toString("utf8")).loja.nome, "Açaí");
  assert.ok(f.chamadas[0].url.includes("/repos/Juan-Desenvolvedor/sonhogelado/contents/cardapio.json"));
});

test("publicar: arquivo novo (404) vai sem sha", async () => {
  const f = fakeFetch([{ status: 404 }, { status: 201, body: { commit: { sha: "c2" } } }]);
  await publicarCardapio({}, { token: "t", fetchFn: f });
  assert.equal(JSON.parse(f.chamadas[1].opts.body).sha, undefined);
});

test("publicar: erros viram mensagens claras", async () => {
  await assert.rejects(publicarCardapio({}, { token: "" }), /código de acesso/);
  await assert.rejects(publicarCardapio({}, { token: "t", fetchFn: fakeFetch([{ status: 401 }]) }), /venceu/);
  await assert.rejects(publicarCardapio({}, { token: "t", fetchFn: fakeFetch([{ status: 200, body: { sha: "x" } }, { status: 409 }]) }), /de novo/);
  await assert.rejects(publicarCardapio({}, { token: "t", fetchFn: async () => { throw new Error("off"); } }), /internet/);
  await assert.rejects(publicarCardapio({}, { token: "t", repo: "ruim/../x y" }), /inválido/);
});

test("testar acesso exige permissão de escrita", async () => {
  assert.equal(await testarAcesso({ token: "t", fetchFn: fakeFetch([{ status: 200, body: { permissions: { push: true } } }]) }), true);
  await assert.rejects(testarAcesso({ token: "t", fetchFn: fakeFetch([{ status: 200, body: { permissions: { push: false } } }]) }), /permissão/);
});

test("token fica num lugar separado do backup", () => {
  const mem = { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, v); }, removeItem(k) { this.m.delete(k); } };
  salvarConfig({ token: "segredo" }, mem);
  assert.equal(lerConfig(mem).token, "segredo");
  assert.ok(![...mem.m.keys()].includes("sonhogelado.v1"));
  apagarConfig(mem);
  assert.deepEqual(lerConfig(mem), {});
});

test("configuração antiga (repositório termica-58) passa a usar o nome novo", () => {
  const mem = { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, v); }, removeItem(k) { this.m.delete(k); } };
  salvarConfig({ token: "t", repo: "Juan-Desenvolvedor/termica-58" }, mem);
  assert.equal(lerConfig(mem).repo, "Juan-Desenvolvedor/sonhogelado");
});
