"""E2E dos pedidos online: cardápio -> "Firebase" (falso) -> app da loja recebe em tempo real e imprime.

O SDK do Firebase é trocado pelos módulos de tests/fakes (mesma API usada pelo app);
a impressora é a ponte USB real escrevendo num arquivo.

Uso:
  PONTE_DISPOSITIVO=/tmp/ponte-teste/lp0 PONTE_ORIGENS=http://localhost:8765 python3 ponte/ponte_impressora.py &
  python3 -m http.server 8765 &
  python3 tests/e2e_online.py /tmp/ponte-teste/lp0
"""
import os
import re
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

DISP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/ponte-teste/lp0"
BASE = "http://localhost:8765/"
FAKES = Path(__file__).parent / "fakes"
EMAIL = "loja@teste.com"


def rotear(ctx):
    def sdk(route):
        nome = route.request.url.rsplit("/", 1)[-1]
        route.fulfill(status=200, content_type="text/javascript", body=(FAKES / nome).read_text())
    ctx.route("https://www.gstatic.com/firebasejs/**", sdk)

    def config(route):
        corpo = re.sub(r'EMAIL_LOJA = "[^"]*"', f'EMAIL_LOJA = "{EMAIL}"', route.fetch().text())
        route.fulfill(status=200, content_type="text/javascript", body=corpo)
    ctx.route("**/js/firebase-config.js", config)


