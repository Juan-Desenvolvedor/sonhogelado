// app.js — interface do app de pedidos da Sonho Gelado Açaí.
import { EscPos } from "./escpos.js";
import { Impressora, mensagemErro } from "./ble.js";
import { ImpressoraUSB, detectarPonte } from "./usb.js";
import { testeAcentos, testeRegua } from "./modelos.js";
import {
  ORIGENS, PAGAMENTOS, brl, subtotalItem, calcularTotais, validarItem, validarPedido,
  viasDoPedido, viaFechamento, mensagemWhatsApp, linkWhatsApp, resumoDia, numeroDoPedido,
} from "./pedido.js";
import { Store, hojeISO } from "./store.js";
import { dispositivoEhLoja, ativarLoja } from "./acesso.js";
import { decodificar, reprecificar, normalizarCardapioPublico, lerMensagem, lerCodigoLink, acharCodigoLink } from "./pedidoweb.js";
import { testarAcesso, lerConfig, salvarConfig, apagarConfig, REPO_PADRAO } from "./publicar.js";

import { $, h, icone, num, toast, log, segmento, copiar } from "./ui.js";
import { rasterizarLogo, lerLogoArquivo } from "./logo.js";
import { iniciarTelaCardapio } from "./tela-cardapio.js";
import { Sincronizador, lerSync, salvarSync, testarServidor, normalizarUrl, serieDoAparelho } from "./sync.js";

const store = new Store();
// Transporte da impressora: Bluetooth (celular) ou USB pela ponte local (PC da loja).
const impBT = new Impressora();
const impUSB = new ImpressoraUSB();
let imp = impBT;
const loja = () => store.estado.loja;
const cardapio = () => store.estado.cardapio;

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
  impUSB.backup(store.exportar())
    .then(() => { store.marcarBackup(); atualizarAvisoBackup(); })
    .catch((e) => log("Backup: " + e.message, true));
}

