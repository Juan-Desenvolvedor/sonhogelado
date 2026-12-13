import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../js/store.js";
import { Sincronizador, serieDoAparelho, normalizarUrl, testarServidor, salvarSync, lerSync } from "../js/sync.js";
import { numeroFormatado, numeroDoPedido, mensagemWhatsApp, resumoDia, LOJA_PADRAO } from "../js/pedido.js";

class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

const TOKEN = "codigo-de-teste-1234567890";

/** Servidor de mentira com as mesmas regras do servidor/servidor.py. */
function servidorFalso({ limite = 500 } = {}) {
  const banco = new Map(); // id -> { seq, atualizado, dados }
  let seq = 0;
  let fora = false;
  const fetchFn = async (url, opts) => {
    if (fora) throw new TypeError("Failed to fetch");
    const resp = (status, body) => ({ ok: status === 200, status, json: async () => body });
    if (opts.headers.Authorization !== "Bearer " + TOKEN) return resp(401, { ok: false, erro: "Código de acesso errado." });
    const caminho = new URL(url).pathname;
    if (caminho === "/api/saude") return resp(200, { ok: true, versao: "1.0.0", pedidos: banco.size });
    const { desde, pedidos } = JSON.parse(opts.body);
    for (const p of pedidos) {
      const atual = banco.get(p.id);
      if (atual && p.atualizadoEm <= atual.atualizado) continue;
      banco.set(p.id, { seq: ++seq, atualizado: p.atualizadoEm, dados: JSON.parse(JSON.stringify(p)) });
    }
    const novos = [...banco.values()].filter((x) => x.seq > desde).sort((a, b) => a.seq - b.seq);
    const pagina = novos.slice(0, limite);
    return resp(200, {
      ok: true, pedidos: pagina.map((x) => x.dados), mais: novos.length > limite,
      cursor: pagina.length ? pagina[pagina.length - 1].seq : desde,
    });
  };
  return { fetchFn, banco, desligar: (v = true) => { fora = v; } };
}

function aparelho(servidor, relogio) {
  const storage = new MemStorage();
  salvarSync({ url: "https://servidor.exemplo", token: TOKEN }, storage);
  const store = new Store(storage);
  const sync = new Sincronizador({ store, storage, fetchFn: servidor.fetchFn, agora: () => relogio.agora });
  return { store, sync, storage };
}

const pedido = (nome = "Ana") => ({
  origem: "whatsapp", entrega: false, pagamento: "pix", cliente: { nome },
  itens: [{ nome: "Açaí 500 ml", preco: 18, qtd: 1, complementos: [], adicionais: [] }],
});

// ---------- numeração ----------
test("número com série: #005 no PC e C-005 no celular", () => {
  assert.equal(numeroFormatado(5), "#005");
  assert.equal(numeroFormatado(5, "C"), "C-005");
  assert.equal(numeroDoPedido({ numero: 12, serie: "C" }), "C-012");
  assert.match(mensagemWhatsApp({ ...pedido(), numero: 3, serie: "C", cliente: { nome: "Ana" } }, LOJA_PADRAO), /Pedido C-003 confirmado/);
});

test("cada série conta separado e não repete número que veio de outro aparelho", () => {
  const s = new Store(new MemStorage());
  const d = new Date(2026, 11, 13, 15);
  assert.equal(s.adicionarPedido(pedido(), d).numero, 1);
  assert.equal(s.adicionarPedido(pedido(), d, "C").numero, 1);
  assert.equal(s.adicionarPedido(pedido(), d, "C").numero, 2);
  assert.equal(s.adicionarPedido(pedido(), d).numero, 2);
  // chegou do outro aparelho um C-007: o próximo C é 8
  s.mesclar([{ ...s.estado.pedidos[1], id: "x-C7", numero: 7 }], d);
  assert.equal(s.proximoNumero(d, "C"), 8);
  assert.equal(s.proximoNumero(d, ""), 3);
});

test("a série do aparelho: sem sincronização é sempre a normal", () => {
  assert.equal(serieDoAparelho({}, false), "");
  const cfg = { url: "https://x", token: "t" };
  assert.equal(serieDoAparelho(cfg, true), "", "PC com a ponte USB numera #001");
  assert.equal(serieDoAparelho(cfg, false), "C", "celular numera C-001");
  assert.equal(serieDoAparelho({ ...cfg, papel: "principal" }, false), "");
  assert.equal(serieDoAparelho({ ...cfg, papel: "celular" }, true), "C");
});

test("endereço do servidor precisa ser https", () => {
  assert.equal(normalizarUrl("https://loja.exemplo/ "), "https://loja.exemplo");
  assert.equal(normalizarUrl(""), "");
  assert.equal(normalizarUrl("http://localhost:8090/"), "http://localhost:8090");
  assert.throws(() => normalizarUrl("http://loja.exemplo"), /https/);
  assert.throws(() => normalizarUrl("loja.exemplo"), /https/);
});

