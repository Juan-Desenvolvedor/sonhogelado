"""E2E do guia "Como pedir": só na primeira visita, com Pular, e de novo pelo botão do topo.

Uso: python3 -m http.server 8765 & python3 tests/e2e_guia.py
"""
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/"
SAIDA = sys.argv[2] if len(sys.argv) > 2 else "/tmp"
CARDAPIO = json.loads((Path(__file__).parent.parent / "cardapio.json").read_text(encoding="utf-8"))


def main():
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch()

        def abrir(ctx, aberto=True):
            dados = json.loads(json.dumps(CARDAPIO))
            dados["loja"]["aberto"] = aberto
            pg = ctx.new_page()
            pg.on("pageerror", lambda e: erros.append(str(e)))
            pg.route("https://firestore.googleapis.com/**", lambda r: r.fulfill(status=404, body="{}"))
            pg.route("**/cardapio.json", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(dados)))
            pg.goto(BASE)
            pg.wait_for_selector("#conteudo:not([hidden])")
            return pg

        for largura, altura in ((390, 844), (320, 568)):
            ctx = b.new_context(viewport={"width": largura, "height": altura}, device_scale_factor=2)

            # loja fechada: não ensina a pedir agora, nem gasta a primeira visita
            pg = abrir(ctx, aberto=False)
            assert pg.is_hidden("#dlgGuia")
            pg.close()

            # primeira visita: o guia cabe na tela, sem rolar
            pg = abrir(ctx)
            assert pg.is_visible("#dlgGuia")
            assert pg.locator("#dlgGuia li").count() == 3
            assert pg.inner_text("#guiaPular") == "Pular"
            assert pg.evaluate("(d => d.scrollHeight <= d.clientHeight && d.scrollWidth <= d.clientWidth)(document.getElementById('dlgGuia'))")
            pg.wait_for_timeout(300)
            pg.screenshot(path=f"{SAIDA}/g1-guia-{largura}.png")
            pg.click("#guiaPular")
            assert pg.is_hidden("#dlgGuia")
            pg.screenshot(path=f"{SAIDA}/g2-topo-{largura}.png")
            assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth")
            pg.close()

            # segunda visita: não volta sozinho, mas o botão abre; rever não mexe no copo em montagem
            pg = abrir(ctx)
            assert pg.is_hidden("#dlgGuia")
            pg.click("text=Açaí 500 ml")
            caixa = pg.locator("#btnComoPedir").bounding_box()
            assert caixa["height"] >= 44
            pg.click("#btnComoPedir")
            assert pg.is_visible("#dlgGuia") and pg.inner_text("#guiaPular") == "Fechar"
            pg.click("#guiaComecar")
            assert pg.is_hidden("#dlgGuia")
            assert pg.locator("#tamanhos .sel").count() == 1
            # toque fora e tecla Voltar/Esc também fecham
            pg.click("#btnComoPedir")
            pg.mouse.click(4, 4)
            assert pg.is_hidden("#dlgGuia")
            pg.click("#btnComoPedir")
            pg.keyboard.press("Escape")
            assert pg.is_hidden("#dlgGuia")
            ctx.close()
        b.close()

    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E GUIA OK")


if __name__ == "__main__":
    main()
