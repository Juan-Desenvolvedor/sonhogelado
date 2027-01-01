#!/usr/bin/env python3
"""Ponte de impressão USB da Sonho Gelado Açaí.

Serviço local (só 127.0.0.1) que recebe os bytes ESC/POS do app da loja
(https://juan-desenvolvedor.github.io/sonhogelado/loja/) e escreve direto na
impressora térmica USB (/dev/usb/lp0). Também guarda um backup dos pedidos.

Só biblioteca padrão do Python 3 — nada para instalar.

Rotas:
  GET  /status    -> {"ok": true, "impressora": bool, "dispositivo": "...", "versao": "..."}
  POST /imprimir  -> corpo = bytes ESC/POS (application/octet-stream)
  POST /backup    -> corpo = JSON do backup do app; salvo em ~/Backups-Loja/

Com PONTE_IFOOD=1, atende também o Gestor de Pedidos do iFood (só ele) em 127.0.0.1:4013:
  GET  /printers  -> {"printers": ["Impressora da loja"], "version": "..."}
  POST /print     -> {"invoice": comanda, ...}; o formato fica em comanda_ifood.py
"""
from __future__ import annotations

import glob
import json
import os
import select
import sys
import threading
import time
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import comanda_ifood
except ImportError:  # sem o arquivo do iFood, a ponte continua atendendo o app da loja
    comanda_ifood = None

VERSAO = "1.1.0"
PORTA = int(os.environ.get("PONTE_PORTA", "9101"))
ORIGENS_PERMITIDAS = {
    o.strip() for o in os.environ.get(
        "PONTE_ORIGENS", "https://juan-desenvolvedor.github.io"
    ).split(",") if o.strip()
}
PORTA_IFOOD = 4013  # endereço fixo que o Gestor procura
ORIGENS_IFOOD = {os.environ.get("PONTE_IFOOD_ORIGEM", "https://gestordepedidos.ifood.com.br")}
NOME_IFOOD = "Impressora da loja"
MAX_IFOOD = 256 * 1024
PRAZO_IFOOD = 15  # segundos sem a impressora aceitar nada (papel acabou, tampa aberta)
MAX_IMPRESSAO = 1 * 1024 * 1024   # 1 MB por trabalho
MAX_BACKUP = 8 * 1024 * 1024      # 8 MB
DIAS_BACKUP = 60
PASTA_BACKUP = Path(os.environ.get("PONTE_BACKUP", Path.home() / "Backups-Loja"))

_trava_impressora = threading.Lock()


def log(msg: str) -> None:
    print(f"{datetime.now():%Y-%m-%d %H:%M:%S} {msg}", flush=True)


def achar_dispositivo() -> str | None:
    """Usa PONTE_DISPOSITIVO se definido; senão, a primeira /dev/usb/lp*."""
    fixo = os.environ.get("PONTE_DISPOSITIVO")
    if fixo:
        return fixo if os.path.exists(fixo) else None
    achados = sorted(glob.glob("/dev/usb/lp*"))
    return achados[0] if achados else None


def imprimir(dados: bytes) -> str:
    disp = achar_dispositivo()
    if not disp:
        raise FileNotFoundError("Impressora USB não encontrada. Confira o cabo e se ela está ligada.")
    with _trava_impressora:  # um trabalho por vez
        with open(disp, "ab", buffering=0) as f:  # "ab": em arquivo de teste acumula; no /dev/usb/lp0 é igual
            for i in range(0, len(dados), 4096):
                f.write(dados[i:i + 4096])
    return disp


def imprimir_com_prazo(dados: bytes, prazo: float = PRAZO_IFOOD) -> str:
    """Como `imprimir`, mas desiste (OSError) se a impressora parar, para não prender o app da loja."""
    disp = achar_dispositivo()
    if not disp:
        raise FileNotFoundError("impressora não encontrada")
    if not _trava_impressora.acquire(timeout=prazo):
        raise TimeoutError("impressora ocupada")
    try:
        fd = os.open(disp, os.O_WRONLY | os.O_APPEND | os.O_NONBLOCK)
        try:
            espera = select.poll()
            espera.register(fd, select.POLLOUT)
            limite = time.monotonic() + prazo
            enviado = 0
            while True:
                pronta = espera.poll(max(0, (limite - time.monotonic()) * 1000))
                if not pronta:
                    raise TimeoutError("a impressora parou de responder")
                if enviado >= len(dados):  # pronta de novo depois do último pedaço: terminou
                    return disp
                try:
                    n = os.write(fd, dados[enviado:enviado + 512])
                except BlockingIOError:
                    n = 0
                if n:
                    enviado += n
                    limite = time.monotonic() + prazo
                elif time.monotonic() >= limite:
                    raise TimeoutError("a impressora parou de responder")
                else:
                    time.sleep(0.05)
        finally:
            os.close(fd)
    finally:
        _trava_impressora.release()


