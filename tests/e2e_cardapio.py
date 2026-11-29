"""E2E do cardápio digital: cliente monta o pedido -> mensagem no WhatsApp -> link abre no app da loja.

Uso: python3 -m http.server 8765 & python3 tests/e2e_cardapio.py
"""
import base64
import hashlib
import json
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
        ctx.add_init_script("try { localStorage.setItem('sonhogelado.dispositivo', 'loja') } catch (e) {}")
        page = ctx.new_page()
        page.on("pageerror", lambda e: erros.append(str(e)))
        enviados = []
        page.route("https://wa.me/**", lambda r: (enviados.append(r.request.url), r.abort()))

        page.goto(BASE)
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
        page.goto(BASE)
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
        link = re.search(r"Pedido para a loja: (http\S+)$", msg).group(1)
        assert "/loja/#p=" in link and not re.search(r"[_*~`]", link), link

        # cliente (outro aparelho) toca no link: vê o portão, não o app
        cliente = b.new_context(service_workers="block")
        pin_hash = hashlib.sha256(b"sonhogelado:pin:2580").hexdigest()
        cliente.route("**/cardapio.json", lambda r: r.fulfill(status=200, content_type="application/json",
            body=json.dumps({"loja": {"nome": "Sonho Gelado Açaí", "whatsapp": "32988976551", "taxaEntrega": 7, "pinHash": pin_hash},
                             "tamanhos": [{"id": "t300", "nome": "Açaí 300 ml", "preco": 12, "gratis": 3}], "complementos": [], "adicionais": []})))
        cp = cliente.new_page()
        cp.on("pageerror", lambda e: erros.append(str(e)))
        cp.goto(link)
        cp.wait_for_selector("#portao:not([hidden])")
        assert cp.is_hidden(".abas") and cp.is_hidden("#barraTotal"), "app não pode aparecer para o cliente"
        assert "#p=" not in cp.url
        cp.screenshot(path=f"{SAIDA}/c5-portao.png")
        cp.click("summary:has-text('Sou da loja')")
        cp.fill("#portaoPin", "1111")
        cp.click("#portaoEntrar")
        cp.wait_for_selector("#toast:not([hidden])")
        assert "incorreto" in cp.inner_text("#toast")
        cp.fill("#portaoPin", "2580")
        cp.click("#portaoEntrar")
        cp.wait_for_selector(".abas", state="visible")
        assert cp.is_hidden("#portao")
        cp.goto(BASE + "loja/")
        cp.click("text=Ver o cardápio") if cp.is_visible("text=Ver o cardápio") else None
        cliente.close()
        c2 = b.new_context(service_workers="block").new_page()
        c2.goto(BASE + "loja/")
        c2.click("text=Ver o cardápio")
        c2.wait_for_selector("#conteudo:not([hidden])")
        assert c2.url.rstrip("/") == BASE.rstrip("/"), c2.url

        # loja toca no link da mensagem -> pedido abre preenchido
        loja = ctx.new_page()
        loja.on("pageerror", lambda e: erros.append(str(e)))
        loja.goto(link)
        loja.wait_for_selector("#avisoImport:not([hidden])")
        assert "João Ação" in loja.inner_text("#avisoImport")
        assert loja.inner_text("#barraValor") == "R$ 53,00", loja.inner_text("#barraValor")
        assert "#p=" not in loja.url
        # link cortado no meio do caminho
        loja.goto(link[:-3])
        loja.wait_for_selector("#toast:not([hidden])")
        assert "incompleto" in loja.inner_text("#toast"), loja.inner_text("#toast")
        loja.close()

        # loja recebe pelo "Compartilhar" do Android (share target -> ?texto=...)
        # com preço do 500 ml alterado no app, para provar que vale o preço da loja
        app = ctx.new_page()
        app.on("pageerror", lambda e: erros.append(str(e)))
        app.goto(BASE + "loja/")
        app.click(".abas >> text=Cardápio")
        app.click("#btnSalvarCardapio")
        app.evaluate("""() => {
          const k = 'sonhogelado.v1';
          const e = JSON.parse(localStorage.getItem(k));
          e.cardapio.tamanhos.find(t => t.id === 't500').preco = 20;
          localStorage.setItem(k, JSON.stringify(e));
        }""")
        app.goto(BASE + "loja/?texto=" + quote(msg))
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
        app.goto(BASE + "loja/")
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
        app.goto(BASE + "loja/#importar=xyz")
        app.wait_for_selector("#toast:not([hidden])")
        assert "inválido" in app.inner_text("#toast")
        # --- publicar o cardápio no site (API do GitHub simulada) ---
        puts = []
        def github(route):
            req = route.request
            if req.method == "PUT":
                puts.append(json.loads(req.post_data))
                route.fulfill(status=200, content_type="application/json", body='{"commit":{"sha":"c1"}}')
            elif req.url.endswith("/repos/Juan-Desenvolvedor/sonhogelado"):
                route.fulfill(status=200, content_type="application/json", body='{"permissions":{"push":true}}')
            else:
                route.fulfill(status=200, content_type="application/json", body='{"sha":"old"}')
        app.route("https://api.github.com/**", github)
        app.goto(BASE + "loja/")
        app.click(".abas >> text=Ajustes")
        app.click("summary:has-text('Publicação do site')")
        app.fill("#pubToken", "github_pat_TESTE")
        app.click("#btnPubSalvar")
        app.wait_for_function("document.querySelector('#pubStatus').textContent.includes('Tudo certo')")
        assert app.input_value("#pubToken").startswith("•"), "o código não pode aparecer na tela"
        app.click(".abas >> text=Cardápio")
        app.click("#cfgAberto")  # fecha a loja
        app.fill("#cfgAviso", "Voltamos amanhã às 14h")
        app.locator("#edAdicionais .ed-linha:not(.ed-cab) input").nth(1).fill("6")  # Nutella R$ 6
        app.click("#btnSalvarCardapio")
        app.wait_for_function("document.querySelector('#cardStatus').textContent.includes('Publicado')")
        assert len(puts) == 1 and puts[0].get("sha") == "old" and puts[0]["branch"] == "main", [{k: v for k, v in x.items() if k != "content"} for x in puts]
        publicado = json.loads(base64.b64decode(puts[0]["content"]).decode("utf-8"))
        assert publicado["loja"]["aberto"] is False and publicado["loja"]["aviso"] == "Voltamos amanhã às 14h"
        assert publicado["adicionais"][0] == {"nome": "Nutella", "preco": 6}
        app.screenshot(path=f"{SAIDA}/c4-aba-cardapio.png", full_page=True)

        # backup não leva o código de acesso
        with app.expect_download() as dl:
            app.click(".abas >> text=Ajustes")
            app.click("summary:has-text('Backup')")
            app.click("#btnExportar")
        assert "github_pat" not in open(dl.value.path()).read()

        # cliente vê a loja fechada (cardapio.json servido com o conteúdo publicado)
        cli = b.new_context(service_workers="block").new_page()
        cli.route("**/cardapio.json", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(publicado)))
        cli.goto(BASE)
        cli.wait_for_selector("#avisoLoja:not([hidden])")
        assert "fechados" in cli.inner_text("#avisoLoja")
        assert cli.is_disabled("#btnEnviar")
        b.close()

    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E CARDÁPIO OK")


if __name__ == "__main__":
    main()
