import { test } from "node:test";
import assert from "node:assert/strict";
import { dispositivoEhLoja, ativarLoja, hashPin, conferirPin, pinValido } from "../js/acesso.js";
import { montarCardapioPublico } from "../js/publicar.js";
import { normalizarCardapioPublico } from "../js/pedidoweb.js";
import { estadoInicial } from "../js/store.js";

const mem = () => ({ m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, String(v)); } });

test("aparelho novo (cliente) não é da loja", () => {
  assert.equal(dispositivoEhLoja(mem()), false);
});

test("celular que já usava o app continua liberado", () => {
  const s = mem();
  s.setItem("sonhogelado.v1", "{}");
  assert.equal(dispositivoEhLoja(s), true);
  assert.equal(s.getItem("sonhogelado.dispositivo"), "loja");
});

test("ativar com PIN marca o aparelho", () => {
  const s = mem();
  ativarLoja(s);
  assert.equal(dispositivoEhLoja(s), true);
});

test("PIN: formato, hash e conferência", async () => {
  assert.equal(pinValido("1234"), true);
  assert.equal(pinValido("12a4"), false);
  assert.equal(pinValido("123"), false);
  const h = await hashPin("2580");
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(await conferirPin("2580", h), true);
  assert.equal(await conferirPin("2581", h), false);
  assert.equal(await conferirPin("2580", ""), false);
});

test("hash do PIN vai para o cardápio público e volta validado", () => {
  const e = estadoInicial();
  e.loja.pinHash = "a".repeat(64);
  const pub = montarCardapioPublico(e);
  assert.equal(pub.loja.pinHash, "a".repeat(64));
  assert.equal(normalizarCardapioPublico(pub).loja.pinHash, "a".repeat(64));
  assert.equal(normalizarCardapioPublico({ ...pub, loja: { ...pub.loja, pinHash: "<script>" } }).loja.pinHash, "");
});
