// app.js — interface do app de pedidos da Sonho Gelado Açaí.
import { EscPos, ditherFloydSteinberg, LARGURA_PONTOS } from "./escpos.js";
import { Impressora, mensagemErro } from "./ble.js";
import { ImpressoraUSB, detectarPonte } from "./usb.js";
import { testeAcentos, testeRegua } from "./modelos.js";
import {
  ORIGENS, PAGAMENTOS, EXTRAS, limiteExtra, contarExtra, extrasDoItem, brl, subtotalItem, calcularTotais, validarItem, validarPedido,
  viasDoPedido, viaFechamento, mensagemWhatsApp, linkWhatsApp, resumoDia, numeroFormatado,
} from "./pedido.js";
import { Store, hojeISO } from "./store.js";
import { prepararSom, tocarBipes, liberado } from "./som.js";
import { lerTamanho, colunas, complementosIguais, resumoComplementos, contarEscolhidos, cabemTres } from "./visual.js";
import { dispositivoEhLoja, ativarLoja } from "./acesso.js";
import { decodificar, reprecificar, lerMensagem, lerCodigoLink, acharCodigoLink, sanitizarPedidoCliente } from "./pedidoweb.js";
import {
  nuvemConfigurada, emailLoja, entrarComGoogle, sair, aoMudarLogin, ehContaDaLoja,
  ouvirPedidosNovos, reivindicar, avisarCliente, anotarNumero, gravarCardapio, gravarAberto, ouvirCardapio,
} from "./nuvem.js";
import {
  montarCardapioPublico, validarCardapioPublico, assinatura, decidirSincronia, aplicarPublicado,
  lerBase, salvarBase, tirarRepetidos,
} from "./publicar.js";

const $ = (id) => document.getElementById(id);
const store = new Store();
// Transporte da impressora: Bluetooth (celular) ou USB pela ponte local (PC da loja).
const impBT = new Impressora();
const impUSB = new ImpressoraUSB();
let imp = impBT;
const loja = () => store.estado.loja;
const cardapio = () => store.estado.cardapio;

/** Cria elemento com segurança (texto sempre via textContent/append, nunca innerHTML). */
function h(tag, props = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const f of filhos.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}

/** Ícone SVG do sprite do index.html. */
function icone(id) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

const num = (v) => {
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

// ======================================================================
// Avisos e log
// ======================================================================
let toastTimer;
function toast(msg, erro = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (erro ? " erro" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, erro ? 4500 : 2500);
}

function log(msg, erro = false) {
  const li = h("li", { class: erro ? "erro" : "" }, `${new Date().toLocaleTimeString("pt-BR")} ${msg}`);
  $("log").prepend(li);
  while ($("log").children.length > 60) $("log").lastChild.remove();
}

// ======================================================================
// Impressora
// ======================================================================
function statusImp(texto, classe) {
  $("statusTxt").textContent = texto;
  $("statusImp").className = "status-imp " + classe;
}

function atualizarStatus() {
  if (imp.conectada) statusImp("Pronta", "on");
  else statusImp(imp.device ? "Reconectar" : "Conectar", "off");
  $("impInfo").textContent = imp.conectada
    ? `Conectada: ${imp.device?.name || "impressora"}.`
    : "Nenhuma impressora conectada. Ligue a impressora e toque em Escolher impressora.";
}

function aoConectar() {
  atualizarStatus();
  const ul = $("uuids");
  ul.replaceChildren(...imp.descobertos.map((d) => h("li", {}, `${d.servico} → ${d.caracteristica} [${d.props}]`)));
}
for (const t of [impBT, impUSB]) {
  t.addEventListener("log", (e) => log(e.detail));
  t.addEventListener("conectada", () => { if (t === imp) aoConectar(); });
  t.addEventListener("desconectada", () => { if (t === imp) { atualizarStatus(); log("Impressora desconectou.", true); } });
}

/** No PC da loja, salva o backup dos pedidos em ~/Backups-Loja (pela ponte). */
function backupNoPC() {
  if (imp !== impUSB) return;
  impUSB.backup(store.exportar()).catch((e) => log("Backup: " + e.message, true));
}

/**
 * Garante a conexão. Sem impressora escolhida, abre a lista do Chrome (precisa vir de um toque).
 * Se a impressora salva não responder, ela é esquecida e o próximo toque abre a lista de novo.
 */
async function garantirConexao() {
  if (imp.conectada) return;
  statusImp("Conectando…", "busy");
  if (imp === impUSB) return imp.conectar();
  if (!imp.device) return imp.escolher();
  try {
    await imp.conectar();
  } catch (e) {
    imp.esquecer();
    const erro = new Error((mensagemErro(e) || e.message) + " Toque de novo para escolher a impressora.");
    erro.name = "JaTratado";
    throw erro;
  }
}

/** Mostra o erro de conexão de forma útil; retorna false. */
function avisarErro(e) {
  atualizarStatus();
  const msg = e?.name === "JaTratado" || imp === impUSB ? e.message : mensagemErro(e);
  if (msg) { toast(msg, true); log(`${e?.name || "Erro"}: ${e?.message || e}`, true); }
  return false;
}

async function imprimir(vias) {
  try {
    await garantirConexao();
    imp.chunk = num($("chunk").value) || 100;
    imp.atraso = num($("atraso").value);
    statusImp("Imprimindo…", "busy");
    await imp.enviarVias(Array.isArray(vias) ? vias : [vias]);
    atualizarStatus();
    return true;
  } catch (e) {
    return avisarErro(e);
  }
}

$("statusImp").addEventListener("click", async () => {
  if (imp.conectada) { irPara("ajustes"); return; }
  try { await garantirConexao(); toast("Impressora conectada."); atualizarStatus(); }
  catch (e) { avisarErro(e); }
});
$("btnConectar").addEventListener("click", async () => {
  statusImp("Conectando…", "busy");
  try { await imp.escolher(); toast("Impressora conectada."); atualizarStatus(); }
  catch (e) { avisarErro(e); }
});
$("btnDesconectar").addEventListener("click", () => {
  imp.esquecer();
  atualizarStatus();
  toast("Impressora esquecida. Toque em Escolher impressora para conectar de novo.");
});

// ======================================================================
// Logo (convertida para 1 bit, cacheada)
// ======================================================================
let logoRaster = null;

function carregarImagem(src) {
  return new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => falha(new Error("Não consegui abrir a imagem."));
    img.src = src;
  });
}

