// pedir.js — cardápio digital do cliente: monta o pedido e envia pelo WhatsApp da loja.
import { brl, subtotalItem, calcularTotais, validarItem, EXTRAS, limiteExtra, contarExtra, extrasDoItem } from "./pedido.js";
import { mensagemParaLoja, codigoLink, reprecificar } from "./pedidoweb.js";
import { nuvemConfigurada, enviarPedidoOnline, ouvirSituacao } from "./nuvem.js";
import { FIREBASE_CONFIG } from "./firebase-config.js";
import { buscarCardapioPublicado } from "./publicar.js";
import { gerarPix } from "./pix.js";
import { lerTamanho, alturaCopo, colunas, complementosIguais, resumoComplementos, contarEscolhidos, cabemTres, fraseAbertura, fatosAbertura, usaLetreiro } from "./visual.js";

const $ = (id) => document.getElementById(id);
let cardapio;
let enviando = false;
const pedido = { origem: "whatsapp", entrega: true, pagamento: "pix", itens: [], cliente: {} };
const itemVazio = () => ({ tamanhoId: null, complementos: [], frutas: [], caldas: [], adicionais: [], qtd: 1 });
let item = itemVazio();

function h(tag, props = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const f of filhos.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}

function icone(id) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

/** Desenho do tamanho: copo que cresce com os ml, dupla de copos, marmita ou pote. */
function desenhoTamanho({ tipo, ml }) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const parte = (classe, d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("class", classe);
    p.setAttribute("d", d);
    svg.append(p);
  };
  const vaso = (cx, topo, boca, base) => {
    parte("vaso", `M${cx - boca} ${topo + 4}L${cx - base} 62q.3 2 2.3 2H${cx + base - 2.3}q2 0 2.3-2L${cx + boca} ${topo + 4}Z`);
    parte("tampa", `M${cx - boca} ${topo}H${cx + boca}a3 3 0 0 1 0 6H${cx - boca}a3 3 0 0 1 0-6Z`);
  };
  const copo = (cx) => { const a = alturaCopo(ml); vaso(cx, 64 - a, a * 0.36, a * 0.25); };
  if (tipo === "dupla") { copo(20); copo(60); }
  else if (tipo === "marmita") vaso(42, 28, 37, 29);
  else if (tipo === "pote") vaso(30, 6, 25, 19);
  else copo(24);
  svg.setAttribute("viewBox", `0 0 ${{ dupla: 80, marmita: 84, pote: 60 }[tipo] || 48} 64`);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

let timer;
function toast(msg, erro = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (erro ? " erro" : "");
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { t.hidden = true; }, erro ? 4000 : 2200);
}

function segmento(id, aoMudar) {
  $(id).addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    $(id).querySelectorAll("button").forEach((x) => { x.classList.toggle("sel", x === b); x.ariaPressed = String(x === b); });
    aoMudar(b.dataset.v);
  });
}

// ---------- montagem do copo ----------
const tamanho = () => cardapio.tamanhos.find((t) => t.id === item.tamanhoId);

/** Num copo que leva menos, tira as frutas e caldas que passaram do limite. */
function cortarExtras(tam) {
  for (const x of EXTRAS) item[x.campo] = item[x.campo].slice(0, tam ? limiteExtra(tam, x) : 0);
}

function renderExtras(x) {
  const tam = tamanho();
  const max = tam ? limiteExtra(tam, x) : Infinity;
  const escolhidos = item[x.campo];
  $("bloco" + x.titulo).hidden = !cardapio[x.campo].length || max === 0;
  const cont = $("cont" + x.titulo);
  cont.textContent = tam ? contarEscolhidos(escolhidos.length, max, true) : "";
  cont.classList.toggle("cheio", escolhidos.length >= max);
  $(x.campo).classList.toggle("tres", cabemTres(cardapio[x.campo]));
  $(x.campo).replaceChildren(...cardapio[x.campo].map((nome) => {
    const sel = escolhidos.includes(nome);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""), ariaPressed: String(sel),
      onclick: () => {
        if (sel) item[x.campo] = escolhidos.filter((n) => n !== nome);
        else if (!tam) return toast("Escolha o tamanho primeiro.", true);
        else if (max === 1) item[x.campo] = [nome]; // só cabe uma: tocar em outra troca
        else if (escolhidos.length >= max) return toast(`Esse copo leva até ${contarExtra(x, max)} grátis.`, true);
        else escolhidos.push(nome);
        renderMontagem();
      },
    }, nome);
  }));
}