/** Lembrete de backup (no celular não há backup automático). */
function atualizarAvisoBackup() {
  const dias = store.diasSemBackup();
  $("backupInfo").textContent = dias === Infinity
    ? "Nenhum backup feito ainda."
    : `Último backup: ${new Date(store.estado.ultimoBackup).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.`;
  $("avisoBackupTxt").textContent = dias === Infinity
    ? "Você ainda não fez backup dos pedidos."
    : `Seu último backup foi há ${dias} dias.`;
  $("avisoBackup").hidden = !store.precisaBackup();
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

async function prepararLogo() {
  try {
    logoRaster = await rasterizarLogo(loja().logoDataUrl || "../icons/logo-print.png", $("previaLogo"));
  } catch (e) {
    logoRaster = null;
    log("Logo: " + e.message, true);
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
  if (tela === "cardapio") telaCardapio.abrir();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll(".abas button").forEach((b) => b.addEventListener("click", () => irPara(b.dataset.tela)));

// ======================================================================
// Novo pedido
// ======================================================================
let novo;
let itemAtual;

function pedidoVazio() {
  return { origem: "whatsapp", entrega: true, pagamento: "pix", itens: [] };
}
function itemVazio() {
  return { tamanhoId: null, complementos: [], adicionais: [], qtd: 1 };
}

const setOrigem = segmento("origem", (v) => { novo.origem = v; atualizarFormulario(); });
const setEntrega = segmento("tipoEntrega", (v) => { novo.entrega = v === "entrega"; atualizarFormulario(); });
const setPagamento = segmento("pagamento", (v) => { novo.pagamento = v; atualizarFormulario(); });

function tamanhoAtual() {
  return cardapio().tamanhos.find((t) => t.id === itemAtual.tamanhoId);
}

function renderMontagem() {
  const tam = tamanhoAtual();
  $("tamanhos").replaceChildren(...cardapio().tamanhos.map((t) =>
    h("button", {
      type: "button", class: "tam" + (t.id === itemAtual.tamanhoId ? " sel" : ""),
      onclick: () => {
        itemAtual.tamanhoId = t.id;
        // se trocar para um copo menor, corta os complementos que passaram do limite
        if (t.gratis >= 0) itemAtual.complementos = itemAtual.complementos.slice(0, t.gratis);
        renderMontagem();
      },
    }, h("b", {}, t.nome), h("span", {}, brl(num(t.preco))), h("small", {}, `${t.gratis} complementos`)),
  ));

  const limite = tam ? tam.gratis : Infinity;
  const usados = itemAtual.complementos.length;
  const cont = $("contComp");
  cont.textContent = tam ? `${usados}/${limite}` : "";
  cont.classList.toggle("cheio", usados >= limite);

  $("complementos").replaceChildren(...cardapio().complementos.map((c) => {
    const sel = itemAtual.complementos.includes(c);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""),
      onclick: () => {
        if (sel) itemAtual.complementos = itemAtual.complementos.filter((x) => x !== c);
        else if (usados >= limite) { toast(`Esse copo tem até ${limite} complementos grátis. Use os adicionais.`, true); return; }
        else itemAtual.complementos.push(c);
        renderMontagem();
      },
    }, c);
  }));

  $("adicionais").replaceChildren(...cardapio().adicionais.map((a) => {
    const sel = itemAtual.adicionais.some((x) => x.nome === a.nome);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""),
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
  $("btnAddItem").textContent = tam ? `Adicionar ${brl(valor)}` : "Escolha o tamanho";
  $("btnAddItem").disabled = !tam;
  $("btnAddItem").className = "btn largo " + (tam ? "pri" : "sec");
  if (novo) atualizarFormulario();
}

$("qtdMenos").addEventListener("click", () => { itemAtual.qtd = Math.max(1, itemAtual.qtd - 1); renderMontagem(); });
$("qtdMais").addEventListener("click", () => { itemAtual.qtd = Math.min(50, itemAtual.qtd + 1); renderMontagem(); });

/** Coloca o copo em montagem no pedido. Retorna true se deu certo. */
function adicionarItemAtual() {
  const tam = tamanhoAtual();
  const item = {
    tamanhoId: itemAtual.tamanhoId, nome: tam?.nome || "", preco: num(tam?.preco),
    complementos: [...itemAtual.complementos], adicionais: [...itemAtual.adicionais],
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

  const salvo = store.adicionarPedido(JSON.parse(JSON.stringify(p)), new Date(), serieDoAparelho(lerSync(), imp === impUSB));
  backupNoPC();
  atualizarAvisoBackup();
  sincronizar();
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
  $("dlgNumero").textContent = numeroDoPedido(p);
  $("dlgTitulo").textContent = "Pedido salvo";
  $("dlgAviso").hidden = true;
  $("dlgTexto").textContent = textoDialogo(p);
  const temWhats = p.origem !== "ifood";
  $("dlgWhats").hidden = !temWhats;
  $("dlgCopiar").hidden = !temWhats;
  if (temWhats) $("dlgWhats").href = linkWhatsApp(p.cliente?.telefone, mensagemWhatsApp(p, loja()));
  $("dlgPedido").showModal();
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
  $("syncInfo").textContent = sync.configurado ? sync.situacao() : "";

  $("listaPedidos").replaceChildren(...lista.map((p) => {
    const t = calcularTotais(p);
    const hora = new Date(p.criadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const itens = p.itens.map((i) => `${i.qtd}x ${i.nome}`).join(", ");
    const quem = p.origem === "ifood" ? `iFood ${p.codigoIfood || ""}` : (p.cliente?.nome || "Sem nome");
    return h("li", { class: "ped" + (p.cancelado ? " cancelado" : "") },
      h("div", { class: "ped-topo" },
        h("span", { class: "ped-num" }, numeroDoPedido(p)),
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
            if (!p.cancelado && !confirm(`Cancelar o pedido ${numeroDoPedido(p)}? Ele sai do total do dia.`)) return;
            store.atualizarPedido(p.id, { cancelado: !p.cancelado });
            renderPedidos();
            sincronizar();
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
  const cfg = lerConfig();
  $("pubToken").value = cfg.token ? "••••••••••••" : "";
  $("pubRepo").value = cfg.repo || REPO_PADRAO;
  $("pubStatus").textContent = cfg.token ? "Código de acesso salvo neste celular." : "Nenhum código de acesso salvo.";
  preencherSync();
}

$("btnSalvarLoja").addEventListener("click", async () => {

  for (const [id, k] of Object.entries(camposLoja)) loja()[k] = k === "taxaEntrega" ? num($(id).value) : $(id).value.trim();
  loja().imprimirMontagem = $("cfgMontagem").checked;
  loja().imprimirLogo = $("cfgLogo").checked;
  store.salvar() ? toast("Dados da loja salvos.") : toast("Não consegui salvar.", true);
  $("nomeLoja").textContent = loja().nome;
  $("taxa").value = loja().taxaEntrega;
  atualizarFormulario();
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

// ---------- aba Cardápio (editar e publicar no site) ----------
const telaCardapio = iniciarTelaCardapio({
  store,
  aoMudarCardapio: () => {
    itemAtual = itemVazio();
    renderMontagem();
    $("taxa").value = loja().taxaEntrega;
    atualizarFormulario();
  },
});

// ---------- publicação: código de acesso ----------
$("btnPubSalvar").addEventListener("click", async () => {
  const atual = lerConfig();
  const digitado = $("pubToken").value.trim();
  const token = digitado && !digitado.startsWith("•") ? digitado : atual.token;
  const repo = $("pubRepo").value.trim() || REPO_PADRAO;
  $("pubStatus").textContent = "Testando…";
  try {
    await testarAcesso({ token, repo });
    salvarConfig({ token, repo });
    preencherAjustes();
    $("pubStatus").textContent = "Tudo certo: este celular já pode publicar o cardápio.";
    toast("Publicação configurada.");
  } catch (e) {
    $("pubStatus").textContent = e.message;
    toast(e.message, true);
  }
});
$("btnPubApagar").addEventListener("click", () => {
  apagarConfig();
  preencherAjustes();
  toast("Código de acesso removido deste celular.");
});

// ---------- sincronização entre PC e celular ----------
const sync = new Sincronizador({ store });
const telaAtiva = () => document.querySelector(".tela.ativa")?.id;

function mostrarSync() {
  const t = sync.situacao();
  $("syncStatus").textContent = t;
  if (telaAtiva() === "tela-pedidos") $("syncInfo").textContent = sync.configurado ? t : "";
}

/** Uma rodada em segundo plano; erros só aparecem no status (sem internet é normal). */
function sincronizar() {
  if (!sync.configurado) return;
  sync.sincronizar().catch(() => {}).finally(mostrarSync);
}

sync.addEventListener("sincronizado", (e) => {
  if (!e.detail.recebidos) return;
  log(`Sincronização: ${e.detail.recebidos} ${e.detail.recebidos === 1 ? "pedido recebido" : "pedidos recebidos"}.`);
  if (telaAtiva() === "tela-pedidos") renderPedidos();
  backupNoPC(); // no PC, o backup diário já inclui os pedidos do celular
});
sync.addEventListener("erro", (e) => log("Sincronização: " + e.detail, true));

const setPapel = segmento("syncPapel", () => {});
function papelEscolhido() {
  return $("syncPapel").querySelector("button.sel")?.dataset.v || "auto";
}

function preencherSync() {
  const cfg = lerSync();
  $("syncUrl").value = cfg.url || "";
  $("syncToken").value = cfg.token ? "••••••••••••" : "";
  setPapel(cfg.papel || "auto");
  mostrarSync();
}

$("btnSyncSalvar").addEventListener("click", async () => {
  const atual = lerSync();
  const digitado = $("syncToken").value.trim();
  const token = digitado && !digitado.startsWith("•") ? digitado : atual.token;
  let url;
  try { url = normalizarUrl($("syncUrl").value); } catch (e) { toast(e.message, true); return; }
  if (!url || !token) { toast("Preencha o endereço e o código de acesso.", true); return; }
  $("syncStatus").textContent = "Testando…";
  try {
    await testarServidor({ url, token });
  } catch (e) {
    $("syncStatus").textContent = e.message;
    toast(e.message, true);
    return;
  }
  const papel = papelEscolhido();
  // outro servidor: começa do zero (recebe tudo e manda tudo)
  const mudouServidor = url !== atual.url;
  salvarSync({ ...(mudouServidor ? {} : atual), url, token, papel: papel === "auto" ? undefined : papel });
  if (mudouServidor) store.esquecerEnvios();
  preencherSync();
  toast("Sincronização ligada.");
  sincronizar();
});
$("btnSyncDesligar").addEventListener("click", () => {
  if (!confirm("Desligar a sincronização neste aparelho? Os pedidos daqui continuam salvos.")) return;
  salvarSync({});
  preencherSync();
  toast("Sincronização desligada neste aparelho.");
});
$("btnSyncAgora").addEventListener("click", async () => {
  if (!sync.configurado) { toast("Primeiro salve o endereço e o código de acesso.", true); return; }
  $("syncStatus").textContent = "Sincronizando…";
  try {
    const r = await sync.sincronizar();
    toast(`Sincronizado: ${r.enviados} enviados, ${r.recebidos} recebidos.`);
  } catch (e) {
    toast(e.message, true);
  }
  mostrarSync();
});

// ---------- backup ----------
function baixarBackup() {
  const blob = new Blob([store.exportar()], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `backup-sonho-gelado-${hojeISO()}.json` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  store.marcarBackup();
  atualizarAvisoBackup();
  toast("Backup baixado. Guarde o arquivo fora do celular (Drive ou WhatsApp).");
}
$("btnExportar").addEventListener("click", baixarBackup);
$("btnBackupAgora").addEventListener("click", baixarBackup);
$("arqImportar").addEventListener("change", async (e) => {
  const arq = e.target.files?.[0];
  if (!arq) return;
  if (!confirm("Restaurar o backup substitui os dados atuais deste celular. Continuar?")) { e.target.value = ""; return; }
  try {
    const descartados = store.importar(await arq.text());
    toast(descartados
      ? `Backup restaurado. ${descartados} ${descartados === 1 ? "pedido estragado foi ignorado" : "pedidos estragados foram ignorados"}.`
      : "Backup restaurado.", descartados > 0);
    atualizarAvisoBackup();
    await prepararLogo();
    preencherAjustes();
    limparNovoPedido();
    $("nomeLoja").textContent = loja().nome;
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
$("btnSyncCardapio").addEventListener("click", async () => {
  try {
    const r = await fetch("../cardapio.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("não encontrei o cardápio do site");
    const c = normalizarCardapioPublico(await r.json());
    if (!confirm(`Substituir o cardápio do app pelo do site (${c.tamanhos.length} tamanhos, ${c.adicionais.length} adicionais)?`)) return;
    store.estado.cardapio = { tamanhos: c.tamanhos, complementos: c.complementos, adicionais: c.adicionais };
    Object.assign(loja(), { taxaEntrega: c.loja.taxaEntrega, aberto: c.loja.aberto, aviso: c.loja.aviso });
    telaCardapio.recarregar();
    store.salvar();
    itemAtual = itemVazio();
    renderMontagem();
    preencherAjustes();
    $("taxa").value = loja().taxaEntrega;
    atualizarFormulario();
    toast("Cardápio atualizado.");
  } catch (e) {
    toast("Não consegui atualizar: " + e.message, true);
  }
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
atualizarAvisoBackup();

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

// sincroniza ao abrir, a cada 20 s com o app na tela, ao voltar para o app e quando a internet volta
if (ehLoja) {
  sincronizar();
  setInterval(() => { if (document.visibilityState === "visible") sincronizar(); }, 20000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sincronizar(); });
  window.addEventListener("online", sincronizar);
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
