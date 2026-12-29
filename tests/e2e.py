"""Teste ponta a ponta com Bluetooth simulado (Playwright + Chromium).

Uso: python3 -m http.server 8765 & python3 tests/e2e.py
Fica fora do `npm test` porque precisa do Playwright instalado.
"""
import sys
from playwright.sync_api import sync_playwright

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/") + "loja/"
SAIDA = sys.argv[2] if len(sys.argv) > 2 else "/tmp"

FAKE_BT = """
localStorage.setItem('sonhogelado.dispositivo', 'loja');
window.__bytes = [];
window.__jobs = 0;
window.__falhas = 0;
const ch = {
  uuid: '00002af1-0000-1000-8000-00805f9b34fb',
  properties: { writeWithoutResponse: true, write: true },
  async writeValueWithoutResponse(b) { window.__bytes.push(...b); },
  async writeValueWithResponse(b) { window.__bytes.push(...b); },
};
const svc = { uuid: '000018f0-0000-1000-8000-00805f9b34fb', async getCharacteristics() { return [ch]; } };
ch.service = svc;
const dev = new EventTarget();
dev.id = 'fake'; dev.name = 'BLUETOOTH PRINTER';
dev.gatt = { connected: false,
  async connect() {
    if (window.__falhas > 0) { window.__falhas--; const e = new Error('GATT Server is disconnected.'); e.name = 'NetworkError'; throw e; }
    this.connected = true; return { getPrimaryServices: async () => [svc] }; },
  disconnect() { this.connected = false; dev.dispatchEvent(new Event('gattserverdisconnected')); } };
Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => dev } });
"""


def esperar_impressao(page):
    page.wait_for_timeout(300)
    page.wait_for_function("document.querySelector('#statusImp').textContent.includes('Pronta')", timeout=20000)


def texto(page):
    return bytes(page.evaluate("window.__bytes")).decode("latin1")