function renderMontagem() {
  const tam = tamanho();
  const iguais = complementosIguais(cardapio.tamanhos);
  const larguras = colunas(cardapio.tamanhos.map((t) => t.nome));
  $("infoTam").textContent = resumoComplementos(iguais);
  $("tamanhos").replaceChildren(...cardapio.tamanhos.map((t, n) => { const v = lerTamanho(t.nome); return h("button", {
    type: "button", class: `tam col${larguras[n]}` + (t.id === item.tamanhoId ? " sel" : ""), ariaPressed: String(t.id === item.tamanhoId),
    onclick: () => { item.tamanhoId = t.id; item.complementos = item.complementos.slice(0, t.gratis); cortarExtras(t); renderMontagem(); },
  },
  desenhoTamanho(v),
  h("b", {}, v.prefixo ? h("span", { class: "so-leitor" }, v.prefixo) : null, v.rotulo,
    iguais == null ? h("small", {}, `${t.gratis} grátis`) : null),
  h("strong", {}, h("small", {}, "R$"), brl(t.preco).slice(2))); }));

  const limite = tam ? tam.gratis : Infinity;
  $("contComp").textContent = tam ? contarEscolhidos(item.complementos.length, limite) : "";
  $("contComp").classList.toggle("cheio", item.complementos.length >= limite);

  $("complementos").replaceChildren(...cardapio.complementos.map((c) => {
    const sel = item.complementos.includes(c);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""), ariaPressed: String(sel),
      onclick: () => {
        if (sel) item.complementos = item.complementos.filter((x) => x !== c);
        else if (!tam) return toast("Escolha o tamanho primeiro.", true);
        else if (item.complementos.length >= limite) return toast(`Esse copo leva até ${limite} complementos. Os extras estão em Adicionais.`, true);
        else item.complementos.push(c);
        renderMontagem();
      },
    }, c);
  }));

  EXTRAS.forEach(renderExtras);

  $("adicionais").replaceChildren(...cardapio.adicionais.map((a) => {
    const sel = item.adicionais.some((x) => x.nome === a.nome);
    return h("button", {
      type: "button", class: "chip" + (sel ? " sel" : ""), ariaPressed: String(sel),
      onclick: () => {
        item.adicionais = sel ? item.adicionais.filter((x) => x.nome !== a.nome) : [...item.adicionais, { ...a }];
        renderMontagem();
      },
    }, a.nome, h("small", {}, "+" + brl(a.preco)));
  }));

  $("qtd").textContent = item.qtd;
  if (pedido.cliente) atualizar(); // atualiza o aviso da barra
  const b = $("btnAddItem");
  b.disabled = !tam;
  b.className = "btn largo " + (tam ? "add" : "sec");
  if (tam) b.replaceChildren(h("span", {}, "Adicionar"), " ", h("span", {}, brl(subtotalItem({ ...item, preco: tam.preco }))));
  else b.textContent = "Escolha o tamanho";
}

$("qtdMenos").addEventListener("click", () => { item.qtd = Math.max(1, item.qtd - 1); renderMontagem(); });
$("qtdMais").addEventListener("click", () => { item.qtd = Math.min(20, item.qtd + 1); renderMontagem(); });

/** Coloca o copo em montagem no pedido. Retorna true se deu certo. */
function adicionarItem() {
  const tam = tamanho();
  const novo = {
    tamanhoId: tam?.id, nome: tam?.nome, preco: tam?.preco, qtd: item.qtd,
    complementos: [...item.complementos], frutas: [...item.frutas], caldas: [...item.caldas], adicionais: [...item.adicionais], obs: $("obsItem").value.trim(),
  };
  const erros = validarItem(novo, tam);
  if (erros.length) { toast(erros[0], true); return false; }
  pedido.itens.push(novo);
  item = itemVazio();
  $("obsItem").value = "";
  renderMontagem();
  atualizar();
  return true;
}

