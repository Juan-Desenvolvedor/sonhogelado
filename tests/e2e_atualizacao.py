"""E2E da atualização do app da loja: versão nova no site aparece já na primeira abertura.

Usa um servidor próprio com o mesmo cache do GitHub Pages (max-age=600). Não use rotas do
Playwright aqui: interceptar pedidos desliga o cache do navegador e esconde o problema.

Uso: python3 tests/e2e_atualizacao.py
"""
import functools
import http.server
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

RAIZ = Path(__file__).resolve().parents[1]
versao = "1"


class Pages(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        caminho = self.path.split("?")[0]
        if caminho not in ("/loja/", "/js/app.js"):
            return super().do_GET()
        arq = RAIZ / ("loja/index.html" if caminho == "/loja/" else "js/app.js")
        texto = arq.read_text()
        if caminho == "/loja/":
            texto = texto.replace("</head>", f'<meta name="versao" content="{versao}"></head>')
        else:
            texto += f"\nwindow.versaoApp = '{versao}';\n"
        corpo = texto.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html" if caminho == "/loja/" else "text/javascript")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def end_headers(self):
        self.send_header("Cache-Control", "max-age=600")
        super().end_headers()

    def log_message(self, *a):
        pass


def main():
    global versao
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Pages, directory=str(RAIZ)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://localhost:{srv.server_port}/loja/"
    with sync_playwright() as p, tempfile.TemporaryDirectory() as perfil:
        ctx = p.chromium.launch_persistent_context(perfil)

        def abrir():
            pg = ctx.new_page()
            pg.goto(url)
            pg.wait_for_function("window.versaoApp")
            r = pg.evaluate("[document.querySelector('meta[name=versao]').content, window.versaoApp, localStorage.getItem('dado')]")
            return pg, r

        pg, _ = abrir()
        pg.evaluate("localStorage.setItem('dado', 'ok')")
        pg.evaluate("navigator.serviceWorker.ready.then(() => true)")
        pg.wait_for_function("navigator.serviceWorker.controller")
        pg.close()
        abrir()[0].close()

        versao = "2"  # atualização publicada segundos depois
        pg, r = abrir()
        assert r == ["2", "2", "ok"], f"abriu a versão antiga ou perdeu dados: {r}"
        pg.close()

        srv.shutdown()  # sem internet: abre a última versão
        srv.server_close()
        _, r = abrir()
        assert r == ["2", "2", "ok"], f"offline: {r}"
        ctx.close()
    print("E2E ATUALIZAÇÃO OK")


if __name__ == "__main__":
    main()
