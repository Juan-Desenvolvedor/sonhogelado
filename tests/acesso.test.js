import { test } from "node:test";
import assert from "node:assert/strict";
import { dispositivoEhLoja, ativarLoja } from "../js/acesso.js";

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

test("ativação de recuperação marca o aparelho", () => {
  const s = mem();
  ativarLoja(s);
  assert.equal(dispositivoEhLoja(s), true);
});
