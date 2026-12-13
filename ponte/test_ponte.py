"""Testes da ponte de impressão (python3 -m unittest discover ponte)."""
import http.client
import json
import os
import tempfile
import threading
import unittest
from datetime import date
from pathlib import Path

TMP = tempfile.mkdtemp()
DISP = os.path.join(TMP, "lp0")
open(DISP, "wb").close()
os.environ["PONTE_DISPOSITIVO"] = DISP
os.environ["PONTE_PORTA"] = "9199"
os.environ["PONTE_BACKUP"] = os.path.join(TMP, "backups")

import ponte_impressora as p  # noqa: E402

ORIGEM = "https://juan-desenvolvedor.github.io"


class TestePonte(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = p.criar_servidor(9199)
        cls.t = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.t.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def req(self, metodo, rota, corpo=None, cab=None):
        c = http.client.HTTPConnection("127.0.0.1", 9199, timeout=5)
        h = {"Origin": ORIGEM}
        h.update(cab or {})
        c.request(metodo, rota, body=corpo, headers=h)
        r = c.getresponse()
        dados = r.read()
        c.close()
        return r, dados

    def setUp(self):
        open(DISP, "wb").close()

    def test_status(self):
        r, d = self.req("GET", "/status")
        self.assertEqual(r.status, 200)
        j = json.loads(d)
        self.assertTrue(j["ok"] and j["impressora"])
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), ORIGEM)

    def test_imprime_bytes_exatos(self):
        dados = bytes(range(256)) * 50  # inclui 0x00 e 0x1B
        r, _ = self.req("POST", "/imprimir", dados, {"Content-Type": "application/octet-stream"})
        self.assertEqual(r.status, 200)
        self.assertEqual(Path(DISP).read_bytes(), dados)

    def test_preflight_com_private_network(self):
        r, _ = self.req("OPTIONS", "/imprimir", cab={
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Private-Network": "true",
        })
        self.assertEqual(r.status, 204)
        self.assertEqual(r.getheader("Access-Control-Allow-Private-Network"), "true")

    def test_bloqueia_outro_site(self):
        r, _ = self.req("POST", "/imprimir", b"x", {"Origin": "https://site-malicioso.com"})
        self.assertEqual(r.status, 403)
        self.assertEqual(Path(DISP).read_bytes(), b"")

    def test_bloqueia_dns_rebinding(self):
        r, _ = self.req("GET", "/status", cab={"Host": "evil.com:9199"})
        self.assertEqual(r.status, 403)

    def test_limite_de_tamanho(self):
        c = http.client.HTTPConnection("127.0.0.1", 9199, timeout=5)
        c.putrequest("POST", "/imprimir")
        c.putheader("Origin", ORIGEM)
        c.putheader("Content-Length", str(p.MAX_IMPRESSAO + 1))
        c.endheaders()
        r = c.getresponse()
        self.assertEqual(r.status, 413)
        c.close()

    def test_vazio_e_rota_errada(self):
        self.assertEqual(self.req("POST", "/imprimir", b"")[0].status, 400)
        self.assertEqual(self.req("GET", "/nada")[0].status, 404)

    def test_sem_impressora(self):
        os.environ["PONTE_DISPOSITIVO"] = os.path.join(TMP, "nao-existe")
        try:
            r, d = self.req("POST", "/imprimir", b"abc")
            self.assertEqual(r.status, 503)
            self.assertIn("não encontrada", json.loads(d)["erro"])
            self.assertFalse(json.loads(self.req("GET", "/status")[1])["impressora"])
        finally:
            os.environ["PONTE_DISPOSITIVO"] = DISP

    def test_backup_salva_e_limpa_antigos(self):
        pasta = Path(os.environ["PONTE_BACKUP"])
        pasta.mkdir(parents=True, exist_ok=True)
        (pasta / "pedidos-2020-01-01.json").write_text("{}")
        r, d = self.req("POST", "/backup", json.dumps({"pedidos": [1, 2]}).encode())
        self.assertEqual(r.status, 200)
        salvo = Path(json.loads(d)["arquivo"])
        self.assertEqual(salvo.name, f"pedidos-{date.today().isoformat()}.json")
        self.assertEqual(json.loads(salvo.read_text())["pedidos"], [1, 2])
        self.assertFalse((pasta / "pedidos-2020-01-01.json").exists())

    def test_backup_invalido(self):
        self.assertEqual(self.req("POST", "/backup", b"nao e json")[0].status, 400)


if __name__ == "__main__":
    unittest.main()
