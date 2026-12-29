// visual.js — como o cardápio vira abertura, blocos e desenhos na tela (puro, sem DOM).
import { brl, EXTRAS, limiteExtra, contarExtra } from "./pedido.js";

// Os nomes são livres (a loja edita), então nome desconhecido cai no desenho de copo.

/** "Açaí 500 ml" → { prefixo: "Açaí ", rotulo: "500 ml", tipo: "copo", ml: 500 } */
export function lerTamanho(nome) {
  const texto = String(nome || "").trim();
  const prefixo = texto.match(/^a[çc]a[ií]\s+(?=\d)/i)?.[0] || "";
  const litro = texto.match(/(\d+(?:[.,]\d+)?)\s*(?:litros?|l)\b/i);
  const ml = Number(texto.match(/(\d+)\s*ml\b/i)?.[1]) || (litro ? Number(litro[1].replace(",", ".")) * 1000 : 0);
  const tipo = /combo|\b2\s+copos/i.test(texto) ? "dupla"
    : /marmita|barca|tigela|bowl/i.test(texto) ? "marmita"
    : /pote|litro/i.test(texto) ? "pote" : "copo";
  return { prefixo, rotulo: texto.slice(prefixo.length), tipo, ml };
}

/** Altura do copo no desenho (de 30 a 58): cresce com os ml. */
export const alturaCopo = (ml) => (ml ? Math.round(Math.min(58, Math.max(30, 30 + (ml - 200) * 0.056))) : 44);

/**
 * Quantas das 6 colunas cada tamanho ocupa, sem deixar buraco na grade:
 * copos de 3 em 3; os outros de 2 em 2; o que sobra na última linha se estica.
 */
export function colunas(nomes) {
  const copo = nomes.map((n) => lerTamanho(n).tipo === "copo" && lerTamanho(n).rotulo.length <= 8);
  const spans = [];
  for (let i = 0; i < copo.length;) {
    let fim = i;
    while (fim < copo.length && copo[fim] === copo[i]) fim++;
    const porLinha = copo[i] ? 3 : 2;
    const sobra = (fim - i) % porLinha;
    for (; i < fim; i++) spans.push(6 / (i >= fim - sobra ? sobra : porLinha));
  }
  return spans;
}

/** Quando todos os copos levam o mesmo, o aviso aparece uma vez só no título; senão, em cada bloco. */
export function complementosIguais(tamanhos) {
  const n = tamanhos[0]?.gratis;
  return tamanhos.length > 1 && tamanhos.every((t) => t.gratis === n) ? n : null;
}

export const resumoComplementos = (n) => (n == null ? "" : `Todos com ${n} ${n === 1 ? "complemento" : "complementos"}`);

/** Contador: "2 de 3 escolhidos". Frutas e caldas usam o feminino. */
export const contarEscolhidos = (n, max, feminino = false) => `${n} de ${max} escolhid${feminino ? "a" : "o"}${max === 1 ? "" : "s"}`;

/** Três nomes curtos cabem numa linha só, até no celular pequeno. */
export const cabemTres = (nomes) => nomes.length === 3 && nomes.every((n) => n.length <= 8);

/** Frase da abertura: só promete o que vale para todos os tamanhos do cardápio. */
export function fraseAbertura(cardapio) {
  const { tamanhos } = cardapio;
  const igual = (ler) => (tamanhos.length && tamanhos.every((t) => ler(t) === ler(tamanhos[0])) ? ler(tamanhos[0]) : 0);
  const comp = cardapio.complementos.length ? igual((t) => t.gratis) : 0;
  const partes = [
    comp > 0 ? `${comp} ${comp === 1 ? "complemento" : "complementos"}` : "",
    ...EXTRAS.map((x) => { const n = cardapio[x.campo].length ? igual((t) => limiteExtra(t, x)) : 0; return n > 0 ? contarExtra(x, n) : ""; }),
  ].filter(Boolean);
  if (!partes.length) return "Monte seu açaí e faça seu pedido.";
  if (partes.length === 1) return `Já vem com ${partes[0]}.`;
  return `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)} já ${comp > 0 ? "inclusos" : "inclusas"}.`;
}

/** Os três fatos da abertura: [rótulo, valor]. */
export function fatosAbertura({ tamanhos, loja }) {
  const taxa = Number(loja.taxaEntrega) || 0;
  return [
    ...(tamanhos.length ? [["a partir de", brl(Math.min(...tamanhos.map((t) => t.preco)))]] : []),
    ["entrega", taxa ? brl(taxa) : "Grátis"],
    ["retirar na loja", "Grátis"],
  ];
}

/** O letreiro desenhado só serve para o nome da marca; outro nome aparece escrito. */
export const usaLetreiro = (nome) => /^sonho gelado\b/i.test(String(nome || "").trim());
