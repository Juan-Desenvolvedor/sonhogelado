"""Testes da comanda do iFood (pedidos fictícios)."""
import http.client
import json
import os
import re
import socket
import threading
import unittest
from pathlib import Path

from test_ponte import DISP  # prepara a impressora e as pastas de teste antes de importar a ponte

import comanda_ifood as c
import ponte_impressora as p

GESTOR = "https://gestordepedidos.ifood.com.br"
APP = "https://juan-desenvolvedor.github.io"
PORTA = 9198


def linhas(dados: bytes) -> list[str]:
    """Texto que sairia no papel, sem os comandos."""
    dados = re.sub(rb"\x1d\(k(..)", lambda m: m.group(0), dados)
    limpo = re.sub(rb"\x1b@|\x1c\.|\x1b[tdaE].|\x1d[!B].", b"", dados, flags=re.S)
    return limpo.decode("cp1252").split("\n")


class TesteComanda(unittest.TestCase):
    def test_inicio_e_acentos(self):
        d = c.montar("Açaí 500 ml\nSem granola")
        self.assertTrue(d.startswith(b"\x1b@\x1c.\x1bt\x10"))
        self.assertIn("Açaí 500 ml\n".encode("cp1252"), d)
        self.assertTrue(d.endswith(b"\x1bd\x04"))

    def test_texto_largo_cabe_em_32_colunas_sem_perder_palavras(self):
        texto = "1x  ACAI 700 ML COM LEITE EM PO E MORANGO -   R$ 25,00\n" + "─" * 48
        saida = linhas(c.montar(texto))
        self.assertTrue(all(len(x) <= 32 for x in saida))
        for palavra in ("ACAI", "MORANGO", "R$", "25,00"):
            self.assertIn(palavra, " ".join(saida))
        self.assertIn("-" * 32, saida)

    def test_linha_que_cabe_mantem_o_alinhamento(self):
        linha = "1x Acai 500 ml          R$ 18,00"
        self.assertEqual(len(linha), 32)
        self.assertIn(linha, linhas(c.montar(linha)))

    def test_comandos_escondidos_na_observacao_sao_tirados(self):
        sujo = c.montar("Obs: \x1b@\x1dV\x00 sem \x10calda")
        self.assertEqual(sujo, c.montar("Obs: @V sem calda"))

    def test_emoji_sai_e_letra_estranha_vira_a_mais_parecida(self):
        self.assertEqual(c.montar("Sem uva \U0001F347\u2764\uFE0F, Yūki"), c.montar("Sem uva , Yuki"))
        self.assertNotIn(b"?", c.montar("Açaí \U0001F600"))
        self.assertIn(b"Troco?", c.montar("Troco?"))

    def test_blocos(self):
        d = c.montar([
            {"type": "text", "content": "4821", "align": "center", "size": [3, 3], "styles": ["highlight"]},
            {"type": "horizontalLine"},
            {"type": "customTable", "content": [
                {"text": "2x", "cols": 4, "align": "left", "invert": True},
                {"text": " ", "cols": 1},
                {"text": "Açaí 500 ml com nome comprido", "cols": 17},
                {"text": "R$ 36,00", "cols": 10, "align": "right"}]},
            {"type": "breakLine"},
            {"type": "qrCode", "content": "ready_to_pickup:teste", "settings": {"cellSize": 8, "correction": "M"}},
        ])
        self.assertIn(b"\x1d!\x22", d)
        self.assertIn(b"4821", d)
        self.assertIn(b"-" * 32, d)
        self.assertIn("2x   Açaí 500 ml com    R$ 36,00".encode("cp1252"), d.replace(b"\x1dB\x01", b"").replace(b"\x1dB\x00", b""))
        self.assertIn(b"\x1d(k\x18\x001P0ready_to_pickup:teste", d)

    def test_tabela_de_impressora_larga_e_reduzida(self):
        d = c.montar([{"type": "customTable", "content": [
            {"text": "Subtotal:", "cols": 37}, {"text": "", "cols": 1},
            {"text": "R$ 36,00", "cols": 10, "align": "right"}]}])
        self.assertIn("Subtotal:               R$ 36,00", linhas(d))

    def test_bloco_desconhecido_com_texto_nao_some(self):
        self.assertIn("aviso novo", linhas(c.montar([{"type": "novidade", "content": "aviso novo"}])))

    def test_recusa_o_que_nao_e_comanda(self):
        for ruim in (None, "", "  \n ", [], {}, 5, ["x"], [{"type": "text", "content": {}}],
                     [{"type": "customTable", "content": "x"}], [{"type": "breakLine"}] * 3000):
            with self.assertRaises(ValueError, msg=repr(ruim)[:40]):
                c.montar(ruim)


