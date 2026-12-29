"""E2E do alarme: pedido chega antes do primeiro toque (som bloqueado pelo navegador), no PC e no celular.

Uso: python3 -m http.server 8765 &  e  python3 tests/e2e_som.py
"""
import json
from playwright.sync_api import sync_playwright
from e2e_online import BASE, FAKES, rotear

# evaluate() e os localizadores contam como toque do usuário e liberariam o som: a página da loja anota o estado
# sozinha no localStorage, e quem lê (e cria o pedido) é outra aba.
ANOTAR = """
localStorage.setItem('fake.email', 'loja@teste.com');
localStorage.setItem('fake.logado', '1');
localStorage.setItem('sonhogelado.dispositivo', 'loja');
if (location.pathname.endsWith('/loja/')) {
  let bipes = 0;
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...a) { if (this.context.state === 'running') bipes++; return start.apply(this, a); };
  setInterval(() => localStorage.setItem('anota', JSON.stringify({ bipes })), 50);
}
"""
PEDIDO = """() => {
  const d = JSON.parse(localStorage.getItem('fake.fs') || '{}');
  d.p1 = { __col: 'pedidos', status: 'novo', criadoEm: Date.now(), dados: { pagamento: 'pix',
    cliente: { nome: 'Ana', telefone: '32999990000' }, itens: [{ nome: 'Açaí 300 ml', qtd: 1 }] } };
  localStorage.setItem('fake.fs', JSON.stringify(d));
  new BroadcastChannel('fakefs').postMessage('mudou');
}"""


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--autoplay-policy=document-user-activation-required"])
        for nome, opcoes in {"pc": {}, "celular": dict(p.devices["Pixel 5"])}.items():
            ctx = b.new_context(**opcoes, service_workers="block")
            rotear(ctx)
            ctx.add_init_script(ANOTAR)
            ctx.add_init_script(path=str(FAKES / "firestore-rest.js"))
            outra = ctx.new_page()
            outra.goto(BASE + "cardapio.json")
            loja = ctx.new_page()
            loja.goto(BASE + "loja/")
            # até aqui nada de localizar elementos na página da loja: isso também conta como toque
            outra.wait_for_timeout(1500)
            outra.evaluate(PEDIDO)
            outra.wait_for_timeout(1000)
            bipes = lambda: json.loads(outra.evaluate("localStorage.getItem('anota')"))["bipes"]
            assert bipes() == 0, "o teste deixou de reproduzir o bloqueio"
            assert loja.locator("#chegando").is_visible() and loja.locator("#btnSom").is_visible()
            assert "Som bloqueado" in loja.locator("#btnSom").inner_text()
            assert loja.title() == "(1) Pedido novo"

            # um toque em qualquer lugar libera, e o pedido que já esperava toca na hora
            aba = loja.locator(".abas button", has_text="Pedidos")
            aba.tap() if nome == "celular" else aba.click()
            loja.locator("#btnSom").wait_for(state="hidden", timeout=3000)
            outra.wait_for_timeout(300)
            assert bipes() >= 6, f"{nome}: não tocou depois do toque"

            # alarme desligado também avisa, e a própria faixa liga de novo
            loja.click(".abas >> text=Ajustes")
            loja.uncheck("#cfgAlarme")
            assert "Alarme desligado" in loja.inner_text("#btnSom")
            antes = bipes()
            loja.click("#btnSom")
            loja.locator("#btnSom").wait_for(state="hidden", timeout=3000)
            outra.wait_for_timeout(300)
            assert loja.is_checked("#cfgAlarme") and bipes() > antes
            ctx.close()
        b.close()
    print("E2E SOM OK")


if __name__ == "__main__":
    main()
