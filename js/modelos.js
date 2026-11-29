// modelos.js — páginas de teste prontas (puro, testável).
import { EscPos, linhaDupla, COLUNAS } from "./escpos.js";

export function testeAcentos() {
  return new EscPos().init()
    .align(1).bold(true).line("TESTE DE ACENTOS").bold(false)
    .align(0).separator()
    .line("Ação, pão, café, avó, você")
    .line("ÇÃÕÁÉÍÓÚÂÊÔÀÜ çãõáéíóúâêôàü")
    .line("R$ 12,50  •  25°C  •  nº 42")
    .separator()
    .feed(3).build();
}

export function testeRegua() {
  const nums = Array.from({ length: COLUNAS }, (_, i) => String((i + 1) % 10)).join("");
  return new EscPos().init()
    .line(nums).line("|".repeat(COLUNAS))
    .size(2, 1).line("16 col. largura 2x").size(1, 1)
    .size(2, 2).line("Grande 2x2").size(1, 1)
    .feed(3).build();
}

export function reciboExemplo(agora = new Date()) {
  const itens = [
    ["2x Pastel de carne", 16.0],
    ["1x Caldo de cana 500ml", 8.5],
    ["1x Taxa de entrega", 5.0],
  ];
  const brl = (v) => "R$ " + v.toFixed(2).replace(".", ",");
  const total = itens.reduce((s, [, v]) => s + v, 0);
  const data = agora.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

  const p = new EscPos().init()
    .align(1).size(2, 2).bold(true).line("MINHA LOJA").size(1, 1).bold(false)
    .line("Juiz de Fora - MG")
    .line(data)
    .align(0).separator("=");
  for (const [nome, valor] of itens) p.line(linhaDupla(nome, brl(valor)));
  return p.separator()
    .bold(true).line(linhaDupla("TOTAL", brl(total))).bold(false)
    .separator("=")
    .align(1).line("Obrigado pela preferência!")
    .feed(3).build();
}

export function testeQr(dados = "https://github.com/Juan-Desenvolvedor") {
  return new EscPos().init().align(1).qr(dados, 6).line("").line(dados).feed(3).build();
}

export function testeBarras(dados = "JPN-0001") {
  return new EscPos().init().align(1).barcode128(dados).feed(3).build();
}