def main():
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        ctx.add_init_script(FAKE_BT)
        page = ctx.new_page()
        page.route("https://www.gstatic.com/firebasejs/**", lambda r: r.fulfill(content_type="text/javascript", body="export {};"))  # sem Firebase neste teste
        page.on("pageerror", lambda e: erros.append(str(e)))
        # a busca pela ponte USB (127.0.0.1:9101) falha de propósito quando não há ponte
        page.on("console", lambda m: m.type == "error" and "ERR_CONNECTION_REFUSED" not in m.text and erros.append(m.text))
        page.goto(URL)
        page.wait_for_timeout(500)
        page.screenshot(path=f"{SAIDA}/01-novo.png", full_page=True)

        # --- conexão: falha 2 vezes e conecta na 3ª tentativa ---
        page.evaluate("window.__falhas = 2")
        page.click("#statusImp")
        page.wait_for_function("document.querySelector('#statusImp').textContent.includes('Pronta')", timeout=15000)
        # --- conexão: impressora não responde -> mensagem clara e esquece o aparelho ---
        page.evaluate("navigator.bluetooth.requestDevice({}).then(d => d.gatt.disconnect())")
        page.evaluate("window.__falhas = 99")
        page.wait_for_timeout(300)
        page.click("#statusImp")
        page.wait_for_selector("#toast:not([hidden])", timeout=20000)
        page.wait_for_function("document.querySelector('#toast').textContent.includes('não respondeu')", timeout=20000)
        assert "Conectar" in page.inner_text("#statusImp"), page.inner_text("#statusImp")
        page.evaluate("window.__falhas = 0")

        # --- pedido WhatsApp com Pix ---
        page.click("text=Açaí 500 ml")
        for c in ["Granola", "Banana", "Leite em pó", "Morango"]:
            page.click(f"#complementos >> text={c}")
        page.click("#complementos >> text=Paçoca")  # 5º: deve ser bloqueado (limite 4)
        assert page.locator("#complementos .chip.sel").count() == 4, "limite de complementos falhou"
        page.click("#adicionais >> text=Nutella")
        page.click("#qtdMais")
        page.click("#btnAddItem")
        page.fill("#cliNome", "Maria Teste")
        page.fill("#cliTel", "(32) 99999-0000")
        page.fill("#cliEnd", "Rua das Flores, 45")
        page.fill("#cliBairro", "Centro")
        assert page.inner_text("#barraValor") == "R$ 53,00", page.inner_text("#barraValor")  # (18+5)*2 + 7
        page.screenshot(path=f"{SAIDA}/02-carrinho.png", full_page=True)
        page.click("#btnFinalizar")
        esperar_impressao(page)
        s = texto(page)
        assert "#001" in s and "Maria Teste" in s and "br.gov.bcb.pix" in s and "R$ 53,00" in s, "vias do pedido"
        assert s.count("\x1b\x40") == 2, "devem sair 2 vias"
        href = page.get_attribute("#dlgWhats", "href")
        assert href.startswith("https://wa.me/5532999990000?text="), href
        page.screenshot(path=f"{SAIDA}/03-dialogo.png")
        page.click("#dlgFechar")

        # --- pedido iFood ---
        page.evaluate("window.__bytes = []")
        page.click("#origem >> text=iFood")
        assert page.is_hidden("#cartaoCliente")
        page.fill("#codigoIfood", "4821")
        page.click("text=Açaí 300 ml")
        page.click("#complementos >> text=Granola")
        page.click("#btnAddItem")
        page.click("#btnFinalizar")
        esperar_impressao(page)
        s = texto(page)
        assert "IFOOD 4821" in s and "R$" not in s, "comanda iFood sem preços"
        assert page.is_hidden("#dlgWhats")
        page.click("#dlgFechar")
        assert page.is_visible("#cartaoCliente"), "voltar para WhatsApp mostra cliente"

        # --- loja esqueceu de tocar em Adicionar: entra sozinho no pedido ---
        page.evaluate("window.__bytes = []")
        page.click("text=Açaí 300 ml")
        page.click("#tipoEntrega >> text=Retirada")
        page.click("#btnFinalizar")
        esperar_impressao(page)
        assert "1x A\xe7a\xed 300 ml" in texto(page), "copo em montagem não entrou no pedido"
        page.click("#dlgFechar")

        # --- dinheiro com troco ---
        page.evaluate("window.__bytes = []")
        page.click("text=Açaí 700 ml")
        page.click("#btnAddItem")
        page.click("#tipoEntrega >> text=Retirada")
        page.click("#pagamento >> text=Dinheiro")
        page.fill("#trocoPara", "50")
        assert "26,00" in page.inner_text("#infoTroco"), page.inner_text("#infoTroco")
        page.click("#btnFinalizar")
        esperar_impressao(page)
        s = texto(page)
        assert "LEVAR DE TROCO" in s and "RETIRADA NO LOCAL" in s
        page.click("#dlgFechar")

        # --- pedidos do dia ---
        page.click(".abas >> text=Pedidos")
        assert page.locator(".ped").count() == 4
        assert page.inner_text("#kpiTotal") == "R$ 101,00", page.inner_text("#kpiTotal")  # 53 + 12 (iFood) + 12 + 24
        page.screenshot(path=f"{SAIDA}/04-pedidos.png", full_page=True)
        page.evaluate("window.__bytes = []")
        page.click("#btnFechamento")
        esperar_impressao(page)
        assert "TOTAL DO DIA" in texto(page)

        # --- ajustes: cardápio e persistência ---
        page.click(".abas >> text=Cardápio")
        page.locator("#edTamanhos .ed-linha:not(.ed-cab) input").nth(1).fill("13")
        page.click("#addComplemento")
        page.locator("#edComplementos input").last.fill("Castanha")
        page.click("#btnSalvarCardapio")
        page.wait_for_function("document.querySelector('#cardStatus').textContent.includes('Salvo neste aparelho, mas o link ainda mostra')", timeout=15000)
        page.screenshot(path=f"{SAIDA}/05-ajustes.png", full_page=True)
        page.reload()
        page.wait_for_timeout(500)
        assert "R$ 13,00" in page.inner_text("#tamanhos"), "cardápio não persistiu"
        assert "Castanha" in page.inner_text("#complementos"), "complemento novo não persistiu"
        page.click(".abas >> text=Pedidos")
        assert page.locator(".ped").count() == 4, "pedidos não persistiram"
        b.close()

    if erros:
        print("ERROS NO CONSOLE:", erros)
        sys.exit(1)
    print("E2E OK")


if __name__ == "__main__":
    main()
