// Blocos de tamanho do cardápio do cliente.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerTamanho, alturaCopo, colunas, complementosIguais, resumoComplementos, contarEscolhidos, cabemTres } from "../js/visual.js";

const REAIS = ["Açaí 200 ml", "Açaí 300 ml", "Açaí 330 ml", "Açai 400 ml", "Açaí 500 ml", "Açaí 700 ml",
  "Marmita 750 ml", "Pote de 1 litro", "Combo 2 copos de 330 ml"];

test("lê o nome livre do tamanho", () => {
  assert.deepEqual(lerTamanho("Açai 400 ml"), { prefixo: "Açai ", rotulo: "400 ml", tipo: "copo", ml: 400 });
  assert.deepEqual(REAIS.slice(6).map((n) => lerTamanho(n).tipo), ["marmita", "pote", "dupla"]);
  assert.equal(lerTamanho("Pote de 1,5 litro").ml, 1500);
  assert.deepEqual(lerTamanho("Açaí da casa"), { prefixo: "", rotulo: "Açaí da casa", tipo: "copo", ml: 0 });
  assert.equal(lerTamanho(undefined).rotulo, "");
});

test("o desenho cresce com os ml, dentro do limite", () => {
  const a = [200, 300, 500, 700].map(alturaCopo);
  assert.deepEqual(a, [...a].sort((x, y) => x - y));
  assert.equal(alturaCopo(50), 30);
  assert.equal(alturaCopo(5000), 58);
  assert.equal(alturaCopo(0), 44);
});

test("a grade de 6 colunas nunca deixa buraco", () => {
  assert.deepEqual(colunas(REAIS), [2, 2, 2, 2, 2, 2, 3, 3, 6]);
  for (let copos = 0; copos <= 8; copos++) for (let outros = 0; outros <= 5; outros++) {
    const nomes = [...Array(copos).fill("Açaí 300 ml"), ...Array(outros).fill("Pote de 1 litro"), "Açaí 500 ml"];
    let linha = 0;
    for (const s of colunas(nomes)) { linha += s; assert.ok(linha <= 6, `${copos}/${outros}`); if (linha === 6) linha = 0; }
    assert.equal(linha, 0, `${copos}/${outros}`);
  }
});

test("só resume os complementos quando todos os tamanhos levam o mesmo", () => {
  assert.equal(complementosIguais([{ gratis: 3 }, { gratis: 3 }]), 3);
  assert.equal(complementosIguais([{ gratis: 3 }, { gratis: 4 }]), null);
  assert.equal(complementosIguais([]), null);
});

test("três opções curtas ficam numa linha só", () => {
  assert.equal(cabemTres(["Morango", "Banana", "Uva"]), true);
  assert.equal(cabemTres(["Morango", "Banana", "Frutas vermelhas"]), false);
  assert.equal(cabemTres(["Morango", "Uva"]), false);
});

test("textos do contador e do resumo", () => {
  assert.equal(contarEscolhidos(2, 3), "2 de 3 escolhidos");
  assert.equal(contarEscolhidos(0, 1, true), "0 de 1 escolhida");
  assert.equal(contarEscolhidos(1, 2, true), "1 de 2 escolhidas");
  assert.equal(resumoComplementos(3), "Todos com 3 complementos");
  assert.equal(resumoComplementos(null), "");
});