$("btnAddItem").addEventListener("click", () => {
  if (!adicionarItem()) return;
  toast("Adicionado ao seu pedido.");
  $("blocoCarrinho").scrollIntoView({ behavior: "smooth", block: "center" });
});

/** Há um copo escolhido que ainda não foi adicionado? */
const emMontagem = () => !!tamanho();

function descreverMontagem() {
  const tam = tamanho();
  const partes = [...item.complementos, ...item.frutas, ...item.caldas, ...item.adicionais.map((a) => a.nome)];
  return `${item.qtd}x ${tam.nome}` + (partes.length ? ` com ${partes.join(", ")}` : "");
}

// ---------- pedido ----------
function lerDados() {
  pedido.cliente = {
    nome: $("cliNome").value.trim(), telefone: $("cliTel").value.trim(),
    endereco: $("cliEnd").value.trim(), bairro: $("cliBairro").value.trim(), referencia: $("cliRef").value.trim(),
  };
  pedido.trocoPara = $("trocoPara").value;
  pedido.obs = $("obsPedido").value.trim();
  pedido.taxaEntrega = pedido.entrega ? cardapio.loja.taxaEntrega : 0;
}

function atualizar() {
  lerDados();
  $("camposEndereco").hidden = !pedido.entrega;
  $("campoTroco").hidden = pedido.pagamento !== "dinheiro";
  $("infoPg").textContent = pedido.pagamento === "pix"
    ? "O código Pix aparece assim que a loja confirmar o pedido."
    : pedido.pagamento === "cartao" ? "A maquininha vai com o entregador." : "";

  $("blocoCarrinho").hidden = pedido.itens.length === 0;
  $("carrinho").replaceChildren(...pedido.itens.map((i, idx) => h("li", {},
    h("div", { class: "info" },
      h("b", {}, `${i.qtd}x ${i.nome}`),
      i.complementos.length ? h("small", {}, i.complementos.join(", ")) : null,
      extrasDoItem(i).map((x) => h("small", {}, `${x.titulo}: ${x.nomes.join(", ")}`)),
      i.adicionais.length ? h("small", {}, "+ " + i.adicionais.map((a) => a.nome).join(", ")) : null,
      i.obs ? h("small", {}, "Obs: " + i.obs) : null,
    ),
    h("span", { class: "preco" }, brl(subtotalItem(i))),
    h("button", { type: "button", class: "remover", ariaLabel: "Remover", onclick: () => { pedido.itens.splice(idx, 1); atualizar(); } }, icone("i-x")),
  )));

  const t = calcularTotais(pedido);
  const n = pedido.itens.reduce((s, i) => s + i.qtd, 0);
  $("barraValor").textContent = brl(n ? t.total : 0);
  $("barraQtd").textContent = emMontagem() ? "Toque em Adicionar para incluir o açaí"
    : n === 0 ? "Nenhum item"
    : `${n} ${n === 1 ? "copo" : "copos"}` + (pedido.entrega ? `, entrega ${brl(t.taxa)}` : "");
  $("barraQtd").classList.toggle("pendente", emMontagem());
}

["cliNome", "cliTel", "cliEnd", "cliBairro", "cliRef", "trocoPara", "obsPedido"].forEach((id) => $(id).addEventListener("input", atualizar));
segmento("tipoEntrega", (v) => { pedido.entrega = v === "entrega"; atualizar(); });
segmento("pagamento", (v) => { pedido.pagamento = v; atualizar(); });

$("btnEnviar").addEventListener("click", () => {
  if (!cardapio.loja.aberto) return toast("A loja está fechada agora.", true);
  if (emMontagem()) {
    // o cliente montou o copo mas esqueceu de tocar em "Adicionar"
    $("pendTexto").textContent = `Você montou ${descreverMontagem()}, mas ele ainda não está no pedido.`;
    $("pendSem").hidden = pedido.itens.length === 0;
    $("toast").hidden = true;
    $("dlgPendente").showModal();
    return;
  }
  enviar();
});

