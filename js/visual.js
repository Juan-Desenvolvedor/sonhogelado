// visual.js — como os tamanhos do cardápio viram blocos e desenhos na tela (puro, sem DOM).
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
