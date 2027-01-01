"""E2E da publicação do cardápio: a loja publica e o link do cliente e os outros aparelhos atualizam.

O Firebase é o falso de tests/fakes. Os "aparelhos" da loja são simulados trocando os dados
sonhogelado.* do navegador (o Firebase falso continua o mesmo).

Uso: python3 -m http.server 8765 & python3 tests/e2e_publicar.py
"""
import json
import sys
from playwright.sync_api import sync_playwright
from e2e_online import BASE, EMAIL, FAKES, rotear

ABA = ".abas >> text=Cardápio"
PRECO = "#edTamanhos .ed-linha:not(.ed-cab) input >> nth=1"
VIRAR_APARELHO = """(novo) => {
  const atual = {};
  for (const k of Object.keys(localStorage)) if (k.startsWith('sonhogelado.')) { atual[k] = localStorage[k]; localStorage.removeItem(k); }
  for (const [k, v] of Object.entries(novo)) localStorage.setItem(k, v);
  localStorage.setItem('sonhogelado.dispositivo', 'loja');
  return atual;
}"""


def main():
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        ctx.add_init_script("try { localStorage.setItem('sonhogelado.guiavisto', '1') } catch (e) {}")  # o guia tem teste próprio: e2e_guia.py
        rotear(ctx)
        ctx.add_init_script(f"localStorage.setItem('fake.email', '{EMAIL}')")
        ctx.add_init_script(path=str(FAKES / "firestore-rest.js"))
        ctx.route("http://127.0.0.1:9101/**", lambda r: r.abort())

        def pagina(url):
            pg = ctx.new_page()
            pg.on("pageerror", lambda e: erros.append(str(e)))
            pg.goto(url)
            return pg

        def status(pg, texto):
            pg.wait_for_function("t => document.querySelector('#cardStatus').textContent.includes(t)", arg=texto, timeout=6000)

        # cliente já estava com o link aberto, vendo o cardápio antigo
        cli = pagina(BASE)
        cli.wait_for_selector("#conteudo:not([hidden])")
        assert "R$ 12,00" in cli.inner_text("#tamanhos")
        cli.click("#tamanhos >> text=Açaí 300 ml")
        cli.click("#btnAddItem")

        # PC: altera sem estar conectada; um toque em publicar entra e publica
        cli.evaluate(VIRAR_APARELHO, {})
        pc = pagina(BASE + "loja/")
        pc.click(ABA)
        pc.fill(PRECO, "15")
        pc.click("#btnSalvarCardapio")
        status(pc, "Publicado")

        # o link antigo, ao voltar para a tela, mostra o preço novo e corrige o carrinho
        cli.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        cli.wait_for_function("document.querySelector('#tamanhos').textContent.includes('R$ 15,00')", timeout=5000)
        assert "R$ 15,00" in cli.inner_text("#carrinho"), cli.inner_text("#carrinho")
        assert cli.inner_text("#barraValor") == "R$ 22,00"
        cli.reload()
        cli.wait_for_selector("#conteudo:not([hidden])")
        assert "R$ 15,00" in cli.inner_text("#tamanhos")

        # celular da loja com cardápio diferente e nunca sincronizado: não perde nada, pergunta
        dados_pc = pc.evaluate(VIRAR_APARELHO, {})
        pc.close()
        cel = pagina(BASE + "loja/")
        cel.wait_for_selector("#cardConflito:not([hidden])", state="attached", timeout=6000)
        cel.click(ABA)
        assert cel.input_value(PRECO) == "12", "não pode trocar sozinho"
        cel.once("dialog", lambda d: d.accept())
        cel.click("#btnUsarPublicado")
        cel.wait_for_selector("#cardConflito", state="hidden")
        assert cel.input_value(PRECO) == "15"

        # celular publica; o PC (sem mudança própria) recebe sozinho
        cel.fill(PRECO, "16")
        cel.click("#btnSalvarCardapio")
        status(cel, "Publicado")
        # taxa trocada em Ajustes também vai para o cliente
        cel.click(".abas >> text=Ajustes")
        cel.click("summary:has-text('Loja e Pix')")
        cel.fill("#cfgTaxa", "9")
        cel.click("#btnSalvarLoja")
        cel.wait_for_function("JSON.parse(JSON.parse(localStorage['fake.fs']).cardapio.json).loja.taxaEntrega === 9", timeout=5000)
        cel.evaluate(VIRAR_APARELHO, dados_pc)
        cel.close()
        pc = pagina(BASE + "loja/")
        pc.wait_for_function("JSON.parse(localStorage['sonhogelado.v1']).cardapio.tamanhos[0].preco === 16", timeout=6000)
        pc.click(ABA)
        assert pc.input_value(PRECO) == "16" and pc.input_value("#cfgTaxaCard") == "9"
        assert pc.is_hidden("#cardConflito")

        # chega mudança enquanto ela edita: o que está sendo digitado não some
        pc.fill(PRECO, "18")
        pc.evaluate("""async () => {
          const d = JSON.parse(localStorage['fake.fs']); const c = JSON.parse(d.cardapio.json);
          c.tamanhos[0].preco = 17; d.cardapio.json = JSON.stringify(c);
          localStorage['fake.fs'] = JSON.stringify(d); new BroadcastChannel('fakefs').postMessage('mudou');
        }""")
        status(pc, "outro aparelho")
        assert pc.input_value(PRECO) == "18"
        pc.click("#btnDesfazerCardapio")
        assert pc.input_value(PRECO) == "17"

        # falha ao publicar: aviso claro, cliente segue no publicado
        pc.fill(PRECO, "19")
        pc.evaluate("localStorage.setItem('fake.falhar', '1')")
        pc.click("#btnSalvarCardapio")
        status(pc, "o link ainda mostra o cardápio anterior")
        cli.reload()
        cli.wait_for_selector("#erroCardapio:not([hidden])", timeout=5000)
        pc.evaluate("localStorage.removeItem('fake.falhar')")
        cli.reload()
        cli.wait_for_selector("#conteudo:not([hidden])")
        assert "R$ 17,00" in cli.inner_text("#tamanhos")
        # ao reabrir, o app lembra que há mudança não publicada
        pc.reload()
        pc.wait_for_selector("#cardConflito:not([hidden])", state="attached", timeout=6000)
        pc.click(ABA)
        assert pc.input_value(PRECO) == "19"
        pc.click("#btnSalvarCardapio")
        status(pc, "Publicado")
        assert pc.is_hidden("#cardConflito")
        b.close()

    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E PUBLICAR OK")


if __name__ == "__main__":
    main()