class FilaIfood:
    """Comandas do iFood que não saíram. Só na memória: nada do pedido vai para o disco."""
    VALIDADE = 10 * 60
    MAXIMO = 30

    def __init__(self) -> None:
        self._itens: list[tuple[float, bytes]] = []
        self._trava = threading.Lock()

    def pendentes(self) -> int:
        return len(self._itens)

    def limpar(self) -> None:
        with self._trava:
            self._itens.clear()

    def guardar(self, dados: bytes, agora: float | None = None) -> bool:
        with self._trava:
            if len(self._itens) >= self.MAXIMO:
                return False
            self._itens.append((time.monotonic() if agora is None else agora, dados))
            return True

    def tentar(self, agora: float | None = None) -> None:
        """Imprime as pendentes em ordem; para na primeira que falhar."""
        while self._itens:
            with self._trava:
                if not self._itens:
                    return
                item = self._itens[0]
            idade = (time.monotonic() if agora is None else agora) - item[0]
            if idade > self.VALIDADE:
                log("iFood: NÃO IMPRESSO, a comanda passou de 10 minutos na fila")
            else:
                try:
                    imprimir_com_prazo(comanda_ifood.AVISO_ATRASO + item[1])
                except OSError:
                    return
                log("iFood impresso com atraso")
            with self._trava:
                if self._itens and self._itens[0] is item:
                    self._itens.pop(0)

    def vigiar(self) -> None:
        while True:
            time.sleep(5)
            try:
                self.tentar()
            except Exception as e:  # a vigia não pode morrer
                log(f"iFood: erro na fila ({type(e).__name__})")


fila_ifood = FilaIfood()


def salvar_backup(conteudo: bytes, hoje: date | None = None) -> Path:
    json.loads(conteudo)  # garante que é JSON válido antes de gravar
    hoje = hoje or date.today()
    PASTA_BACKUP.mkdir(parents=True, exist_ok=True)
    destino = PASTA_BACKUP / f"pedidos-{hoje.isoformat()}.json"
    tmp = destino.with_suffix(".tmp")
    tmp.write_bytes(conteudo)
    os.replace(tmp, destino)  # escrita atômica
    limite = hoje - timedelta(days=DIAS_BACKUP)
    for antigo in PASTA_BACKUP.glob("pedidos-*.json"):
        try:
            if date.fromisoformat(antigo.stem.removeprefix("pedidos-")) < limite:
                antigo.unlink()
        except ValueError:
            pass
    return destino


class Ponte(BaseHTTPRequestHandler):
    server_version = f"PonteImpressora/{VERSAO}"
    origens = ORIGENS_PERMITIDAS

    # ---------- segurança ----------
    def _origem_ok(self) -> bool:
        origem = self.headers.get("Origin")
        return origem is None or origem in self.origens

    def _host_ok(self) -> bool:
        # bloqueia DNS rebinding: só aceita quando acessado como 127.0.0.1/localhost
        porta = self.server.server_address[1]
        return self.headers.get("Host", "") in {f"127.0.0.1:{porta}", f"localhost:{porta}"}

    def _cors(self) -> None:
        origem = self.headers.get("Origin")
        if origem in self.origens:
            self.send_header("Access-Control-Allow-Origin", origem)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")

    def _json(self, status: int, corpo: dict) -> None:
        dados = json.dumps(corpo, ensure_ascii=False).encode()
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(dados)

    def _ler_corpo(self, maximo: int) -> bytes | None:
        try:
            tamanho = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            tamanho = -1
        if tamanho < 0 or tamanho > maximo:
            self._json(413, {"ok": False, "erro": "Conteúdo grande demais."})
            return None
        return self.rfile.read(tamanho)

    def _barrar(self) -> bool:
        if not self._host_ok():
            self._json(403, {"ok": False, "erro": "Host não permitido."})
            return True
        if not self._origem_ok():
            self._json(403, {"ok": False, "erro": "Origem não permitida."})
            return True
        return False

    # ---------- rotas ----------
    def do_OPTIONS(self) -> None:  # preflight CORS / Private Network Access
        if self._barrar():
            return
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        if self._barrar():
            return
        if self.path.split("?")[0] != "/status":
            self._json(404, {"ok": False, "erro": "Rota não encontrada."})
            return
        disp = achar_dispositivo()
        self._json(200, {"ok": True, "impressora": bool(disp), "dispositivo": disp, "versao": VERSAO})

    def do_POST(self) -> None:
        if self._barrar():
            return
        rota = self.path.split("?")[0]
        if rota == "/imprimir":
            dados = self._ler_corpo(MAX_IMPRESSAO)
            if dados is None:
                return
            if not dados:
                self._json(400, {"ok": False, "erro": "Nada para imprimir."})
                return
            try:
                disp = imprimir(dados)
            except FileNotFoundError as e:
                self._json(503, {"ok": False, "erro": str(e)})
                return
            except PermissionError:
                self._json(503, {"ok": False, "erro": "Sem permissão na impressora. Rode o instalador de novo e reinicie o PC."})
                return
            except OSError as e:
                self._json(503, {"ok": False, "erro": f"A impressora não respondeu ({e.strerror or e})."})
                return
            log(f"impresso: {len(dados)} bytes em {disp}")
            self._json(200, {"ok": True, "bytes": len(dados)})
        elif rota == "/backup":
            dados = self._ler_corpo(MAX_BACKUP)
            if dados is None:
                return
            try:
                destino = salvar_backup(dados)
            except (ValueError, json.JSONDecodeError):
                self._json(400, {"ok": False, "erro": "Backup inválido."})
                return
            except OSError as e:
                self._json(500, {"ok": False, "erro": f"Não consegui salvar o backup ({e})."})
                return
            self._json(200, {"ok": True, "arquivo": str(destino)})
        else:
            self._json(404, {"ok": False, "erro": "Rota não encontrada."})

    def log_message(self, formato: str, *args) -> None:  # silencia o log padrão por requisição
        pass


