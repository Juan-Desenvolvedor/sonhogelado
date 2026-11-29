import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EscPos, encodeCp1252, quebrarLinhas, linhaDupla, ditherFloydSteinberg, COLUNAS,
} from "../js/escpos.js";
import * as modelos from "../js/modelos.js";

test("init: ESC @, desliga modo chinês, CodePage 16", () => {
  assert.deepEqual([...new EscPos().init().build()], [0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 16]);
});

test("acentos em Windows-1252", () => {
  assert.deepEqual(encodeCp1252("çãéÇ€"), [0xe7, 0xe3, 0xe9, 0xc7, 0x80]);
  assert.deepEqual(encodeCp1252("º°"), [0xba, 0xb0]);
});

test("acento decomposto (NFD) vira um byte só", () => {
  assert.deepEqual(encodeCp1252("ã"), [0xe3]); // a + til combinante = ã
});

test("caractere fora da code page vira '?'", () => {
  assert.deepEqual(encodeCp1252("✓"), [0x3f]);
});

test("quebra de linha respeita 32 colunas e palavras", () => {
  const linhas = quebrarLinhas("palavra ".repeat(10).trim());
  assert.ok(linhas.every((l) => l.length <= COLUNAS));
  assert.equal(linhas.join(" "), "palavra ".repeat(10).trim());
});

test("palavra maior que a linha é cortada", () => {
  const linhas = quebrarLinhas("x".repeat(40));
  assert.deepEqual(linhas.map((l) => l.length), [32, 8]);
});

test("linhaDupla ocupa exatamente 32 colunas", () => {
  const l = linhaDupla("Pastel", "R$ 8,00");
  assert.equal(l.length, COLUNAS);
  assert.ok(l.startsWith("Pastel") && l.endsWith("R$ 8,00"));
  assert.equal(linhaDupla("x".repeat(50), "R$ 1,00").length, COLUNAS);
});

test("size calcula o byte GS ! corretamente", () => {
  assert.deepEqual([...new EscPos().size(2, 2).build()], [0x1d, 0x21, 0x11]);
  assert.deepEqual([...new EscPos().size(1, 1).build()], [0x1d, 0x21, 0x00]);
});

test("QR: comprimento de armazenamento = dados + 3", () => {
  const b = [...new EscPos().qr("ABC").build()];
  // armazenamento: 1D 28 6B pL pH 31 50 30 <dados>
  const i = b.findIndex((v, k) => v === 0x1d && b[k + 1] === 0x28 && b[k + 5] === 0x31 && b[k + 6] === 0x50);
  assert.ok(i >= 0);
  assert.equal(b[i + 3], 6); // pL = 3 + 3
  assert.equal(b[i + 4], 0); // pH
  assert.deepEqual(b.slice(i + 8, i + 11), [0x41, 0x42, 0x43]);
});

test("raster: cabeçalho GS v 0 e bits empacotados", () => {
  // 8x1: preto, branco, preto, branco... = 0b10101010
  const px = Uint8Array.from([1, 0, 1, 0, 1, 0, 1, 0]);
  assert.deepEqual([...new EscPos().raster(px, 8, 1).build()],
    [0x1d, 0x76, 0x30, 0, 1, 0, 1, 0, 0xaa]);
});

test("dither: branco puro não imprime nada, preto puro imprime tudo", () => {
  assert.ok(ditherFloydSteinberg(new Uint8Array(64).fill(255), 8, 8).every((v) => v === 0));
  assert.ok(ditherFloydSteinberg(new Uint8Array(64).fill(0), 8, 8).every((v) => v === 1));
});

test("modelos geram bytes e começam pelo init", () => {
  for (const f of [modelos.testeAcentos, modelos.testeRegua, modelos.reciboExemplo, modelos.testeQr, modelos.testeBarras]) {
    const b = f();
    assert.ok(b instanceof Uint8Array && b.length > 10);
    assert.deepEqual([...b.slice(0, 7)], [0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 16]);
  }
});

test("quebra de linha mantém o recuo inicial", () => {
  const l = quebrarLinhas("  " + "abc ".repeat(12).trim());
  assert.ok(l.length > 1 && l.every((x) => x.startsWith("  ") && x.length <= COLUNAS));
});
