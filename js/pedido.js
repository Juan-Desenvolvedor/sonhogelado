// pedido.js — regras do pedido de açaí, vias de impressão e mensagens (puro, testável).
import { EscPos, linhaDupla, quebrarLinhas, COLUNAS } from "./escpos.js";
import { gerarPix } from "./pix.js";

export const ORIGENS = { site: "Cardápio online", whatsapp: "WhatsApp", ifood: "iFood", balcao: "Balcão" };
export const PAGAMENTOS = {
  pix: "Pix", dinheiro: "Dinheiro", cartao: "Cartão na entrega", pago: "Pago no app",
};

/** Cardápio de exemplo — a loja edita em Ajustes → Cardápio. Preços em reais. */
export const CARDAPIO_EXEMPLO = {
  tamanhos: [
    { id: "t300", nome: "Açaí 300 ml", preco: 12, gratis: 3 },
    { id: "t500", nome: "Açaí 500 ml", preco: 18, gratis: 4 },
    { id: "t700", nome: "Açaí 700 ml", preco: 24, gratis: 5 },
  ],
  complementos: [
    "Granola", "Leite em pó", "Leite condensado", "Banana", "Morango", "Paçoca",
    "Amendoim", "Confete", "Chocoball", "Sucrilhos", "Mel", "Cobertura de chocolate",
  ],
  frutas: [],
  caldas: [],
  adicionais: [
    { nome: "Nutella", preco: 5 },
    { nome: "Leite Ninho extra", preco: 3 },
    { nome: "Creme de cupuaçu", preco: 4 },
    { nome: "Kiwi", preco: 3 },
    { nome: "Morango extra", preco: 3 },
  ],
};

/** Áreas grátis fora dos complementos. Cada tamanho tem o limite dela; sem limite definido, vale 1. */
export const EXTRAS = [
  { campo: "frutas", limite: "gratisFrutas", titulo: "Frutas", um: "fruta" },
  { campo: "caldas", limite: "gratisCaldas", titulo: "Caldas", um: "calda" },
];
export const limiteExtra = (tamanho, extra) => tamanho?.[extra.limite] ?? 1;
export const contarExtra = (extra, n) => `${n} ${n === 1 ? extra.um : extra.campo}`;
/** Só as áreas com algo escolhido: [{ titulo, um, nomes }]. Aceita itens antigos, sem os campos. */
export const extrasDoItem = (item) => EXTRAS
  .map((x) => ({ titulo: x.titulo, um: x.um, nomes: item[x.campo] || [] }))
  .filter((x) => x.nomes.length);

export const LOJA_PADRAO = {
  nome: "Sonho Gelado Açaí",
  subtitulo: "Açaiteria",
  cidade: "Juiz de Fora",
  telefone: "(32) 98703-3610",
  endereco: "",
  rodape: "Obrigado pela preferência! Volte sempre :)",
  pixChave: "64216395000147",
  pixNome: "Sonho Gelado Acai",
  taxaEntrega: 7,
  imprimirMontagem: true,
  imprimirLogo: true,
  aberto: true,
  aviso: "",
  whatsappPedidos: "32987033610",
};

export const brl = (v) => "R$ " + (Math.round(v * 100) / 100).toFixed(2).replace(".", ",");

const arred = (v) => Math.round(v * 100) / 100;

export function subtotalItem(item) {
  const adic = (item.adicionais || []).reduce((s, a) => s + a.preco, 0);
  return arred((item.preco + adic) * (item.qtd || 1));
}

/** Calcula subtotal, taxa, total e troco do pedido. */
export function calcularTotais(pedido) {
  const subtotal = arred(pedido.itens.reduce((s, i) => s + subtotalItem(i), 0));
  const taxa = pedido.entrega ? arred(pedido.taxaEntrega || 0) : 0;
  const total = arred(subtotal + taxa);
  const trocoPara = pedido.pagamento === "dinheiro" ? Number(pedido.trocoPara) || 0 : 0;
  const troco = trocoPara > total ? arred(trocoPara - total) : 0;
  return { subtotal, taxa, total, trocoPara, troco };
}

/** Valida um item antes de entrar no carrinho; devolve lista de problemas. */
export function validarItem(item, tamanho) {
  const erros = [];
  if (!tamanho) erros.push("Escolha o tamanho.");
  else if (tamanho.gratis >= 0 && item.complementos.length > tamanho.gratis) {
    erros.push(`${tamanho.nome} permite até ${tamanho.gratis} complementos grátis.`);
  }
  if (tamanho) {
    for (const x of EXTRAS) {
      const max = limiteExtra(tamanho, x);
      if ((item[x.campo] || []).length > max) erros.push(`${tamanho.nome} permite até ${contarExtra(x, max)} grátis.`);
    }
  }
  if (!(item.qtd >= 1)) erros.push("Quantidade inválida.");
  return erros;
}