async function prepararLogo() {
  try {
    const img = await carregarImagem(loja().logoDataUrl || "../icons/logo-print.png");
    const largura = Math.min(320, LARGURA_PONTOS, img.naturalWidth);
    const altura = Math.round((img.naturalHeight * largura) / img.naturalWidth);
    const cv = $("previaLogo");
    cv.width = largura; cv.height = altura;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    const { data } = ctx.getImageData(0, 0, largura, altura);
    const cinza = new Uint8ClampedArray(largura * altura);
    for (let i = 0; i < cinza.length; i++) {
      cinza[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    }
    const pixels = ditherFloydSteinberg(cinza, largura, altura);
    const out = ctx.createImageData(largura, altura);
    for (let i = 0; i < pixels.length; i++) { const v = pixels[i] ? 0 : 255; out.data.set([v, v, v, 255], i * 4); }
    ctx.putImageData(out, 0, 0);
    logoRaster = { pixels, largura, altura };
  } catch (e) {
    logoRaster = null;
    log("Logo: " + e.message, true);
  }
}

/** Reduz a imagem enviada para no máximo 320 px e guarda como dataURL. */
async function lerLogoArquivo(arq) {
  const url = URL.createObjectURL(arq);
  try {
    const img = await carregarImagem(url);
    const largura = Math.min(320, img.naturalWidth);
    const altura = Math.round((img.naturalHeight * largura) / img.naturalWidth);
    const cv = h("canvas", { width: largura, height: altura });
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    return cv.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ======================================================================
// Navegação
// ======================================================================
function irPara(tela) {
  document.querySelectorAll(".tela").forEach((s) => s.classList.toggle("ativa", s.id === "tela-" + tela));
  document.querySelectorAll(".abas button").forEach((b) => b.classList.toggle("sel", b.dataset.tela === tela));
  $("barraTotal").hidden = tela !== "novo";
  if (tela === "pedidos") renderPedidos();
  if (tela === "ajustes") preencherAjustes();
  if (tela === "cardapio" && !editado) renderEditorCardapio();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll(".abas button").forEach((b) => b.addEventListener("click", () => irPara(b.dataset.tela)));

function segmento(id, aoMudar) {
  const el = $(id);
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    marcar(b.dataset.v);
    aoMudar(b.dataset.v);
  });
  const marcar = (v) => el.querySelectorAll("button").forEach((x) => {
    x.classList.toggle("sel", x.dataset.v === v);
    x.ariaPressed = String(x.dataset.v === v);
  });
  return marcar;
}

// ======================================================================
// Novo pedido
// ======================================================================
let novo;
let itemAtual;

function pedidoVazio() {
  return { origem: "whatsapp", entrega: true, pagamento: "pix", itens: [] };
}
function itemVazio() {
  return { tamanhoId: null, complementos: [], frutas: [], caldas: [], adicionais: [], qtd: 1 };
}

const setOrigem = segmento("origem", (v) => { novo.origem = v; atualizarFormulario(); });
const setEntrega = segmento("tipoEntrega", (v) => { novo.entrega = v === "entrega"; atualizarFormulario(); });
const setPagamento = segmento("pagamento", (v) => { novo.pagamento = v; atualizarFormulario(); });

function tamanhoAtual() {
  return cardapio().tamanhos.find((t) => t.id === itemAtual.tamanhoId);
}

function renderExtras(x) {
  const tam = tamanhoAtual();
  const lista = cardapio()[x.campo];
  const max = tam ? limiteExtra(tam, x) : Infinity;
  const escolhidos = itemAtual[x.campo];
  $("bloco" + x.titulo).hidden = !lista.length || max === 0;
  const cont = $("cont" + x.titulo);
  cont.textContent = tam ? contarEscolhidos(escolhidos.length, max, true) : "";
  cont.classList.toggle("cheio", escolhidos.length >= max);
  $(x.campo).classList.toggle("tres", cabemTres(lista));
  $(x.campo).replaceChildren(...lista.map((nome) => {
    const sel = escolhidos.includes(nome);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""), ariaPressed: String(sel),
      onclick: () => {
        if (sel) itemAtual[x.campo] = escolhidos.filter((n) => n !== nome);
        else if (max === 1) itemAtual[x.campo] = [nome]; // só cabe uma: tocar em outra troca
        else if (escolhidos.length >= max) { toast(`Esse copo leva até ${contarExtra(x, max)} grátis.`, true); return; }
        else escolhidos.push(nome);
        renderMontagem();
      },
    }, nome);
  }));
}

function renderMontagem() {
  const tam = tamanhoAtual();
  const iguais = complementosIguais(cardapio().tamanhos);
  const larguras = colunas(cardapio().tamanhos.map((t) => t.nome));
  $("infoTam").textContent = resumoComplementos(iguais);
  $("tamanhos").replaceChildren(...cardapio().tamanhos.map((t, n) => {
    const v = lerTamanho(t.nome);
    return h("button", {
      type: "button", class: `tam col${larguras[n]}` + (t.id === itemAtual.tamanhoId ? " sel" : ""), ariaPressed: String(t.id === itemAtual.tamanhoId),
      onclick: () => {
        itemAtual.tamanhoId = t.id;
        // se trocar para um copo menor, corta os complementos que passaram do limite
        if (t.gratis >= 0) itemAtual.complementos = itemAtual.complementos.slice(0, t.gratis);
        for (const x of EXTRAS) itemAtual[x.campo] = itemAtual[x.campo].slice(0, limiteExtra(t, x));
        renderMontagem();
      },
    },
    h("b", {}, v.prefixo ? h("span", { class: "so-leitor" }, v.prefixo) : null, v.rotulo,
      iguais == null ? h("small", {}, `${t.gratis} grátis`) : null),
    h("strong", {}, h("small", {}, "R$"), brl(num(t.preco)).slice(2)));
  }));

  const limite = tam ? tam.gratis : Infinity;
  const usados = itemAtual.complementos.length;
  const cont = $("contComp");
  cont.textContent = tam ? contarEscolhidos(usados, limite) : "";
  cont.classList.toggle("cheio", usados >= limite);

  $("complementos").replaceChildren(...cardapio().complementos.map((c) => {
    const sel = itemAtual.complementos.includes(c);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""), ariaPressed: String(sel),
      onclick: () => {
        if (sel) itemAtual.complementos = itemAtual.complementos.filter((x) => x !== c);
        else if (usados >= limite) { toast(`Esse copo tem até ${limite} complementos grátis. Use os adicionais.`, true); return; }
        else itemAtual.complementos.push(c);
        renderMontagem();
      },
    }, c);
  }));

  EXTRAS.forEach(renderExtras);

  $("adicionais").replaceChildren(...cardapio().adicionais.map((a) => {
    const sel = itemAtual.adicionais.some((x) => x.nome === a.nome);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""), ariaPressed: String(sel),
      onclick: () => {
        itemAtual.adicionais = sel
          ? itemAtual.adicionais.filter((x) => x.nome !== a.nome)
          : [...itemAtual.adicionais, { nome: a.nome, preco: num(a.preco) }];
        renderMontagem();
      },
    }, a.nome, h("small", {}, "+" + brl(num(a.preco))));
  }));

  $("qtd").textContent = itemAtual.qtd;
  const valor = tam ? subtotalItem({ ...itemAtual, preco: num(tam.preco) }) : 0;
  if (tam) $("btnAddItem").replaceChildren(h("span", {}, "Adicionar"), " ", h("span", {}, brl(valor)));
  else $("btnAddItem").textContent = "Escolha o tamanho";
  $("btnAddItem").disabled = !tam;
  $("btnAddItem").className = "btn largo " + (tam ? "add" : "sec");
  if (novo) atualizarFormulario();
}

$("qtdMenos").addEventListener("click", () => { itemAtual.qtd = Math.max(1, itemAtual.qtd - 1); renderMontagem(); });
$("qtdMais").addEventListener("click", () => { itemAtual.qtd = Math.min(50, itemAtual.qtd + 1); renderMontagem(); });

/** Coloca o copo em montagem no pedido. Retorna true se deu certo. */
function adicionarItemAtual() {
  const tam = tamanhoAtual();
  const item = {
    tamanhoId: itemAtual.tamanhoId, nome: tam?.nome || "", preco: num(tam?.preco),
    complementos: [...itemAtual.complementos], frutas: [...itemAtual.frutas], caldas: [...itemAtual.caldas], adicionais: [...itemAtual.adicionais],
    qtd: itemAtual.qtd, obs: $("obsItem").value.trim(),
  };
  const erros = validarItem(item, tam);
  if (erros.length) { toast(erros[0], true); return false; }
  novo.itens.push(item);
  itemAtual = itemVazio();
  $("obsItem").value = "";
  renderMontagem();
  atualizarFormulario();
  return true;
}

