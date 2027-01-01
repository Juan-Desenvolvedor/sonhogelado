"""E2E do cardápio digital: cliente monta o pedido -> mensagem no WhatsApp -> link abre no app da loja.

Uso: python3 -m http.server 8765 & python3 tests/e2e_cardapio.py
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote, quote
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/"
SAIDA = sys.argv[2] if len(sys.argv) > 2 else "/tmp"


def sem_publicado(route):
    route.fulfill(status=404, body="{}")


def main():
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        ctx.add_init_script("try { localStorage.setItem('sonhogelado.dispositivo', 'loja') } catch (e) {}")
        ctx.add_init_script("try { localStorage.setItem('sonhogelado.guiavisto', '1') } catch (e) {}")  # o guia tem teste próprio: e2e_guia.py
        # Sem nuvem neste teste: o SDK do Firebase falha e o cardápio cai para o WhatsApp
        # (o fluxo online é coberto por tests/e2e_online.py).
        ctx.route("https://www.gstatic.com/firebasejs/**", lambda r: r.abort())
        ctx.route("https://firestore.googleapis.com/**", sem_publicado)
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
        page.fill("#cliTel", "(32) 99999-1111")
        page.fill("#cliEnd", "Rua A, 1")
        page.click("#btnEnviar")
        page.wait_for_selector("#dlgPendente[open]")
        assert "1x Açaí 300 ml com Mel" in page.inner_text("#pendTexto")
        assert page.is_hidden("#pendSem"), "sem itens no pedido não pode enviar vazio"
        page.screenshot(path=f"{SAIDA}/c0-lembrete.png")
        page.click("#pendAdicionar")
        page.wait_for_timeout(1500)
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
        page.fill("#cliTel", "(32) 98888-2222")
        page.click("#btnEnviar")
        assert "endereço" in page.inner_text("#toast")
        page.fill("#cliEnd", "Rua São José, 12")
        page.fill("#cliBairro", "Centro")
        page.click("#pagamento >> text=Dinheiro")
        page.fill("#trocoPara", "100")
        assert page.inner_text("#barraValor") == "R$ 53,00"
        page.screenshot(path=f"{SAIDA}/c2-pedido.png", full_page=True)
        page.click("#btnEnviar")
        page.wait_for_timeout(1500)
        assert enviados, "não abriu o WhatsApp"
        url = enviados[0]
        assert url.startswith("https://wa.me/5532987033610?text="), url
        msg = unquote(url.split("text=", 1)[1])
        assert "*Nome:* João Ação" in msg and "*Total: R$ 53,00*" in msg, msg
        link = re.search(r"Pedido para a loja: (http\S+)$", msg).group(1)
        assert "/loja/#p=" in link and not re.search(r"[_*~`]", link), link

        # cliente (outro aparelho) toca no link: vê o portão, não o app
        cliente = b.new_context(service_workers="block")
        cliente.route("https://firestore.googleapis.com/**", sem_publicado)
        cp = cliente.new_page()
        cp.on("pageerror", lambda e: erros.append(str(e)))
        cp.goto(link)
        cp.wait_for_selector("#portao:not([hidden])")
        assert "Seu pedido já foi enviado ✔" in cp.inner_text("#portao")
        assert cp.is_hidden(".abas") and cp.is_hidden("#barraTotal"), "app não pode aparecer para o cliente"
        assert cp.locator("text=Sou da loja").count() == 0 and cp.locator("input").count() == 0 or cp.is_hidden("#portaoPin")
        assert "#p=" not in cp.url
        cp.screenshot(path=f"{SAIDA}/c5-portao.png")
        cp.click("text=Voltar ao cardápio")
        cp.wait_for_selector("#conteudo:not([hidden])")
        assert cp.url.rstrip("/") == BASE.rstrip("/"), cp.url
        # recuperação: link de ativação libera o aparelho
        cp.goto(BASE + "loja/?ativar=loja")
        cp.wait_for_selector(".abas", state="visible")
        assert "ativar" not in cp.url
        cliente.close()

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
        # código de acesso da publicação antiga (GitHub) não fica mais guardado no aparelho
        app.evaluate("localStorage.setItem('sonhogelado.publicacao', '{\"token\":\"github_pat_TESTE\"}')")
        app.goto(BASE + "loja/")
        assert app.evaluate("localStorage.getItem('sonhogelado.publicacao')") is None

        publicado = json.loads((Path(__file__).parents[1] / "cardapio.json").read_text())
        publicado["loja"].update(aberto=False, aviso="Voltamos amanhã às 14h")

        # cliente vê a loja fechada (cardapio.json, antes da primeira publicação)
        cli = b.new_context(service_workers="block").new_page()
        cli.route("https://firestore.googleapis.com/**", sem_publicado)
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