/** Valida o pedido inteiro; devolve lista de problemas (vazia = ok). */
export function validarPedido(p) {
  const erros = [];
  if (!p.itens.length) erros.push("Adicione pelo menos um item.");
  if (p.origem === "ifood" && !p.codigoIfood) erros.push("Informe o número do pedido do iFood.");
  if (p.origem !== "ifood" && p.entrega && !p.cliente.endereco) erros.push("Informe o endereço de entrega.");
  if (p.pagamento === "dinheiro" && p.trocoPara) {
    const { total } = calcularTotais(p);
    if (Number(p.trocoPara) < total) erros.push("O valor para troco é menor que o total.");
  }
  return erros;
}

export const numeroFormatado = (n) => "#" + String(n).padStart(3, "0");

function horario(iso) {
  const d = new Date(iso);
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function cabecalhoPedido(p, pr) {
  const origem = ORIGENS[p.origem] || p.origem;
  pr.align(1).size(2, 2).bold(true).line(numeroFormatado(p.numero)).size(1, 1)
    .line(origem.toUpperCase() + (p.codigoIfood ? " " + p.codigoIfood : "")).bold(false)
    .line(horario(p.criadoEm)).align(0);
}

/** Via da cozinha: letra grande, só o que precisa para montar. */
export function viaMontagem(p) {
  const pr = new EscPos().init();
  cabecalhoPedido(p, pr);
  pr.separator("=");
  for (const item of p.itens) {
    pr.bold(true).size(1, 2).paragraph(`${item.qtd}x ${item.nome}`).size(1, 1).bold(false);
    for (const c of item.complementos) pr.paragraph("  + " + c);
    for (const x of extrasDoItem(item)) pr.paragraph(`  + ${x.titulo}: ${x.nomes.join(", ")}`);
    for (const a of item.adicionais) pr.bold(true).paragraph("  ++ " + a.nome).bold(false);
    if (item.obs) pr.paragraph("  OBS: " + item.obs);
    pr.separator();
  }
  if (p.obs) pr.bold(true).paragraph("OBS: " + p.obs).bold(false);
  if (p.cliente.nome) pr.paragraph("Cliente: " + p.cliente.nome);
  return pr.feed(4).build();
}

/**
 * Via do cliente/entregador. `logo` = { pixels, largura, altura } (opcional).
 */
export function viaEntrega(p, loja, logo) {
  const t = calcularTotais(p);
  const pr = new EscPos().init().align(1);
  if (logo && loja.imprimirLogo) {
    for (let y = 0; y < logo.altura; y += 255) {
      const h = Math.min(255, logo.altura - y);
      pr.raster(logo.pixels.subarray(y * logo.largura, (y + h) * logo.largura), logo.largura, h);
    }
  } else {
    pr.size(2, 2).bold(true).paragraph(loja.nome).size(1, 1).bold(false);
  }
  if (loja.telefone) pr.line(loja.telefone);
  if (loja.endereco) pr.paragraph(loja.endereco);
  pr.align(0).separator("=");
  cabecalhoPedido(p, pr);
  pr.separator("=");

  const c = p.cliente;
  if (c.nome) pr.bold(true).paragraph(c.nome).bold(false);
  if (c.telefone) pr.line("Tel: " + c.telefone);
  if (p.entrega && c.endereco) {
    pr.paragraph(c.endereco + (c.bairro ? " - " + c.bairro : ""));
    if (c.referencia) pr.paragraph("Ref: " + c.referencia);
  } else if (!p.entrega) {
    pr.bold(true).line("RETIRADA NO LOCAL").bold(false);
  }
  pr.separator();

  for (const item of p.itens) {
    // preço do copo sozinho; cada adicional vem na linha dele (a soma bate com o subtotal)
    pr.bold(true).line(linhaDupla(`${item.qtd}x ${item.nome}`, brl(item.preco * item.qtd))).bold(false);
    if (item.complementos.length) pr.paragraph("  " + item.complementos.join(", "));
    for (const x of extrasDoItem(item)) pr.paragraph(`  ${x.titulo}: ${x.nomes.join(", ")}`);
    for (const a of item.adicionais) pr.line(linhaDupla("  + " + a.nome, brl(a.preco * item.qtd)));
    if (item.obs) pr.paragraph("  Obs: " + item.obs);
  }
  pr.separator()
    .line(linhaDupla("Subtotal", brl(t.subtotal)));
  if (p.entrega) pr.line(linhaDupla("Taxa de entrega", brl(t.taxa)));
  pr.size(1, 2).bold(true).line(linhaDupla("TOTAL", brl(t.total))).size(1, 1).bold(false)
    .separator()
    .line("Pagamento: " + (PAGAMENTOS[p.pagamento] || p.pagamento));
  if (p.pagamento === "dinheiro" && t.trocoPara) {
    pr.line(linhaDupla("Troco para", brl(t.trocoPara)))
      .bold(true).line(linhaDupla("LEVAR DE TROCO", brl(t.troco))).bold(false);
  }
  if (p.obs) pr.paragraph("Obs: " + p.obs);

  if (p.pagamento === "pix" && loja.pixChave) {
    const codigo = gerarPix({
      chave: loja.pixChave, nome: loja.pixNome || loja.nome, cidade: loja.cidade,
      valor: t.total, txid: "PED" + String(p.numero).padStart(3, "0"),
    });
    pr.separator().align(1).bold(true).line("PAGUE COM PIX - " + brl(t.total)).bold(false)
      .qr(codigo, 5).line("").line("Chave: " + loja.pixChave).align(0);
  }
  pr.separator("=").align(1).paragraph(loja.rodape || "Obrigado!").align(0);
  return pr.feed(4).build();
}

/** Todas as vias do pedido, na ordem de impressão. */
export function viasDoPedido(p, loja, logo) {
  const vias = [];
  if (loja.imprimirMontagem) vias.push(viaMontagem(p));
  if (p.origem !== "ifood") vias.push(viaEntrega(p, loja, logo));
  else if (!loja.imprimirMontagem) vias.push(viaMontagem(p)); // iFood sempre tem ao menos a comanda
  return vias;
}

/** Texto para mandar ao cliente pelo WhatsApp. */
export function mensagemWhatsApp(p, loja) {
  const t = calcularTotais(p);
  const l = [`*${loja.nome}* 🍧`, `Pedido ${numeroFormatado(p.numero)} confirmado!`, ""];
  for (const i of p.itens) {
    l.push(`• ${i.qtd}x ${i.nome} — ${brl(subtotalItem(i))}`);
    if (i.complementos.length) l.push(`   ${i.complementos.join(", ")}`);
    for (const x of extrasDoItem(i)) l.push(`   ${x.titulo}: ${x.nomes.join(", ")}`);
    for (const a of i.adicionais) l.push(`   + ${a.nome}`);
  }
  l.push("");
  if (p.entrega) l.push(`Entrega: ${brl(t.taxa)}`);
  l.push(`*Total: ${brl(t.total)}*`);
  l.push(`Pagamento: ${PAGAMENTOS[p.pagamento] || p.pagamento}`);
  if (p.pagamento === "dinheiro" && t.troco) l.push(`Troco: ${brl(t.troco)} (para ${brl(t.trocoPara)})`);
  if (p.pagamento === "pix" && loja.pixChave) {
    l.push("", "Pix copia e cola:", gerarPix({
      chave: loja.pixChave, nome: loja.pixNome || loja.nome, cidade: loja.cidade,
      valor: t.total, txid: "PED" + String(p.numero).padStart(3, "0"),
    }));
  }
  if (p.entrega && p.cliente.endereco) l.push("", `📍 ${p.cliente.endereco}${p.cliente.bairro ? " - " + p.cliente.bairro : ""}`);
  l.push("", "Obrigado! 💜");
  return l.join("\n");
}

/** Link wa.me para o telefone do cliente (só números, com DDI 55). */
export function linkWhatsApp(telefone, texto) {
  let d = (telefone || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  const base = d ? `https://wa.me/${d}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(texto)}`;
}

/** Resumo do dia a partir da lista de pedidos (cancelados ficam de fora). */
export function resumoDia(pedidos) {
  const validos = pedidos.filter((p) => !p.cancelado);
  const r = { qtd: validos.length, total: 0, taxas: 0, porPagamento: {}, porOrigem: {}, cancelados: pedidos.length - validos.length };
  for (const p of validos) {
    const t = calcularTotais(p);
    r.total = arred(r.total + t.total);
    r.taxas = arred(r.taxas + t.taxa);
    r.porPagamento[p.pagamento] = arred((r.porPagamento[p.pagamento] || 0) + t.total);
    r.porOrigem[p.origem] = (r.porOrigem[p.origem] || 0) + 1;
  }
  return r;
}

export function viaFechamento(pedidos, loja, data = new Date()) {
  const r = resumoDia(pedidos);
  const pr = new EscPos().init().align(1).bold(true).size(2, 2).line("FECHAMENTO").size(1, 1)
    .line(loja.nome).bold(false).line(data.toLocaleDateString("pt-BR")).align(0).separator("=")
    .line(linhaDupla("Pedidos", String(r.qtd)));
  for (const [o, n] of Object.entries(r.porOrigem)) pr.line(linhaDupla("  " + (ORIGENS[o] || o), String(n)));
  if (r.cancelados) pr.line(linhaDupla("Cancelados", String(r.cancelados)));
  pr.separator();
  for (const [pg, v] of Object.entries(r.porPagamento)) pr.line(linhaDupla(PAGAMENTOS[pg] || pg, brl(v)));
  pr.line(linhaDupla("Taxas de entrega", brl(r.taxas)))
    .separator()
    .size(1, 2).bold(true).line(linhaDupla("TOTAL DO DIA", brl(r.total))).size(1, 1).bold(false);
  return pr.feed(4).build();
}

export { quebrarLinhas, COLUNAS };