$("btnAddItem").addEventListener("click", () => { if (adicionarItemAtual()) toast("Açaí adicionado."); });

function renderCarrinho() {
  $("cartaoCarrinho").hidden = novo.itens.length === 0;
  $("carrinho").replaceChildren(...novo.itens.map((i, idx) => h("li", {},
    h("div", { class: "info" },
      h("b", {}, `${i.qtd}x ${i.nome}`),
      i.complementos.length ? h("small", {}, i.complementos.join(", ")) : null,
      extrasDoItem(i).map((x) => h("small", {}, `${x.titulo}: ${x.nomes.join(", ")}`)),
      i.adicionais.length ? h("small", {}, "+ " + i.adicionais.map((a) => a.nome).join(", ")) : null,
      i.obs ? h("small", {}, "Obs: " + i.obs) : null,
    ),
    h("span", { class: "preco" }, brl(subtotalItem(i))),
    h("button", {
      type: "button", class: "remover", ariaLabel: "Remover item",
      onclick: () => { novo.itens.splice(idx, 1); atualizarFormulario(); },
    }, icone("i-x")),
  )));
}

/** Lê os campos do formulário para o objeto do pedido. */
function lerFormulario() {
  novo.codigoIfood = $("codigoIfood").value.trim();
  novo.cliente = {
    nome: $("cliNome").value.trim(), telefone: $("cliTel").value.trim(),
    endereco: $("cliEnd").value.trim(), bairro: $("cliBairro").value.trim(), referencia: $("cliRef").value.trim(),
  };
  novo.taxaEntrega = num($("taxa").value);
  novo.trocoPara = $("trocoPara").value;
  novo.obs = $("obsPedido").value.trim();
  // iFood: pagamento já feito no app e entrega por conta do iFood (sem mexer na escolha do formulário)
  return novo.origem === "ifood" ? { ...novo, pagamento: "pago", entrega: false } : { ...novo };
}

function atualizarFormulario() {
  const ifood = novo.origem === "ifood";
  $("campoIfood").hidden = !ifood;
  $("cartaoCliente").hidden = ifood;
  $("cartaoPagamento").hidden = ifood;
  $("camposEndereco").hidden = !novo.entrega;
  $("campoTroco").hidden = novo.pagamento !== "dinheiro";
  renderCarrinho();

  const p = lerFormulario();
  const t = calcularTotais(p);
  const n = p.itens.reduce((s, i) => s + i.qtd, 0);
  const pendente = !!tamanhoAtual();
  $("barraQtd").textContent = pendente ? "Toque em Adicionar para incluir o açaí"
    : n === 0 ? "Nenhum item"
    : `${n} ${n === 1 ? "copo" : "copos"}` + (p.entrega && !ifood ? `, entrega ${brl(t.taxa)}` : "");
  $("barraQtd").classList.toggle("pendente", pendente);
  $("barraValor").textContent = brl(n === 0 ? 0 : t.total);
  $("infoTroco").textContent = t.troco ? `Levar ${brl(t.troco)} de troco.` : "";
}

["codigoIfood", "cliNome", "cliTel", "cliEnd", "cliBairro", "cliRef", "taxa", "trocoPara", "obsPedido"]
  .forEach((id) => $(id).addEventListener("input", atualizarFormulario));

function limparNovoPedido() {
  novo = pedidoVazio();
  itemAtual = itemVazio();
  for (const id of ["codigoIfood", "cliNome", "cliTel", "cliEnd", "cliBairro", "cliRef", "trocoPara", "obsPedido", "obsItem"]) $(id).value = "";
  $("taxa").value = loja().taxaEntrega;
  $("avisoImport").hidden = true;
  setOrigem("whatsapp"); setEntrega("entrega"); setPagamento("pix");
  renderMontagem();
  atualizarFormulario();
}

// ---------- finalizar ----------
let ultimoPedido = null;

$("btnFinalizar").addEventListener("click", async () => {
  // açaí montado sem tocar em "Adicionar": entra no pedido automaticamente
  if (tamanhoAtual()) {
    if (!adicionarItemAtual()) return;
    toast("O açaí em montagem foi incluído no pedido.");
  }
  const p = lerFormulario();
  const erros = validarPedido(p);
  if (erros.length) return toast(erros[0], true);

  const salvo = store.adicionarPedido(JSON.parse(JSON.stringify(p)));
  backupNoPC();
  ultimoPedido = salvo;
  abrirDialogo(salvo);
  const ok = await imprimir(viasDoPedido(salvo, loja(), logoRaster));
  $("dlgAviso").hidden = ok;
  $("dlgAviso").textContent = "O pedido foi salvo, mas não imprimiu. Conecte a impressora e toque em Imprimir de novo.";
});

function textoDialogo(p) {
  const t = calcularTotais(p);
  const pg = { pix: "no Pix", dinheiro: "em dinheiro", cartao: "no cartão", pago: "pago no app" }[p.pagamento] || "";
  return `${ORIGENS[p.origem]}, ${brl(t.total)} ${pg}.`;
}

function abrirDialogo(p) {
  $("dlgNumero").textContent = numeroFormatado(p.numero);
  $("dlgTitulo").textContent = "Pedido salvo";
  $("dlgAviso").hidden = true;
  $("dlgTexto").textContent = textoDialogo(p);
  const temWhats = p.origem !== "ifood";
  $("dlgWhats").hidden = !temWhats;
  $("dlgCopiar").hidden = !temWhats;
  if (temWhats) $("dlgWhats").href = linkWhatsApp(p.cliente?.telefone, mensagemWhatsApp(p, loja()));
  $("dlgPedido").showModal();
}

async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); toast("Mensagem copiada."); }
  catch { toast("Não consegui copiar.", true); }
}

$("dlgCopiar").addEventListener("click", () => ultimoPedido && copiar(mensagemWhatsApp(ultimoPedido, loja())));
$("dlgReimprimir").addEventListener("click", async () => {
  if (!ultimoPedido) return;
  const ok = await imprimir(viasDoPedido(ultimoPedido, loja(), logoRaster));
  $("dlgAviso").hidden = ok;
  if (ok) toast("Impresso.");
});
$("dlgFechar").addEventListener("click", () => { $("dlgPedido").close(); limparNovoPedido(); window.scrollTo({ top: 0 }); });