$("pendAdicionar").addEventListener("click", () => {
  $("dlgPendente").close();
  if (adicionarItem()) enviar();
});
$("pendSem").addEventListener("click", () => {
  $("dlgPendente").close();
  item = itemVazio();
  renderMontagem();
  enviar();
});
$("pendVoltar").addEventListener("click", () => {
  $("dlgPendente").close();
  $("btnAddItem").scrollIntoView({ behavior: "smooth", block: "center" });
});

async function enviar() {
  lerDados();
  if (!pedido.itens.length) return toast("Adicione pelo menos um açaí.", true);
  if (!pedido.cliente.nome) { $("cliNome").focus(); return toast("Informe seu nome.", true); }
  if (pedido.entrega && !pedido.cliente.endereco) { $("cliEnd").focus(); return toast("Informe o endereço de entrega.", true); }
  if (pedido.cliente.telefone.replace(/\D/g, "").length < 10) { $("cliTel").focus(); return toast("Informe seu WhatsApp com DDD.", true); }
  const t = calcularTotais(pedido);
  if (pedido.pagamento === "dinheiro" && pedido.trocoPara && Number(pedido.trocoPara) < t.total) {
    return toast("O valor do troco é menor que o total.", true);
  }
  // a página pode estar aberta há horas: confere se a loja ainda atende e se os preços valem
  $("btnEnviar").disabled = true;
  const mudou = await conferirCardapio(4000);
  $("btnEnviar").disabled = !cardapio.loja.aberto;
  if (mudou) return;
  const msg = await mensagemWhats();
  // 1) pedido online: cai direto no app da loja, que confirma com um toque
  if (nuvemConfigurada() && cardapio.loja.pedidosOnline !== false) {
    const b = $("btnEnviar");
    enviando = true;
    b.disabled = true;
    const rotulo = b.lastChild.textContent;
    b.lastChild.textContent = "Enviando…";
    try {
      const id = await enviarPedidoOnline(pedido);
      const pix = pedido.pagamento === "pix" && cardapio.loja.pix;
      const meu = {
        id, quando: Date.now(), total: t.total, whats: linkWhats(msg),
        pix: pix ? gerarPix({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: t.total }) : "",
      };
      guardarMeuPedido(meu);
      mostrarEnviado(meu);
      return;
    } catch {
      toast("Não consegui enviar online. Vamos mandar pelo WhatsApp.", true);
      await new Promise((r) => setTimeout(r, 1200));
    } finally {
      enviando = false;
      b.disabled = false;
      b.lastChild.textContent = rotulo;
    }
  }
  // 2) reserva: WhatsApp com o link para a loja abrir no app
  location.href = linkWhats(msg);
}

async function mensagemWhats() {
  let link = "";
  try { link = new URL("loja/#p=" + await codigoLink(pedido), location.href).href; } catch { /* navegador antigo: vai só o texto */ }
  return mensagemParaLoja(pedido, { nome: cardapio.loja.nome, taxaEntrega: cardapio.loja.taxaEntrega }, link);
}

const linkWhats = (msg) => `https://wa.me/${cardapio.loja.whatsapp}?text=${encodeURIComponent(msg)}`;

// O pedido enviado fica guardado só nesta aba: ir ao app do banco e voltar pode recarregar a página.
const CHAVE_MEU = "sonhogelado.meupedido";
function guardarMeuPedido(meu) {
  try {
    if (meu) sessionStorage.setItem(CHAVE_MEU, JSON.stringify(meu));
    else sessionStorage.removeItem(CHAVE_MEU);
  } catch { /* sem storage */ }
}
function meuPedido() {
  try {
    const meu = JSON.parse(sessionStorage.getItem(CHAVE_MEU));
    return meu?.id && Date.now() - meu.quando < 3 * 3600e3 ? meu : null;
  } catch { return null; }
}

