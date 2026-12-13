"""E2E: PC e celular sincronizando pelo servidor Flask de verdade.

Uso:
  SYNC_TOKEN=codigo-de-teste-1234567890 SYNC_ORIGENS=http://localhost:8765 SYNC_BANCO=/tmp/e2e/sync.db \
    PORTA=8090 python3 servidor/servidor.py &
  python3 -m http.server 8765 &
  python3 tests/e2e_sync.py
"""
import json
import sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8765/loja/"
SERVIDOR = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8090"
TOKEN = "codigo-de-teste-1234567890"


def abrir(b, erros, papel=None):
    ctx = b.new_context(viewport={"width": 412, "height": 900})
    cfg = {"url": SERVIDOR, "token": TOKEN, "papel": papel} if papel else None
    ctx.add_init_script(
        "localStorage.setItem('sonhogelado.dispositivo','loja');"
        + (f"if(!localStorage.getItem('sonhogelado.sincronizacao'))localStorage.setItem('sonhogelado.sincronizacao',{json.dumps(json.dumps(cfg))});" if cfg else "")
    )
    page = ctx.new_page()
    page.on("pageerror", lambda e: erros.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(BASE)
    return page


def fazer_pedido(page, tamanho):
    page.click(".abas >> text=Novo pedido")
    page.click(f"text={tamanho}")
    page.click("#btnAddItem")
    page.click("#tipoEntrega >> text=Retirada")
    page.click("#btnFinalizar")
    page.wait_for_selector("#dlgPedido[open]")
    numero = page.inner_text("#dlgNumero")
    page.click("#dlgFechar")
    return numero


def puxar(page):
    """Pede uma rodada agora (o app também sincroniza a cada 20 s)."""
    page.evaluate("dispatchEvent(new Event('online'))")
    page.wait_for_timeout(700)


def numeros(page):
    page.click(".abas >> text=Pedidos")
    return sorted(page.locator("#listaPedidos .ped-num").all_inner_texts())


def main():
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        pc = abrir(b, erros, "principal")
        cel = abrir(b, erros, "celular")

        assert fazer_pedido(pc, "Açaí 500 ml") == "#001"
        assert fazer_pedido(cel, "Açaí 300 ml") == "C-001"
        assert fazer_pedido(cel, "Açaí 500 ml") == "C-002"
        for pg in (cel, pc, cel):
            puxar(pg)
        assert numeros(pc) == ["#001", "C-001", "C-002"], numeros(pc)
        assert numeros(cel) == ["#001", "C-001", "C-002"], numeros(cel)
        assert pc.inner_text("#kpiTotal") == "R$ 48,00", pc.inner_text("#kpiTotal")
        assert "Sincronizado às" in pc.inner_text("#syncInfo"), pc.inner_text("#syncInfo")

        # cancelar no celular tira o pedido do fechamento do PC
        cel.locator(".ped", has_text="C-002").locator("text=Cancelar").click()
        puxar(cel)
        puxar(pc)
        numeros(pc)
        assert pc.inner_text("#kpiTotal") == "R$ 30,00", pc.inner_text("#kpiTotal")

        # aparelho novo: liga a sincronização pela tela de Ajustes e recebe tudo
        novo = abrir(b, erros)
        novo.click(".abas >> text=Ajustes")
        novo.click("summary:has-text('Sincronização')")
        novo.fill("#syncUrl", SERVIDOR)
        novo.fill("#syncToken", TOKEN)
        novo.click("#syncPapel >> text=C-001")
        novo.click("#btnSyncSalvar")
        novo.wait_for_function("document.querySelector('#syncStatus').textContent.includes('Sincronizado')", timeout=10000)
        assert numeros(novo) == ["#001", "C-001", "C-002"]
        novo.screenshot(path="/tmp/e2e/s1-pedidos.png")

        # código errado é avisado
        novo.click(".abas >> text=Ajustes")
        novo.fill("#syncToken", "errado")
        novo.click("#btnSyncSalvar")
        novo.wait_for_function("document.querySelector('#syncStatus').textContent.includes('Código de acesso errado')", timeout=10000)
        novo.screenshot(path="/tmp/e2e/s2-ajustes.png", full_page=True)
        b.close()
    if erros:
        print("ERROS:", erros)
        sys.exit(1)
    print("E2E SYNC OK")


if __name__ == "__main__":
    main()
