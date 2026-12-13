// tela-cardapio.js — aba Cardápio: editar tamanhos, complementos e adicionais e publicar no site.
import { $, h, icone, num, toast } from "./ui.js";
import { montarCardapioPublico, validarCardapioPublico, publicarCardapio, lerConfig, REPO_PADRAO } from "./publicar.js";

/**
 * Liga a aba Cardápio.
 * `aoMudarCardapio` é chamado depois que o cardápio salvo no aparelho muda (para a tela de pedido se atualizar).
 * Devolve { abrir, recarregar }.
 */
export function iniciarTelaCardapio({ store, aoMudarCardapio }) {
  const loja = () => store.estado.loja;
  let rascunho;
  let editado = false;

  function recarregar() {
    rascunho = {
      cardapio: JSON.parse(JSON.stringify(store.estado.cardapio)),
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
    desenhar();
  }

  /** Ao entrar na aba: só redesenha se não houver alteração em andamento. */
  function abrir() {
    if (!editado) recarregar();
  }

  function atualizarTextoAberto() {
    $("txtAberto").textContent = $("cfgAberto").checked
      ? "Clientes podem enviar pedidos."
      : "O cardápio mostra que a loja está fechada.";
  }

  function status(msg, tipo = "") {
    $("cardStatus").textContent = msg;
    $("cardStatus").className = "dica " + tipo;
  }

  const marcar = () => { editado = true; status("Alterações não publicadas."); };

  function desenhar() {
    const c = rascunho.cardapio;
    const inp = (props) => h("input", { ...props, oninput: (e) => { props.oninput(e); marcar(); } });
    const remover = (lista, i, rotulo) => h("button", {
      type: "button", class: "remover", ariaLabel: "Remover " + rotulo,
      onclick: () => { lista.splice(i, 1); marcar(); desenhar(); },
    }, icone("i-x"));

    $("edTamanhos").replaceChildren(
      h("div", { class: "ed-linha ed-cab" }, h("span", {}, "Nome"), h("span", {}, "Preço"), h("span", {}, "Grátis"), h("span", {})),
      ...c.tamanhos.map((t, i) => h("div", { class: "ed-linha" },
        inp({ value: t.nome, ariaLabel: "Nome do tamanho", oninput: (e) => { t.nome = e.target.value; } }),
        inp({ value: t.preco, type: "number", inputMode: "decimal", step: "0.5", min: "0", ariaLabel: "Preço", oninput: (e) => { t.preco = num(e.target.value); } }),
        inp({ value: t.gratis, type: "number", inputMode: "numeric", min: "0", ariaLabel: "Complementos grátis", oninput: (e) => { t.gratis = Math.max(0, Math.round(num(e.target.value))); } }),
        remover(c.tamanhos, i, "tamanho"),
      )),
    );
    $("edComplementos").replaceChildren(...c.complementos.map((nome, i) => h("div", { class: "ed-linha comp" },
      inp({ value: nome, ariaLabel: "Complemento", oninput: (e) => { c.complementos[i] = e.target.value; } }),
      remover(c.complementos, i, "complemento"),
    )));
    $("edAdicionais").replaceChildren(
      h("div", { class: "ed-linha adic ed-cab" }, h("span", {}, "Nome"), h("span", {}, "Preço"), h("span", {})),
      ...c.adicionais.map((a, i) => h("div", { class: "ed-linha adic" },
        inp({ value: a.nome, ariaLabel: "Nome do adicional", oninput: (e) => { a.nome = e.target.value; } }),
        inp({ value: a.preco, type: "number", inputMode: "decimal", step: "0.5", min: "0", ariaLabel: "Preço", oninput: (e) => { a.preco = num(e.target.value); } }),
        remover(c.adicionais, i, "adicional"),
      )),
    );
  }

  function focarUltimo(id) {
    const campos = $(id).querySelectorAll("input");
    campos[id === "edComplementos" ? campos.length - 1 : campos.length - (id === "edTamanhos" ? 3 : 2)]?.focus();
  }

  $("addTamanho").addEventListener("click", () => {
    rascunho.cardapio.tamanhos.push({ id: "t" + Date.now().toString(36), nome: "Açaí ", preco: 0, gratis: 3 });
    marcar(); desenhar(); focarUltimo("edTamanhos");
  });
  $("addComplemento").addEventListener("click", () => {
    rascunho.cardapio.complementos.push("");
    marcar(); desenhar(); focarUltimo("edComplementos");
  });
  $("addAdicional").addEventListener("click", () => {
    rascunho.cardapio.adicionais.push({ nome: "", preco: 0 });
    marcar(); desenhar(); focarUltimo("edAdicionais");
  });
  $("cfgAberto").addEventListener("change", () => { atualizarTextoAberto(); marcar(); });
  ["cfgAviso", "cfgTaxaCard", "cfgWhatsPed"].forEach((id) => $(id).addEventListener("input", marcar));
  $("btnDesfazerCardapio").addEventListener("click", () => {
    recarregar();
    $("cardStatus").textContent = "Alterações desfeitas.";
  });

  $("btnSalvarCardapio").addEventListener("click", async () => {
    const c = rascunho.cardapio;
    const limpo = {
      tamanhos: c.tamanhos.filter((t) => t.nome.trim()).map((t) => ({ ...t, nome: t.nome.trim() })),
      complementos: [...new Set(c.complementos.map((x) => x.trim()).filter(Boolean))],
      adicionais: c.adicionais.filter((a) => a.nome.trim()).map((a) => ({ nome: a.nome.trim(), preco: num(a.preco) })),
    };
    const novaLoja = {
      ...loja(),
      aberto: $("cfgAberto").checked,
      aviso: $("cfgAviso").value.trim(),
      taxaEntrega: num($("cfgTaxaCard").value),
      whatsappPedidos: $("cfgWhatsPed").value.trim(),
    };
    const publico = montarCardapioPublico({ loja: novaLoja, cardapio: limpo });
    const erros = validarCardapioPublico(publico);
    if (erros.length) { status(erros[0], "erro"); toast(erros[0], true); return; }

    // 1) salva no aparelho (vale para o app na hora)
    store.estado.cardapio = limpo;
    store.estado.loja = novaLoja;
    if (!store.salvar()) { status("Não consegui salvar no celular.", "erro"); return; }
    aoMudarCardapio();
    recarregar();

    // 2) publica no site
    const cfg = lerConfig();
    if (!cfg.token) {
      status("Salvo neste celular. Para atualizar o site, configure a Publicação do site em Ajustes.", "erro");
      toast("Salvo no app. O site ainda não foi atualizado.");
      return;
    }
    const b = $("btnSalvarCardapio");
    b.disabled = true;
    b.textContent = "Publicando…";
    try {
      await publicarCardapio(publico, { token: cfg.token, repo: cfg.repo || REPO_PADRAO });
      const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      status(`Publicado às ${hora}. O site atualiza em 1 a 2 minutos.`, "ok");
      toast("Cardápio publicado.");
    } catch (e) {
      status("Salvo no app, mas não publicou: " + e.message, "erro");
      toast(e.message, true);
    } finally {
      b.disabled = false;
      b.textContent = "Salvar e publicar no site";
    }
  });

  return { abrir, recarregar };
}
