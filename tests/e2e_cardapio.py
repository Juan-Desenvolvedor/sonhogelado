"""E2E do cardápio digital: cliente monta o pedido -> mensagem no WhatsApp -> link abre no app da loja.

Uso: python3 -m http.server 8765 & python3 tests/e2e_cardapio.py
"""
import re
import sys
from urllib.parse import unquote, quote
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/"
SAIDA = sys.argv[2] if len(sys.argv) > 2 else "/tmp"


def main():
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = ctx.new_page()
        page.on("pageerror", lambda e: erros.append(str(e)))
        enviados = []
        page.route("https://wa.me/**", lambda r: (enviados.append(r.request.url), r.abort()))

        page.goto(BASE + "pedir.html")
        page.wait_for_selector("#conteudo:not([hidden])")
        page.screenshot(path=f"{SAIDA}/c1-cardapio.png")

        # tentar enviar vazio
        page.click("#btnEnviar")
        assert "Adicione" in page.inner_text("#toast")

        # esqueceu de tocar em "Adicionar": lembrete e "Adicionar e enviar"
        page.click("text=Açaí 300 ml")
        page.click("#complementos >> text=Mel")
        assert "Adicionar" in page.inner_text("#barraQtd")
        page.fill("#cliNome", "Ana")
        page.fill("#cliEnd", "Rua A, 1")
        page.click("#btnEnviar")
        page.wait_for_selector("#dlgPendente[open]")
        assert "1x Açaí 300 ml com Mel" in page.inner_text("#pendTexto")
        assert page.is_hidden("#pendSem"), "sem itens no pedido não pode enviar vazio"
        page.screenshot(path=f"{SAIDA}/c0-lembrete.png")
        page.click("#pendAdicionar")
        page.wait_for_timeout(400)
        assert enviados and "1x Açaí 300 ml" in unquote(enviados[-1]), enviados
        enviados.clear()
        page.goto(BASE + "pedir.html")
        page.wait_for_selector("#conteudo:not([hidden])")

        page.click("text=Açaí 500 ml")
        page.click("#complementos >> text=Granola")
        page.click("#complementos >> text=Paçoca")
        page.click("#adicionais >> text=Nutella")
        page.click("#qtdMais")
        page.click("#btnAddItem")
        page.fill("#cliNome", "João Ação")
        page.click("#btnEnviar")
        assert "endereço" in page.inner_text("#toast")
        page.fill("#cliEnd", "Rua São José, 12")
        page.fill("#cliBairro", "Centro")
        page.click("#pagamento >> text=Dinheiro")
        page.fill("#trocoPara", "100")
        assert page.inner_text("#barraValor") == "R$ 53,00"
        page.screenshot(path=f"{SAIDA}/c2-pedido.png", full_page=True)
        page.click("#btnEnviar")
        page.wait_for_timeout(500)
        assert enviados, "não abriu o WhatsApp"
        url = enviados[0]
        assert url.startswith("https://wa.me/5532988976551?text="), url
        msg = unquote(url.split("text=", 1)[1])
        assert "*Nome:* João Ação" in msg and "*Total: R$ 53,00*" in msg, msg
        assert "http" not in msg and "importar" not in msg, "a mensagem do cliente não pode ter link"

        # loja recebe pelo "Compartilhar" do Android (share target -> ?texto=...)
        # com preço do 500 ml alterado no app, para provar que vale o preço da loja
        app = ctx.new_page()
        app.on("pageerror", lambda e: erros.append(str(e)))
        app.goto(BASE)
        app.click(".abas >> text=Ajustes")
        app.click("summary:has-text('Cardápio') >> nth=1")
        app.click("#btnSalvarCardapio")
        app.evaluate("""() => {
          const k = 'sonhogelado.v1';
          const e = JSON.parse(localStorage.getItem(k));
          e.cardapio.tamanhos.find(t => t.id === 't500').preco = 20;
          localStorage.setItem(k, JSON.stringify(e));
        }""")
        app.goto(BASE + "?texto=" + quote(msg))
        app.wait_for_selector("#avisoImport:not([hidden])")
        assert "João Ação" in app.inner_text("#avisoImport") and "null" not in app.inner_text("#avisoImport")
        assert app.input_value("#cliEnd") == "Rua São José, 12"
        assert app.input_value("#cliBairro") == "Centro"
        assert app.input_value("#trocoPara") == "100"
        assert app.inner_text("#barraValor") == "R$ 57,00", app.inner_text("#barraValor")  # (20+5)*2 + 7
        assert "texto=" not in app.url
        app.screenshot(path=f"{SAIDA}/c3-importado.png", full_page=True)
        app.click("#dlgFechar") if app.is_visible("#dlgFechar") else None

        # loja cola a mensagem (copiada do WhatsApp, sem formatação)
        app.goto(BASE)
        app.click("#btnColar")
        app.fill("#txtColar", msg.replace("*", ""))
        app.click("#btnCarregarColado")
        app.wait_for_selector("#avisoImport:not([hidden])")
        assert app.inner_text("#barraValor") == "R$ 57,00"
        app.click("#btnColar")
        app.fill("#txtColar", "oi, tá aberto?")
        app.click("#btnCarregarColado")
        assert "Não encontrei" in app.inner_text("#toast")
        app.click("#btnFecharColar")

        # link adulterado/quebrado
        app.goto(BASE + "#importar=xyz")
        app.wait_for_selector("#toast:not([hidden])")
        assert "inválido" in app.inner_text("#toast")
        b.close()

    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E CARDÁPIO OK")


if __name__ == "__main__":
    main()
