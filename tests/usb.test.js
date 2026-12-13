import { test } from "node:test";
import assert from "node:assert/strict";
import { ImpressoraUSB, detectarPonte } from "../js/usb.js";

function fakeFetch(rotas) {
  const chamadas = [];
  const fn = async (url, opts = {}) => {
    chamadas.push({ url, opts });
    const rota = new URL(url).pathname;
    const r = typeof rotas[rota] === "function" ? rotas[rota](opts) : rotas[rota];
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  fn.chamadas = chamadas;
  return fn;
}

const ponteOk = { status: 200, body: { ok: true, impressora: true, dispositivo: "/dev/usb/lp0", versao: "1.0.0" } };

test("detecta a ponte quando ela responde", async () => {
  assert.equal((await detectarPonte(undefined, fakeFetch({ "/status": ponteOk }))).dispositivo, "/dev/usb/lp0");
  assert.equal(await detectarPonte(undefined, fakeFetch({ "/status": new TypeError("offline") })), null);
});

test("conectar: mensagens claras sem ponte ou sem impressora", async () => {
  const semPonte = new ImpressoraUSB({ fetchFn: fakeFetch({ "/status": new TypeError("x") }) });
  await assert.rejects(semPonte.conectar(), /serviço de impressão/);
  const semImp = new ImpressoraUSB({ fetchFn: fakeFetch({ "/status": { status: 200, body: { ok: true, impressora: false } } }) });
  await assert.rejects(semImp.conectar(), /não encontrada/);
  assert.equal(semImp.conectada, false);
});

test("imprime enviando os bytes crus e emite conectada", async () => {
  const f = fakeFetch({ "/status": ponteOk, "/imprimir": { status: 200, body: { ok: true } } });
  const imp = new ImpressoraUSB({ fetchFn: f });
  let conectou = 0;
  imp.addEventListener("conectada", () => conectou++);
  await imp.conectar();
  await imp.enviarVias([Uint8Array.of(0x1b, 0x40, 0x41), Uint8Array.of(0x42)], 0);
  const envios = f.chamadas.filter((c) => c.url.endsWith("/imprimir"));
  assert.equal(envios.length, 2);
  assert.deepEqual([...envios[0].opts.body], [0x1b, 0x40, 0x41]);
  assert.equal(envios[0].opts.headers["Content-Type"], "application/octet-stream");
  assert.equal(conectou, 1);
});

test("erro da ponte (ex.: sem papel/sem cabo) vira mensagem e marca desconectada", async () => {
  const f = fakeFetch({ "/status": ponteOk, "/imprimir": { status: 503, body: { ok: false, erro: "Impressora USB não encontrada." } } });
  const imp = new ImpressoraUSB({ fetchFn: f });
  await imp.conectar();
  let caiu = 0;
  imp.addEventListener("desconectada", () => caiu++);
  await assert.rejects(imp.enviar(Uint8Array.of(1)), /não encontrada/);
  assert.equal(imp.conectada, false);
  assert.equal(caiu, 1);
});

test("backup vai para a ponte", async () => {
  const f = fakeFetch({ "/backup": { status: 200, body: { ok: true, arquivo: "/home/loja/Backups-Loja/pedidos-x.json" } } });
  const imp = new ImpressoraUSB({ fetchFn: f });
  assert.ok((await imp.backup('{"a":1}')).endsWith(".json"));
  assert.equal(f.chamadas[0].opts.body, '{"a":1}');
});
