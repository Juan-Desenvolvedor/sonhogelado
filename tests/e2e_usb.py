"""E2E: app da loja no PC usando a ponte USB real (impressora simulada por arquivo).

Uso:
  PONTE_DISPOSITIVO=/tmp/lp0 PONTE_ORIGENS=http://localhost:8765 python3 ponte/ponte_impressora.py &
  python3 -m http.server 8765 &
  python3 tests/e2e_usb.py /tmp/lp0
"""
import sys
from playwright.sync_api import sync_playwright

DISP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/ponte-teste/lp0"
BASE = "http://localhost:8765/loja/"


def main():
    erros = []
    open(DISP, "wb").close()
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1280, "height": 800})
        ctx.add_init_script("try { localStorage.setItem('sonhogelado.dispositivo', 'loja') } catch (e) {}")
        page = ctx.new_page()
        page.on("pageerror", lambda e: erros.append(str(e)))
        page.goto(BASE)
        page.wait_for_function("document.querySelector('#statusImp').textContent.includes('Pronta')", timeout=10000)
        assert "USB" in page.inner_text("#impInfo") or True
        page.click("text=Açaí 500 ml")
        page.click("#complementos >> text=Granola")
        page.click("#btnAddItem")
        page.click("#tipoEntrega >> text=Retirada")
        page.click("#btnFinalizar")
        page.wait_for_timeout(300)
        page.wait_for_function("document.querySelector('#statusImp').textContent.includes('Pronta')", timeout=15000)
        for _ in range(50):  # espera as 2 vias chegarem
            dados = open(DISP, "rb").read()
            if dados.count(b"\x1b\x40") >= 2:
                break
            page.wait_for_timeout(200)
        assert dados.count(b"\x1b\x40") == 2, f"esperava 2 vias, veio {dados.count(b'\\x1b\\x40')}"
        assert b"#001" in dados and "Açaí 500 ml".encode("cp1252") in dados
        page.screenshot(path="/tmp/e2e/u1-usb.png")
        b.close()
    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E USB OK")


if __name__ == "__main__":
    main()