// ======================================================================
// Pedidos do dia
// ======================================================================
function renderPedidos() {
  const dia = $("dataFiltro").value || hojeISO();
  const lista = store.pedidosDoDia(dia).slice().reverse();
  const r = resumoDia(lista);
  $("kpiQtd").textContent = r.qtd;
  $("kpiTotal").textContent = brl(r.total);
  $("kpiDetalhe").replaceChildren(
    ...Object.entries(r.porPagamento).map(([k, v]) => h("li", {}, `${PAGAMENTOS[k] || k} `, h("b", {}, brl(v)))),
    ...(r.cancelados ? [h("li", {}, `${r.cancelados} ${r.cancelados === 1 ? "cancelado" : "cancelados"}`)] : []),
  );
  $("semPedidos").hidden = lista.length > 0;

  $("listaPedidos").replaceChildren(...lista.map((p) => {
    const t = calcularTotais(p);
    const hora = new Date(p.criadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const itens = p.itens.map((i) => `${i.qtd}x ${i.nome}`).join(", ");
    const quem = p.origem === "ifood" ? `iFood ${p.codigoIfood || ""}` : (p.cliente?.nome || "Sem nome");
    return h("li", { class: "ped" + (p.cancelado ? " cancelado" : "") },
      h("div", { class: "ped-topo" },
        h("span", { class: "ped-num" }, numeroFormatado(p.numero)),
        h("span", { class: "ped-total" }, brl(t.total)),
      ),
      h("div", { class: "ped-meta" },
        h("span", { class: "tag " + p.origem }, ORIGENS[p.origem] || p.origem),
        h("span", { class: "tag" }, PAGAMENTOS[p.pagamento] || p.pagamento),
        h("span", { class: "tag" }, hora),
      ),
      h("p", { class: "ped-info" }, h("b", {}, quem), h("br"), itens),
      h("div", { class: "ped-acoes" },
        h("button", { type: "button", class: "btn sec peq", onclick: () => imprimir(viasDoPedido(p, loja(), logoRaster)) }, icone("i-imp"), "Imprimir"),
        p.origem !== "ifood"
          ? h("a", { class: "btn sec peq", href: linkWhatsApp(p.cliente?.telefone, mensagemWhatsApp(p, loja())), target: "_blank", rel: "noopener" }, icone("i-whats"), "WhatsApp")
          : null,
        h("button", {
          type: "button", class: "btn peq perigo",
          onclick: () => {
            if (!p.cancelado && !confirm(`Cancelar o pedido ${numeroFormatado(p.numero)}? Ele sai do total do dia.`)) return;
            store.atualizarPedido(p.id, { cancelado: !p.cancelado });
            renderPedidos();
          },
        }, p.cancelado ? "Reativar" : "Cancelar"),
      ),
    );
  }));
}

$("dataFiltro").addEventListener("change", renderPedidos);
$("btnFechamento").addEventListener("click", () => {
  backupNoPC();
  const dia = $("dataFiltro").value || hojeISO();
  const [a, m, d] = dia.split("-").map(Number);
  imprimir(viaFechamento(store.pedidosDoDia(dia), loja(), new Date(a, m - 1, d)));
});

// ======================================================================
// Ajustes
// ======================================================================
const camposLoja = {
  cfgNome: "nome", cfgTel: "telefone", cfgEnd: "endereco", cfgCidade: "cidade",
  cfgRodape: "rodape", cfgPix: "pixChave", cfgPixNome: "pixNome", cfgTaxa: "taxaEntrega",
};

function preencherAjustes() {
  for (const [id, k] of Object.entries(camposLoja)) $(id).value = loja()[k] ?? "";
  $("cfgMontagem").checked = !!loja().imprimirMontagem;
  $("cfgLogo").checked = !!loja().imprimirLogo;
}

$("btnSalvarLoja").addEventListener("click", async () => {
  const antes = assinaturaLocal();
  for (const [id, k] of Object.entries(camposLoja)) loja()[k] = k === "taxaEntrega" ? num($(id).value) : $(id).value.trim();
  loja().imprimirMontagem = $("cfgMontagem").checked;
  loja().imprimirLogo = $("cfgLogo").checked;
  store.salvar() ? toast("Dados da loja salvos.") : toast("Não consegui salvar.", true);
  $("nomeLoja").textContent = loja().nome;
  $("taxa").value = loja().taxaEntrega;
  atualizarFormulario();

  // nome, Pix e taxa também aparecem para o cliente
  if (assinaturaLocal() === antes) return;
  if (!editado) renderEditorCardapio();
  if (antes !== lerBase()) { conferirPublicado(); return; } // há outras mudanças: ela publica na aba Cardápio
  try {
    await publicar();
    toast("Dados da loja salvos e publicados.");
  } catch (e) {
    avisarNaoPublicou(e);
  }
});

$("cfgLogoArq").addEventListener("change", async (e) => {
  const arq = e.target.files?.[0];
  if (!arq) return;
  try {
    loja().logoDataUrl = await lerLogoArquivo(arq);
    if (!store.salvar()) throw new Error("Imagem grande demais para salvar.");
    await prepararLogo();
    toast("Logo atualizada.");
  } catch (err) {
    delete loja().logoDataUrl;
    toast(err.message, true);
  }
  e.target.value = "";
});
$("cfgLogoPadrao").addEventListener("click", async () => {
  delete loja().logoDataUrl;
  store.salvar();
  await prepararLogo();
  toast("Logo original restaurada.");
});

// ---------- aba Cardápio (editar e publicar para os clientes) ----------
let rascunho;
let editado = false;

function renderEditorCardapio() {
  rascunho = {
    cardapio: JSON.parse(JSON.stringify(cardapio())),
    aberto: loja().aberto !== false,
    aviso: loja().aviso || "",
    taxa: loja().taxaEntrega,
    whats: loja().whatsappPedidos || loja().telefone || "",
  };
  editado = false;
  $("cfgAberto").checked = rascunho.aberto;
  $("cfgAviso").value = rascunho.aviso;
  $("cfgTaxaCard").value = rascunho.taxa;
  $("cfgWhatsPed").value = rascunho.whats;
  atualizarTextoAberto();
  desenharEditor();
}

function atualizarTextoAberto() {
  $("txtAberto").textContent = $("cfgAberto").checked
    ? "Clientes podem enviar pedidos."
    : "O cardápio mostra que a loja está fechada.";
}

const marcar = () => { editado = true; $("cardStatus").textContent = "Alterações não publicadas."; $("cardStatus").className = "dica"; };

function desenharEditor() {
  const c = rascunho.cardapio;
  const inp = (props) => h("input", { ...props, oninput: (e) => { props.oninput(e); marcar(); } });
  const remover = (lista, i, rotulo) => h("button", {
    type: "button", class: "remover", ariaLabel: "Remover " + rotulo,
    onclick: () => { lista.splice(i, 1); marcar(); desenharEditor(); },
  }, icone("i-x"));

  $("edTamanhos").replaceChildren(
    h("div", { class: "ed-linha ed-cab" }, h("span", {}, "Nome"), h("span", {}, "Preço"), h("span", {}, "Grátis"), h("span", {})),
    ...c.tamanhos.map((t, i) => h("div", { class: "ed-linha" },
      inp({ value: t.nome, ariaLabel: "Nome do tamanho", oninput: (e) => { t.nome = e.target.value; EXTRAS.forEach(desenharLimites); } }),
      inp({ value: t.preco, type: "number", inputMode: "decimal", step: "0.5", min: "0", ariaLabel: "Preço", oninput: (e) => { t.preco = num(e.target.value); } }),
      inp({ value: t.gratis, type: "number", inputMode: "numeric", min: "0", ariaLabel: "Complementos grátis", oninput: (e) => { t.gratis = Math.max(0, Math.round(num(e.target.value))); } }),
      remover(c.tamanhos, i, "tamanho"),
    )),
  );
  $("edComplementos").replaceChildren(...c.complementos.map((nome, i) => h("div", { class: "ed-linha comp" },
    inp({ value: nome, ariaLabel: "Complemento", oninput: (e) => { c.complementos[i] = e.target.value; } }),
    remover(c.complementos, i, "complemento"),
  )));
  for (const x of EXTRAS) {
    const lista = c[x.campo];
    $("ed" + x.titulo).replaceChildren(...lista.map((nome, i) => h("div", { class: "ed-linha comp" },
      inp({ value: nome, ariaLabel: x.titulo + " grátis", oninput: (e) => { lista[i] = e.target.value; } }),
      remover(lista, i, x.um),
    )));
    desenharLimites(x);
  }
  $("edAdicionais").replaceChildren(
    h("div", { class: "ed-linha adic ed-cab" }, h("span", {}, "Nome"), h("span", {}, "Preço"), h("span", {})),
    ...c.adicionais.map((a, i) => h("div", { class: "ed-linha adic" },
      inp({ value: a.nome, ariaLabel: "Nome do adicional", oninput: (e) => { a.nome = e.target.value; } }),
      inp({ value: a.preco, type: "number", inputMode: "decimal", step: "0.5", min: "0", ariaLabel: "Preço", oninput: (e) => { a.preco = num(e.target.value); } }),
      remover(c.adicionais, i, "adicional"),
    )),
  );
}

/** Quantas frutas ou caldas cada tamanho leva (só aparece quando a lista tem itens). */
function desenharLimites(x) {
  const c = rascunho.cardapio;
  $("lim" + x.titulo).replaceChildren(...(c[x.campo].length ? [
    h("div", { class: "ed-linha lim ed-cab" }, h("span", {}, "Tamanho"), h("span", {}, "Grátis")),
    ...c.tamanhos.map((t) => h("div", { class: "ed-linha lim" },
      h("span", {}, t.nome),
      h("input", {
        value: limiteExtra(t, x), type: "number", inputMode: "numeric", min: "0", ariaLabel: `${x.titulo} grátis em ${t.nome}`,
        oninput: (e) => { t[x.limite] = Math.max(0, Math.round(num(e.target.value))); marcar(); },
      }),
    )),
  ] : []));
}

function focarUltimo(id) {
  const campos = $(id).querySelectorAll("input");
  campos[["edComplementos", "edFrutas", "edCaldas"].includes(id) ? campos.length - 1 : campos.length - (id === "edTamanhos" ? 3 : 2)]?.focus();
}

$("addTamanho").addEventListener("click", () => {
  rascunho.cardapio.tamanhos.push({ id: "t" + Date.now().toString(36), nome: "Açaí ", preco: 0, gratis: 3 });
  marcar(); desenharEditor(); focarUltimo("edTamanhos");
});
$("addComplemento").addEventListener("click", () => {
  rascunho.cardapio.complementos.push("");
  marcar(); desenharEditor(); focarUltimo("edComplementos");
});
for (const x of EXTRAS) {
  $("add" + x.titulo.slice(0, -1)).addEventListener("click", () => {
    rascunho.cardapio[x.campo].push("");
    marcar(); desenharEditor(); focarUltimo("ed" + x.titulo);
  });
}
$("addAdicional").addEventListener("click", () => {
  rascunho.cardapio.adicionais.push({ nome: "", preco: 0 });
  marcar(); desenharEditor(); focarUltimo("edAdicionais");
});
$("cfgAberto").addEventListener("change", () => { atualizarTextoAberto(); marcar(); });
["cfgAviso", "cfgTaxaCard", "cfgWhatsPed"].forEach((id) => $(id).addEventListener("input", marcar));
$("btnDesfazerCardapio").addEventListener("click", () => {
  renderEditorCardapio();
  statusCardapio("Alterações desfeitas.");
});

function statusCardapio(msg, tipo = "") {
  $("cardStatus").textContent = msg;
  $("cardStatus").className = "dica " + tipo;
}

$("btnSalvarCardapio").addEventListener("click", async () => {
  const c = rascunho.cardapio;
  const nomesLimpos = (lista) => [...new Set(lista.map((x) => x.trim()).filter(Boolean))];
  const limpo = tirarRepetidos({
    tamanhos: c.tamanhos.filter((t) => t.nome.trim()).map((t) => ({ ...t, nome: t.nome.trim() })),
    complementos: nomesLimpos(c.complementos),
    frutas: nomesLimpos(c.frutas),
    caldas: nomesLimpos(c.caldas),
    adicionais: c.adicionais.filter((a) => a.nome.trim()).map((a) => ({ nome: a.nome.trim(), preco: num(a.preco) })),
  });
  const novaLoja = {
    ...loja(),
    aberto: $("cfgAberto").checked,
    aviso: $("cfgAviso").value.trim(),
    taxaEntrega: num($("cfgTaxaCard").value),
    whatsappPedidos: $("cfgWhatsPed").value.trim(),
  };
  const publico = montarCardapioPublico({ loja: novaLoja, cardapio: limpo });
  const erros = validarCardapioPublico(publico);
  if (erros.length) { statusCardapio(erros[0], "erro"); toast(erros[0], true); return; }

  // 1) salva no celular (vale para o app na hora)
  store.estado.cardapio = limpo;
  store.estado.loja = novaLoja;
  if (!store.salvar()) { statusCardapio("Não consegui salvar no celular.", "erro"); return; }
  itemAtual = itemVazio();
  renderMontagem();
  $("taxa").value = novaLoja.taxaEntrega;
  atualizarFormulario();
  renderEditorCardapio();

  // 2) publica para os clientes e os outros aparelhos da loja
  const b = $("btnSalvarCardapio");
  b.disabled = true;
  b.textContent = "Publicando…";
  try {
    await publicar();
    const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    statusCardapio(`Publicado às ${hora}. Os clientes já veem este cardápio.`, "ok");
    toast("Cardápio publicado.");
  } catch (e) {
    avisarNaoPublicou(e);
  } finally {
    b.disabled = false;
    b.textContent = "Salvar e publicar";
  }
});

// ---------- cardápio publicado (Firebase): o mesmo em todos os aparelhos ----------
let usuarioLoja = null;   // conta da loja conectada
let publicado;            // undefined = ainda não sei; null = nunca foi publicado

function assinaturaLocal() {
  try { return assinatura(montarCardapioPublico(store.estado)); } catch { return null; }
}

/** Publica o que está salvo neste aparelho. Entra na conta da loja se precisar. */
async function publicar() {
  if (!nuvemConfigurada()) throw new Error("Os pedidos online não estão configurados.");
  if (!usuarioLoja) {
    const u = await entrarComGoogle();
    if (!ehContaDaLoja(u)) throw new Error(`Entre com a conta da loja (${emailLoja()}).`);
  }
  const c = JSON.parse(JSON.stringify(montarCardapioPublico(store.estado)));
  await gravarCardapio(c);
  publicado = c;
  salvarBase(c);
  $("cardConflito").hidden = true;
  mostrarAberta();
}

// ---------- loja aberta ou fechada, com um toque no topo ----------
const lojaAberta = () => publicado?.loja?.aberto !== false;

function mostrarAberta() {
  const b = $("btnAberta");
  b.hidden = !usuarioLoja || !publicado; // sem isso não dá para saber o que o cliente vê
  b.classList.toggle("fechada", !lojaAberta());
  $("txtBtnAberta").textContent = lojaAberta() ? "Loja aberta" : "Loja fechada";
  $("dicaBtnAberta").textContent = lojaAberta() ? "Toque para fechar" : "Toque para abrir";
}

$("btnAberta").addEventListener("click", async () => {
  const abrir = !lojaAberta();
  if (!confirm(abrir ? "Abrir a loja? Os clientes vão poder enviar pedidos."
    : "Fechar a loja? Os clientes não vão conseguir enviar pedidos.")) return;
  const antes = loja().aberto;
  $("btnAberta").disabled = true;
  loja().aberto = abrir; // antes de gravar: o aviso do servidor já encontra este aparelho igual
  try {
    publicado = await gravarAberto(abrir);
    store.salvar();
    $("cfgAberto").checked = abrir;
    atualizarTextoAberto();
    if (!editado) renderEditorCardapio();
    conferirPublicado();
    toast(abrir ? "Loja aberta para os clientes." : "Loja fechada para os clientes.");
  } catch (e) {
    loja().aberto = antes;
    toast("Não consegui mudar. " + (e?.message || e), true);
  } finally {
    $("btnAberta").disabled = false;
    mostrarAberta();
  }
});

function avisarNaoPublicou(e) {
  statusCardapio("Salvo neste aparelho, mas o link ainda mostra o cardápio anterior. " + (e?.message || e), "erro");
  toast("Não consegui publicar o cardápio.", true);
}

/** Troca o cardápio deste aparelho pelo publicado. */
function usarPublicado() {
  const novo = aplicarPublicado(store.estado, publicado);
  store.estado.loja = novo.loja;
  store.estado.cardapio = novo.cardapio;
  if (!store.salvar()) { toast("Não consegui salvar o cardápio neste aparelho.", true); return false; }
  salvarBase(publicado);
  $("cardConflito").hidden = true;
  $("nomeLoja").textContent = loja().nome;
  preencherAjustes();
  itemAtual = itemVazio();
  renderMontagem();
  $("taxa").value = loja().taxaEntrega;
  atualizarFormulario();
  return true;
}

/** Compara este aparelho com o publicado e acerta, sem nunca apagar mudança feita aqui. */
function conferirPublicado() {
  if (publicado === undefined) return;
  const acao = decidirSincronia({ nuvem: publicado, local: montarCardapioPublico(store.estado), base: lerBase() });
  $("cardConflito").hidden = acao !== "conflito";
  if (acao === "nao-publicado") {
    if (!editado) statusCardapio("Este cardápio ainda não foi publicado. Confira os preços e toque em Salvar e publicar.", "erro");
  } else if (acao === "igual") {
    salvarBase(publicado);
  } else if (acao === "aplicar") {
    if (!usarPublicado()) return;
    if (editado) {
      statusCardapio("O cardápio mudou em outro aparelho. Se você publicar, vale o que está nesta tela. Para ver o novo, toque em Desfazer alterações.", "erro");
    } else {
      renderEditorCardapio();
      statusCardapio("Cardápio atualizado por outro aparelho da loja.", "ok");
      toast("Cardápio atualizado.");
    }
  } else {
    toast("O cardápio deste aparelho está diferente do que os clientes veem. Abra a aba Cardápio.", true);
  }
}

$("btnUsarPublicado").addEventListener("click", () => {
  if (!publicado || !confirm("As mudanças feitas só neste aparelho serão perdidas. Continuar?")) return;
  if (!usarPublicado()) return;
  renderEditorCardapio();
  statusCardapio("Agora este aparelho usa o mesmo cardápio dos clientes.", "ok");
});

$("btnExportar").addEventListener("click", () => {
  const blob = new Blob([store.exportar()], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `backup-sonho-gelado-${hojeISO()}.json` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
});
$("arqImportar").addEventListener("change", async (e) => {
  const arq = e.target.files?.[0];
  if (!arq) return;
  if (!confirm("Restaurar o backup substitui os dados atuais deste celular. Continuar?")) { e.target.value = ""; return; }
  try {
    store.importar(await arq.text());
    toast("Backup restaurado.");
    await prepararLogo();
    preencherAjustes();
    limparNovoPedido();
    $("nomeLoja").textContent = loja().nome;
    renderEditorCardapio();
    conferirPublicado();
  } catch (err) {
    toast("Arquivo inválido: " + err.message, true);
  }
  e.target.value = "";
});

// ---------- testes de impressão ----------
const testes = {
  acentos: () => testeAcentos(),
  regua: () => testeRegua(),
  avancar: () => new EscPos().feed(4).build(),
  exemplo: () => viasDoPedido({
    numero: 0, criadoEm: new Date().toISOString(), origem: "whatsapp", entrega: true, taxaEntrega: loja().taxaEntrega,
    cliente: { nome: "Cliente Teste", telefone: "(32) 99999-0000", endereco: "Rua Exemplo, 123", bairro: "Centro", referencia: "" },
    itens: [{
      nome: cardapio().tamanhos[0]?.nome || "Açaí", preco: num(cardapio().tamanhos[0]?.preco), qtd: 1,
      complementos: cardapio().complementos.slice(0, 2), adicionais: cardapio().adicionais.slice(0, 1).map((a) => ({ nome: a.nome, preco: num(a.preco) })), obs: "",
    }],
    pagamento: "pix", trocoPara: "", obs: "PEDIDO DE TESTE",
  }, loja(), logoRaster),
};
document.querySelectorAll("[data-teste]").forEach((b) =>
  b.addEventListener("click", () => imprimir(testes[b.dataset.teste]())),
);

// ======================================================================
// Pedido vindo do cardápio digital (link #importar=… na mensagem do WhatsApp)
// ======================================================================
/** Lê um pedido de um texto: usa o link do pedido se houver; senão, lê o texto da mensagem. */
async function pedidoDoTexto(texto) {
  const cod = acharCodigoLink(texto);
  if (cod) {
    try { return await lerCodigoLink(cod); } catch { /* link cortado: tenta pelo texto */ }
  }
  return lerMensagem(texto);
}

async function importarDoLink() {
  const q = new URLSearchParams(location.search);
  // 1) texto compartilhado pelo WhatsApp (Web Share Target: ?texto=…)
  const compartilhado = [q.get("titulo"), q.get("texto"), q.get("link")].filter(Boolean).join("\n");
  // 2) toque no link do pedido (#p=…)   3) link antigo (#importar=…)
  const curto = location.hash.match(/^#p=([0-9A-Za-z]+-[0-9A-F]{4})$/);
  const antigo = location.hash.match(/^#importar=([A-Za-z0-9_.-]+)$/);
  if (!compartilhado && !curto && !antigo) {
    if (location.hash.startsWith("#p=")) {
      history.replaceState(null, "", location.pathname);
      toast("O link do pedido chegou incompleto. Use Colar pedido do WhatsApp com a mensagem inteira.", true);
    }
    return;
  }
  history.replaceState(null, "", location.pathname); // não reimporta ao recarregar
  let cru;
  try {
    cru = compartilhado ? await pedidoDoTexto(compartilhado)
      : curto ? await lerCodigoLink(curto[1])
      : decodificar(antigo[1]);
  } catch (e) { toast(e.message, true); return; }
  carregarPedidoCliente(cru);
}

function carregarPedidoCliente(cru) {
  if (novo.itens.length && !confirm("Há um pedido em montagem. Substituir pelo pedido do WhatsApp?")) return false;

  const { pedido, avisos } = reprecificar(cru, cardapio());
  irPara("novo");
  limparNovoPedido();
  novo = { origem: "whatsapp", entrega: pedido.entrega, pagamento: pedido.pagamento, itens: pedido.itens };
  $("cliNome").value = pedido.cliente.nome;
  $("cliTel").value = pedido.cliente.telefone;
  $("cliEnd").value = pedido.cliente.endereco;
  $("cliBairro").value = pedido.cliente.bairro;
  $("cliRef").value = pedido.cliente.referencia;
  $("trocoPara").value = pedido.trocoPara;
  $("obsPedido").value = pedido.obs;
  setEntrega(pedido.entrega ? "entrega" : "retirada");
  setPagamento(pedido.pagamento);
  atualizarFormulario();

  const aviso = $("avisoImport");
  aviso.replaceChildren(
    h("b", {}, `Pedido de ${pedido.cliente.nome || "cliente"} carregado do WhatsApp.`),
    " Confira e toque em Salvar e imprimir.",
    ...(avisos.length ? [h("ul", {}, ...avisos.map((a) => h("li", {}, a)))] : []),
  );
  aviso.hidden = false;
  window.scrollTo({ top: 0 });
  return true;
}
window.addEventListener("hashchange", importarDoLink);

// ---------- colar a mensagem do pedido ----------
$("btnColar").addEventListener("click", () => { $("txtColar").value = ""; $("dlgColar").showModal(); });
$("btnFecharColar").addEventListener("click", () => $("dlgColar").close());
$("btnLerAreaTransf").addEventListener("click", async () => {
  try { $("txtColar").value = await navigator.clipboard.readText(); }
  catch { toast("O celular não liberou a área de transferência. Segure no campo e toque em Colar.", true); }
});
$("btnCarregarColado").addEventListener("click", async () => {
  let cru;
  try { cru = await pedidoDoTexto($("txtColar").value); } catch (e) { toast(e.message, true); return; }
  $("dlgColar").close();
  carregarPedidoCliente(cru);
});

const linkCardapio = () => new URL("../", location.href).href;

$("btnCopiarLink").addEventListener("click", () => copiar(linkCardapio()).then(() => {}));
$("btnCompartilharLink").addEventListener("click", async () => {
  const dados = { title: loja().nome, text: `Faça seu pedido na ${loja().nome}:`, url: linkCardapio() };
  if (navigator.share) { try { await navigator.share(dados); } catch { /* cancelou */ } }
  else copiar(linkCardapio());
});
// ======================================================================
// Início
// ======================================================================
// ---------- portão: só o aparelho da loja usa o app ----------
// recuperação: /loja/?ativar=loja libera este aparelho (celular novo ou dados apagados)
if (new URLSearchParams(location.search).get("ativar") === "loja") {
  ativarLoja();
  history.replaceState(null, "", location.pathname);
}
const ehLoja = dispositivoEhLoja();
// o código de acesso do GitHub (publicação antiga) não é mais usado: não fica guardado no aparelho
try { localStorage.removeItem("sonhogelado.publicacao"); } catch { /* sem storage */ }
if (!ehLoja) {
  document.body.classList.add("bloqueado");
  $("portao").hidden = false;
  history.replaceState(null, "", location.pathname); // o pedido do cliente não fica no endereço
}

$("nomeLoja").textContent = loja().nome;
$("dataFiltro").value = hojeISO();
$("linkCardapio").value = linkCardapio();
$("btnAbrirCardapio").href = linkCardapio();
limparNovoPedido();
prepararLogo();
if (ehLoja) importarDoLink();

async function iniciarImpressora() {
  // PC da loja: se a ponte USB responder, ela vira a impressora padrão.
  if (await detectarPonte()) {
    imp = impUSB;
    $("btnConectar").textContent = "Testar impressora USB";
    $("btnDesconectar").hidden = true;
    try { await imp.conectar(); toast("Impressora USB pronta."); }
    catch (e) { atualizarStatus(); toast(e.message, true); }
    atualizarStatus();
    backupNoPC();
    return;
  }
  if (!Impressora.suportado()) {
    $("aviso").hidden = false;
    statusImp("Sem impressora", "off");
    return;
  }
  atualizarStatus();
  imp.reconectarSalva().then((ok) => { if (ok) toast("Impressora reconectada."); }).catch(() => {});
}
if (ehLoja) iniciarImpressora();

// ======================================================================
// Pedidos online em tempo real (Firebase): alarme até a loja aceitar, depois imprime
// ======================================================================
const CHAVE_ONLINE = "sonhogelado.online";
function cfgOnline() {
  try { return { auto: true, alarme: true, ...JSON.parse(localStorage.getItem(CHAVE_ONLINE) || "{}") }; }
  catch { return { auto: true, alarme: true }; }
}
function salvarCfgOnline(c) { try { localStorage.setItem(CHAVE_ONLINE, JSON.stringify(c)); } catch { /* sem storage */ } }

/** Toca o alarme, se estiver ligado. Bloqueado pelo navegador: a faixa vermelha avisa. */
function tocarAlarme() {
  if (cfgOnline().alarme) tocarBipes().then(mostrarSom);
}

/** Sem som ninguém percebe o pedido, e nada imprime sem o aceite: avisa enquanto não puder tocar. */
function mostrarSom() {
  const ligado = cfgOnline().alarme;
  $("btnSom").hidden = !usuarioLoja || (ligado && liberado());
  $("txtSom").textContent = ligado ? "Som bloqueado" : "Alarme desligado";
}

/** O navegador liberou o som: se há pedido esperando, toca já. */
function somMudou() {
  mostrarSom();
  if (liberado() && pendentes.size) tocarAlarme();
}

async function testarAlarme() {
  toast(await tocarBipes() ? "Tocando. Se não ouviu, aumente o volume do aparelho." : "O navegador bloqueou o som. Toque de novo.", !liberado());
  mostrarSom();
}

$("btnSom").addEventListener("click", () => {
  salvarCfgOnline({ ...cfgOnline(), alarme: true });
  $("cfgAlarme").checked = true;
  testarAlarme();
});

function statusOnline(texto, classe = "") {
  $("onlineStatus").textContent = texto;
  $("onlineStatus").className = "dica " + classe;
}

let pararEscuta = null;
let pararCardapio = null;
let filaImpressao = Promise.resolve();
const pendentes = new Map(); // id → pedido esperando a loja aceitar
const respondendo = new Set();
let repetirAlarme = null;
const TITULO = document.title;

/** Recalcula com o preço que os clientes veem, mesmo que este aparelho tenha mudança não publicada. */
function calcularOnline(cru) {
  const vigente = publicado || montarCardapioPublico(store.estado);
  const { pedido, avisos } = reprecificar(cru, vigente);
  return { ...pedido, origem: "site", taxaEntrega: pedido.entrega ? vigente.loja.taxaEntrega : 0, avisos };
}

const responderCliente = (id, status) => avisarCliente(id, status)
  .catch((e) => log("O cliente não viu a resposta do pedido: " + e.message, true));

/** Chegou um pedido do cardápio: mostra e toca o alarme até alguém responder. */
function chegouPedidoOnline(doc) {
  let cru;
  try { cru = sanitizarPedidoCliente(doc.dados); } catch (e) {
    log("Pedido online inválido: " + e.message, true);
    reivindicar(doc.id, "recusado").then((ok) => ok && responderCliente(doc.id, "recusado")).catch(() => {});
    return;
  }
  const quando = doc.criadoEm?.toDate?.() || new Date(doc.criadoEm || Date.now());
  pendentes.set(doc.id, { cru, quando });
  renderChegando();
  tocarAlarme();
  toast(`Novo pedido de ${cru.cliente.nome || "cliente"}. Aceite no topo da tela.`);
}

function saiuPedidoOnline(id) {
  if (pendentes.delete(id)) renderChegando();
}

function renderChegando() {
  const n = pendentes.size;
  $("chegando").hidden = n === 0;
  document.title = n ? `(${n}) Pedido novo` : TITULO; // aparece na barra do PC com o app minimizado
  $("chegandoTitulo").textContent = n === 1 ? "Pedido novo" : `${n} pedidos novos`;
  if (n && !repetirAlarme) repetirAlarme = setInterval(tocarAlarme, 15000);
  if (!n) { clearInterval(repetirAlarme); repetirAlarme = null; }

  $("listaChegando").replaceChildren(...[...pendentes].map(([id, { cru, quando }]) => {
    const p = calcularOnline(cru);
    const c = p.cliente;
    const hoje = hojeISO(quando) === hojeISO();
    const hora = quando.toLocaleString("pt-BR", { ...(hoje ? {} : { day: "2-digit", month: "2-digit" }), hour: "2-digit", minute: "2-digit" });
    const ocupado = respondendo.has(id);
    return h("li", {},
      h("div", { class: "ped-topo" },
        h("span", { class: "ped-num" }, c.nome || "Sem nome"),
        h("span", { class: "ped-total" }, brl(calcularTotais(p).total)),
      ),
      h("div", { class: "ped-meta" },
        h("span", { class: "tag" }, hora),
        h("span", { class: "tag" }, PAGAMENTOS[p.pagamento]),
        h("span", { class: "tag" }, p.entrega ? "Entrega" : "Retirada"),
      ),
      ...p.itens.map((i) => h("p", { class: "ped-info" }, h("b", {}, `${i.qtd}x ${i.nome}`),
        [...i.complementos, ...extrasDoItem(i).map((x) => `${x.titulo}: ${x.nomes.join(", ")}`), ...i.adicionais.map((a) => "+ " + a.nome)].map((x, k) => (k ? ", " : ": ") + x).join(""),
        i.obs ? ` (${i.obs})` : "")),
      p.entrega ? h("p", { class: "ped-info" }, [c.endereco, c.bairro, c.referencia].filter(Boolean).join(", ")) : null,
      p.obs ? h("p", { class: "ped-info" }, "Obs: " + p.obs) : null,
      ...p.avisos.map((a) => h("p", { class: "dlg-aviso" }, a)),
      h("button", { type: "button", class: "btn pri largo", disabled: ocupado, onclick: () => aceitarPedidoOnline(id) },
        ocupado ? "Aguarde…" : cfgOnline().auto ? "Aceitar e imprimir" : "Aceitar"),
      h("div", { class: "duas" },
        h("a", { class: "btn sec", href: linkWhatsApp(c.telefone, `Oi, ${c.nome}! Aqui é da ${loja().nome}, sobre o seu pedido.`), target: "_blank", rel: "noopener" }, "Falar com cliente"),
        h("button", { type: "button", class: "btn perigo", disabled: ocupado, onclick: () => recusarPedidoOnline(id) }, "Recusar"),
      ),
    );
  }));
}

/** Grava a resposta no servidor. Retorna o pedido só se foi este aparelho que respondeu. */
async function responder(id, status) {
  const pendente = pendentes.get(id);
  if (!pendente || respondendo.has(id)) return null;
  respondendo.add(id);
  renderChegando();
  let ganhou = false;
  try {
    ganhou = await reivindicar(id, status);
  } catch (e) {
    log("Nuvem: " + e.message, true);
    toast("Sem conexão com a internet. O pedido continua aqui, tente de novo.", true);
    return null;
  } finally {
    respondendo.delete(id);
    renderChegando();
  }
  saiuPedidoOnline(id);
  if (!ganhou) { toast("Esse pedido já foi respondido em outro aparelho."); return null; }
  responderCliente(id, status);
  return pendente;
}

async function aceitarPedidoOnline(id) {
  const pendente = await responder(id, "recebido");
  if (!pendente) return;
  const salvo = store.adicionarPedido(calcularOnline(pendente.cru));
  anotarNumero(id, salvo.numero).catch(() => {});
  backupNoPC();
  toast(`Pedido ${numeroFormatado(salvo.numero)} aceito.`);
  for (const a of salvo.avisos) log(`${numeroFormatado(salvo.numero)}: ${a}`, true);
  if ($("tela-pedidos").classList.contains("ativa")) renderPedidos();
  if (cfgOnline().auto) filaImpressao = filaImpressao.then(() => imprimir(viasDoPedido(salvo, loja(), logoRaster)));
}

async function recusarPedidoOnline(id) {
  const nome = pendentes.get(id)?.cru.cliente.nome || "cliente";
  if (!confirm(`Recusar o pedido de ${nome}? Ele não será impresso, e o cliente verá que não foi aceito.`)) return;
  if (await responder(id, "recusado")) toast("Pedido recusado.");
}

/** Começa a ouvir o cardápio publicado; resolve na primeira resposta (ou em 5 s, para não segurar pedidos). */
function cardapioChegou() {
  return new Promise((pronto) => {
    setTimeout(pronto, 5000);
    ouvirCardapio((c) => { publicado = c; conferirPublicado(); mostrarAberta(); renderChegando(); pronto(); }, (e) => { log("Cardápio publicado: " + e.message, true); pronto(); })
      .then((parar) => { pararCardapio = parar; })
      .catch((e) => { log("Cardápio publicado: " + e.message, true); pronto(); });
  });
}

async function iniciarOnline() {
  if (!nuvemConfigurada()) { statusOnline("Pedidos online não configurados."); return; }
  const c = cfgOnline();
  $("cfgAutoImprimir").checked = c.auto;
  $("cfgAlarme").checked = c.alarme;
  try {
    await aoMudarLogin((u) => {
      pararEscuta?.();
      pararEscuta = null;
      pararCardapio?.();
      pararCardapio = null;
      usuarioLoja = ehContaDaLoja(u) ? u : null;
      pendentes.clear();
      renderChegando();
      mostrarAberta();
      mostrarSom();
      $("btnSairGoogle").hidden = !u;
      $("btnEntrarGoogle").hidden = !!u;
      if (!u) { statusOnline("Desconectado. Toque em Entrar com a conta da loja para receber pedidos online.", "online-erro"); return; }
      if (!ehContaDaLoja(u)) {
        statusOnline(`A conta ${u.email} não é a da loja${emailLoja() ? ` (${emailLoja()})` : ""}. Saia e entre com a conta certa.`, "online-erro");
        return;
      }
      // o cardápio publicado chega antes dos pedidos, para o preço ser o que o cliente viu
      cardapioChegou().then(() => ouvirPedidosNovos(chegouPedidoOnline, saiuPedidoOnline, (e) => {
        statusOnline("Conexão com os pedidos online caiu: " + (e?.message || e), "online-erro");
        toast("Pedidos online desconectados. Veja Ajustes.", true);
      })).then((p) => {
        pararEscuta = p;
        statusOnline(`Recebendo pedidos online em tempo real (${u.email}).`, "online-ok");
      }).catch((e) => statusOnline("Não consegui ouvir os pedidos: " + e.message, "online-erro"));
    });
  } catch (e) {
    statusOnline("Sem conexão com o servidor de pedidos: " + e.message, "online-erro");
  }
}

$("btnEntrarGoogle").addEventListener("click", async () => {
  try { await entrarComGoogle(); } catch (e) { toast("Não consegui entrar: " + e.message, true); }
});
$("btnSairGoogle").addEventListener("click", () => sair().catch(() => {}));
$("cfgAutoImprimir").addEventListener("change", (e) => { salvarCfgOnline({ ...cfgOnline(), auto: e.target.checked }); renderChegando(); });
$("cfgAlarme").addEventListener("change", (e) => { salvarCfgOnline({ ...cfgOnline(), alarme: e.target.checked }); mostrarSom(); });
$("btnTestarAlarme").addEventListener("click", testarAlarme);

if (ehLoja) { prepararSom(somMudou); iniciarOnline(); }

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
