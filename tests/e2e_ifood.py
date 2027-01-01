"""E2E: página com o endereço do Gestor do iFood imprimindo pela ponte real.

O site do iFood NÃO é acessado: o Playwright responde no lugar dele com uma página de teste,
que faz as mesmas chamadas (GET /printers e POST /print em http://localhost:4013).
Pedidos fictícios. O teste liga e desliga a própria ponte.

Uso: python3 tests/e2e_ifood.py
"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

RAIZ = Path(__file__).resolve().parent.parent
GESTOR = "https://gestordepedidos.ifood.com.br/"
CHAMAR = """async ([rota, corpo]) => {
  try {
    const r = await fetch("http://localhost:4013" + rota, corpo ? {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(corpo)} : {});
    return {status: r.status, corpo: await r.json()};
  } catch (e) { return {erro: String(e)}; }
}"""
TEXTO = "\n".join([
    "iFood".center(48), "─" * 48, "PEDIDO: #4821".center(48), "─" * 48,
    "ITENS DO PEDIDO (1)", "1x  Açaí 500 ml com leite em pó".ljust(40) + "R$ 25,00", "    1 Granola",
    "    Obs: sem banana, por favor", "─" * 48, "Cobrar do cliente:".ljust(40) + "R$  0,00"])


def main():
    disp = Path(tempfile.mkdtemp()) / "lp0"
    disp.write_bytes(b"")
    env = {**os.environ, "PONTE_IFOOD": "1", "PONTE_DISPOSITIVO": str(disp), "PONTE_PORTA": "9197"}
    ponte = subprocess.Popen([sys.executable, str(RAIZ / "ponte/ponte_impressora.py")], env=env)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen("http://127.0.0.1:4013/printers", timeout=1).close()
                break
            except OSError:
                time.sleep(0.1)
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context()
            ctx.route("https://**/*", lambda r: r.fulfill(body="<title>teste</title>", content_type="text/html"))
            pg = ctx.new_page()
            pg.goto(GESTOR)
            r = pg.evaluate(CHAMAR, ["/printers", None])
            if "erro" in r:  # Chrome novo pede permissão para falar com o próprio PC
                print("Chrome pediu permissão:", r["erro"])
                for nome in ("local-network-access", "loopback-network"):
                    try:
                        ctx.grant_permissions([nome], origin=GESTOR.rstrip("/"))
                        print("permissão dada:", nome)
                    except Exception as e:  # nome não existe nesta versão
                        print("sem a permissão", nome, type(e).__name__)
                r = pg.evaluate(CHAMAR, ["/printers", None])
            assert r.get("corpo", {}).get("printers") == ["Impressora da loja"], r
            r = pg.evaluate(CHAMAR, ["/print", {"invoice": TEXTO, "printerConfig": {"numberOfColumns": "32"}}])
            assert r.get("status") == 200, r
            dados = disp.read_bytes()
            assert b"#4821" in dados and "Açaí 500 ml".encode("cp1252") in dados and dados.startswith(b"\x1b@\x1c.\x1bt\x10")
            pg.goto("https://outro-site.example/")
            assert "erro" in pg.evaluate(CHAMAR, ["/print", {"invoice": "x"}])
            assert disp.read_bytes() == dados, "outro site conseguiu imprimir"
            print("Chrome", b.version)
            b.close()
    finally:
        ponte.terminate()
        ponte.wait()
    print("E2E iFood OK")


if __name__ == "__main__":
    main()