const DEMORA = 5 * 60e3;
/** Título, texto e se já pode pagar, conforme a resposta da loja. */
const SITUACOES = {
  enviado: ["Pedido enviado", "Aguardando a loja confirmar. Deixe esta tela aberta.", false],
  demorou: ["Pedido enviado", "A loja ainda não confirmou. Chame no WhatsApp para garantir seu pedido.", false],
  // não deu para acompanhar a resposta: não promete nada e deixa pagar, como era antes
  semResposta: ["Pedido enviado", "Para ter certeza de que a loja viu, chame no WhatsApp.", true],
  recebido: ["Pedido recebido ✔", "A loja confirmou seu pedido.", true],
  recusado: ["Pedido não aceito", "A loja não pôde aceitar este pedido. Não faça o pagamento. Fale com ela no WhatsApp.", false],
};

function mostrarEnviado(meu) {
  $("toast").hidden = true;
  $("conteudo").hidden = true;
  $("barraTotal").hidden = true;
  $("enviadoTotal").textContent = brl(meu.total);
  $("enviadoWhats").href = meu.whats;
  $("enviadoPixCodigo").value = meu.pix;
  $("btnCopiarPix").onclick = async () => {
    try { await navigator.clipboard.writeText(meu.pix); toast("Código Pix copiado. Cole no app do seu banco."); }
    catch { $("enviadoPixCodigo").select(); toast("Segure no código e copie.", true); }
  };
  let respondido = false;
  const situacao = (s) => {
    const [titulo, texto, podePagar] = SITUACOES[s];
    $("enviado").dataset.situacao = s;
    $("enviadoTitulo").textContent = titulo;
    $("enviadoTexto").textContent = texto;
    $("enviadoPix").hidden = !(meu.pix && podePagar);
    $("enviadoEsperaPix").hidden = !(meu.pix && (s === "enviado" || s === "demorou"));
  };
  situacao("enviado");
  setTimeout(() => { if (!respondido) situacao("demorou"); }, Math.max(0, meu.quando + DEMORA - Date.now()));
  const semResposta = () => { if (!respondido) { respondido = true; situacao("semResposta"); } };
  ouvirSituacao(meu.id, (s) => {
    if (s !== "recebido" && s !== "recusado") return;
    respondido = true;
    situacao(s);
  }, semResposta).catch(semResposta);
  $("enviado").hidden = false;
  window.scrollTo({ top: 0 });
}

$("btnNovoPedido").addEventListener("click", () => { guardarMeuPedido(null); location.reload(); });

// ---------- guia "Como pedir" ----------
// Aparece sozinho só na primeira visita e com a loja aberta; depois, pelo botão do topo.
// Os "?." cobrem quem ainda tem o index.html antigo guardado no navegador logo após uma atualização.
const CHAVE_GUIA = "sonhogelado.guiavisto";
/** Anota que o guia já foi visto. Retorna false se o navegador não deixa guardar. */
function anotarGuia() {
  try { localStorage.setItem(CHAVE_GUIA, "1"); return true; } catch { return false; }
}
function guiaVisto() {
  try { return localStorage.getItem(CHAVE_GUIA) === "1"; } catch { return true; } // sem como lembrar, não insiste
}
function abrirGuia(primeira = false) {
  $("guiaPular").textContent = primeira ? "Pular" : "Fechar";
  $("dlgGuia").showModal();
  $("dlgGuia").focus(); // sem isso o navegador destaca o "Pular"
}
/** Mostrar já conta como visto: se a página recarregar, o guia não volta a atrapalhar. */
function guiaPrimeiraVisita() {
  if (!$("dlgGuia") || !cardapio.loja.aberto || guiaVisto() || !anotarGuia()) return;
  abrirGuia(true);
}
$("btnComoPedir")?.addEventListener("click", () => abrirGuia());
for (const id of ["guiaPular", "guiaComecar"]) $(id)?.addEventListener("click", () => $("dlgGuia").close());
$("dlgGuia")?.addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }); // toque fora

// ---------- início ----------
const buscar = () => buscarCardapioPublicado({ nuvem: nuvemConfigurada() ? FIREBASE_CONFIG : null });