// ---------- sincronização ----------
test("pedido do celular aparece no PC e o fechamento soma os dois", async () => {
  const srv = servidorFalso();
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const pc = aparelho(srv, relogio);
  const cel = aparelho(srv, relogio);
  pc.store.adicionarPedido(pedido("Bia"), relogio.agora);
  cel.store.adicionarPedido(pedido("Caio"), relogio.agora, "C");
  await pc.sync.sincronizar();
  const r = await cel.sync.sincronizar();
  assert.deepEqual(r, { enviados: 1, recebidos: 1 });
  await pc.sync.sincronizar();
  for (const a of [pc, cel]) {
    assert.deepEqual(a.store.estado.pedidos.map(numeroDoPedido).sort(), ["#001", "C-001"]);
    assert.equal(resumoDia(a.store.estado.pedidos).total, 36);
    assert.equal(a.sync.pendentes(), 0, "o que veio do servidor não volta");
  }
});

test("cancelar no celular cancela no PC", async () => {
  const srv = servidorFalso();
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const pc = aparelho(srv, relogio);
  const cel = aparelho(srv, relogio);
  const p = pc.store.adicionarPedido(pedido(), relogio.agora);
  await pc.sync.sincronizar();
  await cel.sync.sincronizar();
  relogio.agora = new Date("2026-12-13T15:05:00Z");
  cel.store.atualizarPedido(p.id, { cancelado: true }, relogio.agora);
  assert.equal(cel.sync.pendentes(), 1);
  await cel.sync.sincronizar();
  await pc.sync.sincronizar();
  assert.equal(pc.store.estado.pedidos[0].cancelado, true);
  assert.equal(resumoDia(pc.store.estado.pedidos).total, 0);
});

test("sem internet: o pedido espera e vai quando a conexão volta", async () => {
  const srv = servidorFalso();
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const cel = aparelho(srv, relogio);
  cel.store.adicionarPedido(pedido(), relogio.agora, "C");
  srv.desligar();
  await assert.rejects(cel.sync.sincronizar(), /Sem conexão/);
  assert.match(cel.sync.situacao(), /Sem sincronizar: Sem conexão.*1 pedido esperando/);
  srv.desligar(false);
  await cel.sync.sincronizar();
  assert.equal(srv.banco.size, 1);
  assert.match(cel.sync.situacao(), /^Sincronizado às \d\d:\d\d\.$/);
});

test("pedido alterado durante o envio continua pendente", async () => {
  const srv = servidorFalso();
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const pc = aparelho(srv, relogio);
  const p = pc.store.adicionarPedido(pedido(), relogio.agora);
  const original = srv.fetchFn;
  pc.sync.fetchFn = async (...a) => {
    pc.store.atualizarPedido(p.id, { cancelado: true }, new Date("2026-12-13T15:00:01Z"));
    return original(...a);
  };
  await pc.sync.sincronizar();
  assert.equal(pc.sync.pendentes(), 1);
  pc.sync.fetchFn = original;
  await pc.sync.sincronizar();
  assert.equal(pc.sync.pendentes(), 0);
  assert.equal([...srv.banco.values()][0].dados.cancelado, true);
});

test("recebe em páginas e envia em lotes", async () => {
  const srv = servidorFalso({ limite: 2 });
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const pc = aparelho(srv, relogio);
  for (let i = 0; i < 5; i++) pc.store.adicionarPedido(pedido(), relogio.agora);
  await pc.sync.sincronizar();
  const cel = aparelho(srv, relogio);
  const r = await cel.sync.sincronizar();
  assert.equal(r.recebidos, 5);
});

test("duas chamadas ao mesmo tempo viram uma rodada só", async () => {
  const srv = servidorFalso();
  let chamadas = 0;
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const pc = aparelho(srv, relogio);
  pc.sync.fetchFn = (...a) => { chamadas++; return srv.fetchFn(...a); };
  await Promise.all([pc.sync.sincronizar(), pc.sync.sincronizar()]);
  assert.equal(chamadas, 1);
});

test("código errado e sincronização desligada", async () => {
  const srv = servidorFalso();
  await assert.rejects(testarServidor({ url: "https://s.exemplo", token: "errado" }, srv.fetchFn), /Código de acesso errado/);
  assert.equal((await testarServidor({ url: "https://s.exemplo/", token: TOKEN }, srv.fetchFn)).ok, true);
  const storage = new MemStorage();
  const s = new Sincronizador({ store: new Store(storage), storage, fetchFn: srv.fetchFn });
  assert.equal(await s.sincronizar(), null);
  assert.equal(s.situacao(), "Sincronização desligada.");
  assert.deepEqual(lerSync(storage), {});
});

test("o código de acesso do servidor não vai no backup", () => {
  const storage = new MemStorage();
  salvarSync({ url: "https://s.exemplo", token: TOKEN }, storage);
  assert.ok(!new Store(storage).exportar().includes(TOKEN));
});

test("trocar de servidor manda tudo de novo", async () => {
  const srv = servidorFalso();
  const relogio = { agora: new Date("2026-12-13T15:00:00Z") };
  const pc = aparelho(srv, relogio);
  pc.store.adicionarPedido(pedido(), relogio.agora);
  await pc.sync.sincronizar();
  assert.equal(pc.sync.pendentes(), 0);
  pc.store.esquecerEnvios();
  assert.equal(pc.sync.pendentes(), 1);
});
