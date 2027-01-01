"""Simulação completa (cliente -> loja -> impressora) e captura das telas para a demonstração.

Sobe o site e a ponte USB localmente, usa o Firebase falso de tests/fakes, troca telefone e chave Pix
por números fictícios e grava a comanda em docs/demo/_saida/comanda.bin (veja visualizar_comanda.py).

Uso (Linux, Python 3 + Playwright):  python3 ferramentas/simular_demo.py
Saída: docs/demo/_saida/*.jpg"""
import json, os, re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
BASE = "http://localhost:8765/"
OUT = REPO / "docs/demo/_saida"; OUT.mkdir(parents=True, exist_ok=True)
DISP = str(OUT / "comanda.bin")
EMAIL = "loja@teste.com"
FONE_FALSO, PIX_FALSO = "32900000000", "32900000000"


def rotear(ctx):
    ctx.route("https://www.gstatic.com/firebasejs/**", lambda r: r.fulfill(
        status=200, content_type="text/javascript", body=(REPO / "tests/fakes" / r.request.url.rsplit("/", 1)[-1]).read_text()))
    ctx.route("**/js/firebase-config.js", lambda r: r.fulfill(
        status=200, content_type="text/javascript", body=re.sub(r'EMAIL_LOJA\s*=\s*"[^"]*"', f'EMAIL_LOJA = "{EMAIL}"', r.fetch().text())))
    def card(r):
        c = json.loads((REPO / "cardapio.json").read_text())
        c["loja"]["whatsapp"] = FONE_FALSO
        c["loja"]["pix"]["chave"] = PIX_FALSO
        r.fulfill(status=200, content_type="application/json", body=json.dumps(c))
    ctx.route("**/cardapio.json*", card)
    ctx.route("https://wa.me/**", lambda r: r.abort())
    ctx.route("**/js/pedido.js", lambda r: r.fulfill(status=200, content_type="text/javascript",
        body=r.fetch().text().replace("(32) 98703-3610", "(32) 90000-0000").replace("64216395000147", PIX_FALSO).replace("32987033610", FONE_FALSO)))


def shot(pg, nome, **kw):
    pg.screenshot(path=str(OUT / f"{nome}.jpg"), type="jpeg", quality=92, **kw)


def main():
    open(DISP, "wb").close()
    with sync_playwright() as p:
        b = p.chromium.launch()
        fone = dict(viewport={"width": 390, "height": 693}, device_scale_factor=1080 / 390, locale="pt-BR", service_workers="block", has_touch=True, is_mobile=True)
        pc = dict(viewport={"width": 1280, "height": 720}, device_scale_factor=1.5, locale="pt-BR", service_workers="block")

        ctx_loja = b.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1080 / 390, locale="pt-BR", service_workers="block"); rotear(ctx_loja)
        ctx_loja.add_init_script(f"try{{localStorage.setItem('fake.email','{EMAIL}');localStorage.setItem('sonhogelado.dispositivo','loja')}}catch(e){{}}")
        ctx_loja.add_init_script(path=str(REPO / "tests/fakes/firestore-rest.js"))
        # mesma origem: o canal falso (BroadcastChannel) só liga páginas do mesmo contexto
        ctx = ctx_loja
        ctx.add_init_script("try { localStorage.setItem('sonhogelado.guiavisto', '1') } catch (e) {}")  # sem o guia na frente
        loja = ctx.new_page()
        loja.goto(BASE + "loja/")
        loja.wait_for_function("document.querySelector('#statusImp').textContent.includes('Pronta')", timeout=15000)
        loja.click(".abas >> text=Ajustes")
        loja.click("#btnEntrarGoogle")
        loja.wait_for_function("document.querySelector('#onlineStatus').textContent.includes('tempo real')", timeout=8000)
        loja.click(".abas >> text=Pedidos")
        loja.wait_for_timeout(500)
        shot(loja, "pc_pedidos_vazio")

        # cliente no celular: mesma origem e contexto, outra página com viewport de celular
        cli = ctx.new_page()
        cli.set_viewport_size({"width": 390, "height": 693})
        cli.goto(BASE)
        cli.wait_for_selector("#conteudo:not([hidden])")
        cli.wait_for_timeout(600)
        shot(cli, "f01_topo")
        cli.click("text=Açaí 500 ml")
        cli.wait_for_timeout(200)
        cli.evaluate("document.querySelector('#tamanhos').scrollIntoView({block:'start'}); window.scrollBy(0,-20)")
        cli.wait_for_timeout(300)
        shot(cli, "f02_tamanho")
        for c in ["Granola", "Banana", "Leite condensado", "Morango"]:
            cli.click(f"#complementos >> text={c}")
        cli.evaluate("document.querySelector('#complementos').scrollIntoView({block:'start'}); window.scrollBy(0,-70)")
        cli.wait_for_timeout(300)
        shot(cli, "f03_complementos")
        cli.click("#adicionais >> text=Nutella")
        cli.evaluate("document.querySelector('#adicionais').scrollIntoView({block:'start'}); window.scrollBy(0,-70)")
        cli.wait_for_timeout(300)
        shot(cli, "f04_adicionais")
        cli.click("#btnAddItem")
        cli.fill("#cliNome", "Mariana")
        cli.fill("#cliTel", "(32) 99999-0000")
        cli.fill("#cliEnd", "Rua das Flores, 120")
        cli.fill("#cliBairro", "Centro")
        cli.evaluate("document.querySelector('#blocoCarrinho').scrollIntoView({block:'start'}); window.scrollBy(0,-20)")
        cli.wait_for_selector("#toast", state="hidden", timeout=8000)
        cli.wait_for_timeout(400)
        shot(cli, "f05_carrinho")
        cli.evaluate("document.querySelector('#pagamento').scrollIntoView({block:'center'})")
        cli.wait_for_timeout(300)
        shot(cli, "f06_pagamento")
        cli.click("#btnEnviar")
        cli.wait_for_selector("#enviado:not([hidden])", timeout=8000)
        cli.evaluate("window.scrollTo(0,0)")
        cli.wait_for_timeout(500)
        shot(cli, "f07_enviado")

        # loja recebe
        loja.bring_to_front()
        loja.click("text=Aceitar e imprimir")
        loja.wait_for_function("document.querySelectorAll('.ped').length === 1", timeout=10000)
        for _ in range(60):
            if open(DISP, "rb").read().count(b"\x1b\x40") >= 2:
                break
            loja.wait_for_timeout(200)
        loja.wait_for_timeout(800)
        shot(loja, "pc_pedido_chegou")
        loja.click(".abas >> text=Cardápio")
        loja.wait_for_timeout(600)
        shot(loja, "pc_cardapio")
        # loja no celular (PWA no Android)
        loja.set_viewport_size({"width": 390, "height": 693})
        loja.click(".abas >> text=Pedidos")
        loja.wait_for_timeout(600)
        shot(loja, "lj_pedidos_fone_raw")
        loja.click(".abas >> text=Cardápio")
        loja.wait_for_timeout(600)
        shot(loja, "lj_cardapio_fone_raw")
        b.close()
    print("ok", sorted(os.listdir(OUT)))


if __name__ == "__main__":
    import subprocess, time
    env = dict(os.environ, PONTE_DISPOSITIVO=DISP, PONTE_ORIGENS="http://localhost:8765")
    site = subprocess.Popen([sys.executable, "-m", "http.server", "8765"], cwd=REPO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    open(DISP, "wb").close()
    ponte = subprocess.Popen([sys.executable, str(REPO / "ponte/ponte_impressora.py")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    try:
        main()
    finally:
        site.terminate(); ponte.terminate()