async function iniciar() {
  const meu = meuPedido();
  if (meu) {
    $("carregando").hidden = true;
    mostrarEnviado(meu);
    return;
  }
  try {
    cardapio = await buscar();
  } catch {
    $("carregando").hidden = true;
    $("erroCardapio").hidden = false;
    return;
  }
  $("carregando").hidden = true;
  $("conteudo").hidden = false;
  $("barraTotal").hidden = false;
  mostrarCardapio();
  $("btnComoPedir")?.removeAttribute("hidden");
  guiaPrimeiraVisita();
}

function mostrarCardapio() {
  $("nomeLoja").textContent = cardapio.loja.nome;
  $("letreiro").hidden = !usaLetreiro(cardapio.loja.nome);
  $("nomeLoja").className = $("letreiro").hidden ? "" : "so-leitor";
  $("capaFrase").textContent = fraseAbertura(cardapio);
  $("capaFatos").replaceChildren(...fatosAbertura(cardapio).map(([rotulo, valor]) => h("li", {}, rotulo, h("b", {}, valor))));
  $("capaFatos").hidden = false;
  document.title = `${cardapio.loja.nome} — Faça seu pedido`;
  const { aberto } = cardapio.loja;
  $("estadoLoja").textContent = aberto ? "Aberta agora" : "Fechada agora";
  $("estadoLoja").className = "estado-loja " + (aberto ? "aberta" : "fechada");
  $("estadoLoja").hidden = false;
  $("btnEnviar").lastChild.textContent = aberto ? "Enviar pedido" : "Loja fechada";
  const aviso = [aberto ? "" : "Estamos fechados no momento.", cardapio.loja.aviso].filter(Boolean).join(" ");
  $("avisoLoja").textContent = aviso;
  $("avisoLoja").hidden = !aviso;
  $("infoTaxa").textContent = `Taxa de entrega: ${brl(cardapio.loja.taxaEntrega)}.`;
  $("btnEnviar").disabled = !cardapio.loja.aberto;
  renderMontagem();
  atualizar();
}

/**
 * Quem volta para o link já aberto (aba antiga, atalho) vê o cardápio de agora, sem recarregar.
 * Retorna true se algo mudou.
 */
async function conferirCardapio(limite = 20000) {
  if (document.visibilityState !== "visible" || !cardapio || enviando || !$("enviado").hidden) return false;
  let novo;
  try {
    novo = await Promise.race([buscar(), new Promise((_, rej) => { setTimeout(rej, limite); })]);
  } catch { return false; } // sem internet: fica como está
  if (enviando || !$("enviado").hidden || JSON.stringify(novo) === JSON.stringify(cardapio)) return false;
  const estavaAberta = cardapio.loja.aberto;
  cardapio = novo;
  if (!tamanho()) item.tamanhoId = null;
  item.complementos = item.complementos.filter((c) => novo.complementos.includes(c)).slice(0, tamanho()?.gratis ?? 0);
  for (const x of EXTRAS) item[x.campo] = item[x.campo].filter((n) => novo[x.campo].includes(n));
  cortarExtras(tamanho());
  item.adicionais = novo.adicionais.filter((a) => item.adicionais.some((x) => x.nome === a.nome)).map((a) => ({ ...a }));
  const tinhaItens = pedido.itens.length > 0;
  pedido.itens = reprecificar(pedido, novo).pedido.itens;
  mostrarCardapio();
  if (estavaAberta && !novo.loja.aberto) toast("A loja fechou. O pedido não foi enviado.", true);
  else if (!estavaAberta && novo.loja.aberto) toast("A loja abriu. Você já pode pedir.");
  else toast(tinhaItens ? "O cardápio mudou. Confira os preços do seu pedido." : "Cardápio atualizado.");
  return true;
}
document.addEventListener("visibilitychange", () => conferirCardapio());
// com a loja fechada, a página descobre sozinha quando ela abre
setInterval(() => { if (cardapio && !cardapio.loja.aberto) conferirCardapio(); }, 60000);
iniciar();