class TestePonteIfood(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = p.criar_servidor_ifood(PORTA)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        open(DISP, "wb").close()
        p.fila_ifood.limpar()

    def req(self, metodo, rota, corpo=None, **cab):
        h = {"Origin": GESTOR, "Content-Type": "application/json"}
        h.update({k.replace("_", "-"): v for k, v in cab.items()})
        h = {k: v for k, v in h.items() if v is not None}
        con = http.client.HTTPConnection("127.0.0.1", PORTA, timeout=5)
        con.request(metodo, rota, body=corpo, headers=h)
        r = con.getresponse()
        d = r.read()
        con.close()
        return r, d

    def pedido(self, invoice="PEDIDO: #4821\n1x Açaí 500 ml"):
        return json.dumps({"invoice": invoice, "printerConfig": {"printer": p.NOME_IFOOD}}).encode()

    def test_lista_impressora(self):
        r, d = self.req("GET", "/printers")
        self.assertEqual((r.status, json.loads(d)["printers"]), (200, [p.NOME_IFOOD]))
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), GESTOR)

    def test_imprime(self):
        r, _ = self.req("POST", "/print", self.pedido())
        self.assertEqual(r.status, 200)
        self.assertIn("Açaí 500 ml".encode("cp1252"), Path(DISP).read_bytes())

    def test_preflight(self):
        r, _ = self.req("OPTIONS", "/print")
        self.assertEqual((r.status, r.getheader("Access-Control-Allow-Private-Network")), (204, "true"))

    def test_so_o_gestor_imprime(self):
        for origem in ("https://site-malicioso.com", APP, "https://gestordepedidos.ifood.com.br.mal.com", "null", None):
            self.assertEqual(self.req("POST", "/print", self.pedido(), Origin=origem)[0].status, 403, origem)
        self.assertEqual(self.req("POST", "/print", self.pedido(), Host="evil.com:4013")[0].status, 403)
        self.assertEqual(Path(DISP).read_bytes(), b"")

    def test_nao_expoe_backup_nem_bytes_crus(self):
        for rota in ("/backup", "/imprimir"):
            self.assertEqual(self.req("POST", rota, b"{}")[0].status, 404)

    def test_conteudo_ruim(self):
        for corpo in (b"nao e json", b"[]", b'{"invoice": 5}', b"[" * 5000):
            self.assertEqual(self.req("POST", "/print", corpo)[0].status, 400)
        self.assertEqual(self.req("POST", "/print", self.pedido(), Content_Type="text/plain")[0].status, 415)
        self.assertEqual(Path(DISP).read_bytes(), b"")

    def test_sem_impressora_avisa_erro_mas_segue_na_lista(self):
        os.environ["PONTE_DISPOSITIVO"] = DISP + "-nao-existe"
        try:
            self.assertEqual(self.req("POST", "/print", self.pedido())[0].status, 202)
            self.assertEqual(json.loads(self.req("GET", "/printers")[1])["printers"], [p.NOME_IFOOD])
        finally:
            os.environ["PONTE_DISPOSITIVO"] = DISP

    def test_comanda_que_falhou_sai_quando_a_impressora_volta(self):
        os.environ["PONTE_DISPOSITIVO"] = DISP + "-nao-existe"
        try:
            self.req("POST", "/print", self.pedido("PEDIDO A"))
            self.req("POST", "/print", self.pedido("PEDIDO B"))
            p.fila_ifood.tentar()
            self.assertEqual(Path(DISP).read_bytes(), b"")
        finally:
            os.environ["PONTE_DISPOSITIVO"] = DISP
        self.assertEqual(self.req("POST", "/print", self.pedido("PEDIDO C"))[0].status, 202)  # não fura a fila
        p.fila_ifood.tentar()
        d = Path(DISP).read_bytes()
        self.assertTrue(0 < d.index(b"PEDIDO A") < d.index(b"PEDIDO B") < d.index(b"PEDIDO C"))
        self.assertEqual(d.count(b"IMPRESSA COM ATRASO"), 3)
        p.fila_ifood.tentar()
        self.assertEqual(Path(DISP).read_bytes(), d)  # uma vez só

    def test_fila_velha_ou_cheia(self):
        f = p.FilaIfood()
        f.guardar(b"velho", agora=0)
        f.tentar(agora=p.FilaIfood.VALIDADE + 1)
        self.assertEqual((f.pendentes(), Path(DISP).read_bytes()), (0, b""))
        self.assertTrue(all(f.guardar(b"x") for _ in range(f.MAXIMO)))
        self.assertFalse(f.guardar(b"x"))

    def test_sem_papel_desiste_no_prazo_e_solta_a_impressora(self):
        cano = DISP + "-cano"
        os.mkfifo(cano)
        leitor = os.open(cano, os.O_RDONLY | os.O_NONBLOCK)  # aberto, mas não lê: impressora parada
        os.environ["PONTE_DISPOSITIVO"] = cano
        try:
            with self.assertRaises(OSError):
                p.imprimir_com_prazo(b"x" * 300_000, 0.3)
            self.assertTrue(p._trava_impressora.acquire(blocking=False))
            p._trava_impressora.release()
        finally:
            os.environ["PONTE_DISPOSITIVO"] = DISP
            os.close(leitor)
            os.unlink(cano)

    def test_impressora_ocupada_pelo_app_nao_prende_o_ifood(self):
        with p._trava_impressora:
            with self.assertRaises(OSError):
                p.imprimir_com_prazo(b"x", 0.1)

    def test_comandas_ao_mesmo_tempo_nao_se_misturam(self):
        textos = [f"PEDIDO {i}\n" + f"{i}" * 6000 for i in range(5)]
        ts = [threading.Thread(target=self.req, args=("POST", "/print", self.pedido(t))) for t in textos]
        [t.start() for t in ts]
        [t.join() for t in ts]
        partes = Path(DISP).read_bytes().split(c.INICIO)[1:]
        self.assertEqual(sorted(c.INICIO + x for x in partes), sorted(map(c.montar, textos)))

    def test_porta_ocupada_nao_derruba_a_ponte(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen()
            self.assertIsNone(p.ligar_ifood(s.getsockname()[1]))


if __name__ == "__main__":
    unittest.main()