def main():
    erros = []
    open(DISP, "wb").close()
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1280, "height": 800}, service_workers="block")
        rotear(ctx)
        ctx.add_init_script(f"try {{ localStorage.setItem('fake.email', '{EMAIL}') }} catch (e) {{}}")
        ctx.add_init_script(path=str(FAKES / "firestore-rest.js"))

        # --- loja abre o app e entra com a conta Google da loja ---
        loja = ctx.new_page()
        loja.on("pageerror", lambda e: erros.append("loja: " + str(e)))
        loja.add_init_script("try { localStorage.setItem('sonhogelado.dispositivo', 'loja') } catch (e) {}")
        loja.goto(BASE + "loja/")
        loja.wait_for_function("document.querySelector('#statusImp').textContent.includes('Pronta')", timeout=10000)
        loja.click(".abas >> text=Ajustes")
        assert "Desconectado" in loja.inner_text("#onlineStatus"), loja.inner_text("#onlineStatus")
        loja.click("#btnEntrarGoogle")
        loja.wait_for_function("document.querySelector('#onlineStatus').textContent.includes('tempo real')", timeout=5000)
        assert loja.is_checked("#cfgAutoImprimir") and loja.is_checked("#cfgAlarme")
        loja.click(".abas >> text=Pedidos")

        # --- a loja cadastra frutas e caldas e publica; a fruta sai sozinha dos complementos ---
        loja.click(".abas >> text=Cardápio")
        for botao, lista, nome in [("#addFruta", "#edFrutas", "Morango"), ("#addFruta", "#edFrutas", "Uva"), ("#addCalda", "#edCaldas", "Chocolate")]:
            loja.click(botao)
            loja.locator(f"{lista} input").last.fill(nome)
        loja.screenshot(path="/tmp/e2e/o3-editor.png", full_page=True)
        limites = loja.locator("#limFrutas input")
        assert limites.count() == 3 and limites.first.input_value() == "1"
        limites.nth(2).fill("2")
        loja.click("#btnSalvarCardapio")
        loja.wait_for_function("document.querySelector('#cardStatus').textContent.includes('Publicado')", timeout=6000)
        comps = loja.eval_on_selector_all("#edComplementos input", "els => els.map(e => e.value)")
        assert "Morango" not in comps and "Banana" in comps, comps
        assert loja.locator("#limFrutas input").nth(2).input_value() == "2"
        loja.click(".abas >> text=Novo pedido")
        loja.click("#tamanhos >> text=Açaí 700 ml")
        assert loja.inner_text("#contFrutas") == "0/2" and loja.inner_text("#contCaldas") == "0/1"
        loja.click(".abas >> text=Pedidos")

        # --- cliente faz o pedido no cardápio (com preço adulterado no navegador dele) ---
        cli = ctx.new_page()
        cli.on("pageerror", lambda e: erros.append("cliente: " + str(e)))
        enviados = []
        cli.route("https://wa.me/**", lambda r: (enviados.append(r.request.url), r.abort()))
        cli.goto(BASE)
        cli.wait_for_selector("#conteudo:not([hidden])")
        cli.click("text=Açaí 500 ml")
        cli.click("#complementos >> text=Granola")
        cli.click("#frutas >> text=Uva")
        cli.click("#frutas >> text=Morango")
        assert cli.locator("#frutas .sel").all_inner_texts() == ["Morango"], "com limite de 1, tocar em outra troca"
        cli.click("#frutas >> text=Uva")
        cli.click("#caldas >> text=Chocolate")
        cli.click("#adicionais >> text=Nutella")
        cli.locator("#complementos").scroll_into_view_if_needed()
        cli.screenshot(path="/tmp/e2e/o4-cliente.png", full_page=True)
        cli.click("#btnAddItem")
        assert "Frutas: Uva" in cli.inner_text("#carrinho") and "Caldas: Chocolate" in cli.inner_text("#carrinho")
        cli.fill("#cliNome", "Maria Online")
        cli.fill("#cliEnd", "Rua das Flores, 45")
        cli.fill("#cliBairro", "Centro")
        cli.click("#btnEnviar")
        assert "WhatsApp com DDD" in cli.inner_text("#toast")
        cli.fill("#cliTel", "(32) 99999-0000")
        cli.click("#btnEnviar")
        cli.wait_for_selector("#enviado:not([hidden])", timeout=5000)
        assert "Pedido enviado ✔" in cli.inner_text("#enviado")
        assert "br.gov.bcb.pix" in cli.input_value("#enviadoPixCodigo")
        assert "+5532998533361" in cli.input_value("#enviadoPixCodigo")
        assert not enviados, "online não deve abrir o WhatsApp sozinho"
        cli.screenshot(path="/tmp/e2e/o1-enviado.png")

        # --- loja: pedido aparece sem recarregar e imprime sozinho ---
        loja.wait_for_function("document.querySelectorAll('.ped').length === 1", timeout=8000)
        assert "Maria Online" in loja.inner_text("#listaPedidos")
        assert "Cardápio online" in loja.inner_text("#listaPedidos")
        for _ in range(60):
            dados = open(DISP, "rb").read()
            if dados.count(b"\x1b\x40") >= 2:
                break
            loja.wait_for_timeout(200)
        assert dados.count(b"\x1b\x40") == 2, "deviam sair 2 vias sozinhas"
        assert b"Maria Online" in dados and b"R$ 30,00" in dados  # (18+5) + 7
        assert dados.count(b"Frutas: Uva") == 2 and dados.count(b"Caldas: Chocolate") == 2, "faltou fruta ou calda numa das vias"
        assert b"R$ 18,00" in dados and b"R$ 5,00" in dados, "copo e adicional em linhas separadas"
        loja.screenshot(path="/tmp/e2e/o2-loja.png")

        # --- segunda janela do app NÃO imprime de novo o mesmo pedido ---
        loja2 = ctx.new_page()
        loja2.add_init_script("try { localStorage.setItem('sonhogelado.dispositivo', 'loja') } catch (e) {}")
        loja2.goto(BASE + "loja/")
        loja2.wait_for_timeout(1500)
        assert open(DISP, "rb").read().count(b"\x1b\x40") == 2, "pedido impresso em dobro"
        loja2.close()

        # --- nuvem cai na hora de enviar: o pedido vai para o WhatsApp ---
        cli.goto(BASE)
        cli.wait_for_selector("#conteudo:not([hidden])")
        cli.evaluate("localStorage.setItem('fake.falhar', '1')")
        cli.click("text=Açaí 300 ml")
        cli.click("#btnAddItem")
        cli.fill("#cliNome", "João Reserva")
        cli.fill("#cliTel", "(32) 98888-0000")
        cli.fill("#cliEnd", "Rua B, 2")
        cli.click("#btnEnviar")
        cli.wait_for_timeout(2500)
        assert enviados and enviados[-1].startswith("https://wa.me/5532991158017"), enviados
        b.close()

    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E ONLINE OK")


if __name__ == "__main__":
    main()