class PonteIfood(Ponte):
    """Atende o Gestor do iFood. Não herda as rotas de backup nem de bytes crus."""
    origens = ORIGENS_IFOOD

    def _responder(self, status: int, mensagem: str) -> None:
        self._json(status, {"message": mensagem, "version": VERSAO})

    def do_GET(self) -> None:
        if self._barrar():
            return
        rota = self.path.split("?")[0]
        if rota == "/":
            self._responder(200, "ok")
        elif rota == "/printers":
            # fica na lista mesmo desligada: se sumisse, o Gestor esqueceria a configuração
            self._json(200, {"printers": [NOME_IFOOD], "version": VERSAO})
        else:
            self._responder(404, "Rota não encontrada.")

    def do_POST(self) -> None:
        if self._barrar():
            return
        if self.headers.get("Origin") is None:  # para imprimir, a origem é obrigatória
            self._responder(403, "Origem não permitida.")
            return
        if self.path.split("?")[0] != "/print":
            self._responder(404, "Rota não encontrada.")
            return
        if self.headers.get_content_type() != "application/json":
            self._responder(415, "Envie a comanda em JSON.")
            return
        corpo = self._ler_corpo(MAX_IFOOD)
        if corpo is None:
            return
        try:
            pedido = json.loads(corpo)
            dados = comanda_ifood.montar(pedido.get("invoice") if isinstance(pedido, dict) else None)
        except (ValueError, RecursionError) as e:
            log(f"iFood: comanda recusada ({type(e).__name__})")  # nunca registra o conteúdo do pedido
            self._responder(400, "Não consegui ler a comanda.")
            return
        config = pedido.get("printerConfig")
        fonte = config.get("fontSize") if isinstance(config, dict) else None
        fonte = str(fonte) if str(fonte).isalnum() and len(str(fonte)) <= 12 else "?"
        try:
            if fila_ifood.pendentes():
                raise OSError("há comandas na frente")
            disp = imprimir_com_prazo(dados)
        except OSError as e:
            if fila_ifood.guardar(dados):
                log(f"iFood: impressora indisponível ({type(e).__name__}); comanda na fila")
                self._responder(202, "Na fila: imprime quando a impressora voltar.")
            else:
                log("iFood: NÃO IMPRESSO, fila cheia")
                self._responder(500, "A impressora não respondeu. Confira o cabo, o papel e se ela está ligada.")
            return
        log(f"iFood impresso: {len(dados)} bytes em {disp} (letra do Gestor: {fonte})")
        self._responder(200, "Impresso.")


def criar_servidor_ifood(porta: int = PORTA_IFOOD) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", porta), PonteIfood)


def ligar_ifood(porta: int = PORTA_IFOOD) -> ThreadingHTTPServer | None:
    """Liga a parte do iFood em segundo plano. Se falhar, o app da loja segue imprimindo."""
    if comanda_ifood is None:
        log("iFood: falta o arquivo comanda_ifood.py; rode o instalador de novo")
        return None
    try:
        srv = criar_servidor_ifood(porta)
    except OSError as e:
        log(f"iFood: porta {porta} ocupada por outro programa ({e.strerror})")
        return None
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    threading.Thread(target=fila_ifood.vigiar, daemon=True).start()
    log(f"iFood: pronto para o Gestor de Pedidos em http://localhost:{porta}")
    return srv


def criar_servidor(porta: int = PORTA) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", porta), Ponte)


def main() -> int:
    srv = criar_servidor()
    log(f"Ponte de impressão {VERSAO} em http://127.0.0.1:{PORTA} — impressora: {achar_dispositivo() or 'não encontrada'}")
    if os.environ.get("PONTE_IFOOD") == "1":
        ligar_ifood()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
