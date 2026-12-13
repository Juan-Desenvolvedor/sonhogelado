"""Testes do servidor de sincronização (python3 -m unittest discover servidor)."""
import os
import tempfile
import unittest
from datetime import date, timedelta

from servidor import criar_app

TOKEN = "codigo-de-teste-1234567890"
SITE = "https://juan-desenvolvedor.github.io"
AUT = {"Authorization": f"Bearer {TOKEN}"}


def pedido(id_="2026-12-13-1-aaaaa", atualizado="2026-12-13T15:00:00.000Z", dia=None, **extra):
    return {"id": id_, "dia": dia or date.today().isoformat(), "numero": 1, "serie": "",
            "criadoEm": atualizado, "atualizadoEm": atualizado,
            "itens": [{"nome": "Açaí 500 ml", "preco": 18, "qtd": 1}], **extra}


class TestServidor(unittest.TestCase):
    def setUp(self):
        self.pasta = tempfile.TemporaryDirectory()
        self.app = criar_app(token=TOKEN, origens=SITE, banco=os.path.join(self.pasta.name, "p.db"))
        self.c = self.app.test_client()

    def tearDown(self):
        self.pasta.cleanup()

    def sync(self, desde=0, pedidos=(), headers=AUT):
        return self.c.post("/api/sincronizar", json={"desde": desde, "pedidos": list(pedidos)}, headers=headers)

    def test_sem_token_ou_token_errado_recusa(self):
        self.assertEqual(self.c.get("/api/saude").status_code, 401)
        self.assertEqual(self.c.get("/api/saude", headers={"Authorization": "Bearer errado"}).status_code, 401)
        self.assertEqual(self.sync(headers={}).status_code, 401)
        r = self.c.get("/api/saude", headers=AUT)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["pedidos"], 0)

    def test_token_curto_nao_sobe(self):
        with self.assertRaises(RuntimeError):
            criar_app(token="curto", banco=":memory:")

    def test_cors_so_para_o_site_da_loja(self):
        r = self.c.options("/api/sincronizar", headers={"Origin": SITE})
        self.assertEqual(r.status_code, 204)
        self.assertEqual(r.headers["Access-Control-Allow-Origin"], SITE)
        self.assertIn("Authorization", r.headers["Access-Control-Allow-Headers"])
        r = self.c.options("/api/sincronizar", headers={"Origin": "https://outro.site"})
        self.assertNotIn("Access-Control-Allow-Origin", r.headers)

    def test_pedido_de_um_aparelho_chega_no_outro(self):
        pc = self.sync(pedidos=[pedido()]).get_json()
        self.assertTrue(pc["ok"])
        celular = self.sync(desde=0, pedidos=[pedido("2026-12-13-C1-bbbbb", serie="C")]).get_json()
        self.assertEqual({p["id"] for p in celular["pedidos"]}, {"2026-12-13-1-aaaaa", "2026-12-13-C1-bbbbb"})
        # o PC continua de onde parou e só recebe o pedido novo
        depois = self.sync(desde=pc["cursor"]).get_json()
        self.assertEqual([p["id"] for p in depois["pedidos"]], ["2026-12-13-C1-bbbbb"])
        self.assertEqual(self.sync(desde=depois["cursor"]).get_json()["pedidos"], [])

    def test_vale_a_versao_mais_recente(self):
        self.sync(pedidos=[pedido(atualizado="2026-12-13T15:00:00.000Z")])
        cancelado = pedido(atualizado="2026-12-13T16:00:00.000Z", cancelado=True)
        r = self.sync(desde=1, pedidos=[cancelado]).get_json()
        self.assertTrue(r["pedidos"][0]["cancelado"])
        antigo = pedido(atualizado="2026-12-13T14:00:00.000Z", cancelado=False)
        r = self.sync(desde=r["cursor"], pedidos=[antigo]).get_json()
        self.assertEqual(r["pedidos"], [], "versão antiga não substitui a nova")
        tudo = self.sync().get_json()["pedidos"]
        self.assertTrue(tudo[0]["cancelado"])

    def test_reenvio_igual_nao_gera_mudanca(self):
        r = self.sync(pedidos=[pedido()]).get_json()
        r2 = self.sync(desde=r["cursor"], pedidos=[pedido()]).get_json()
        self.assertEqual(r2["pedidos"], [])
        self.assertEqual(r2["cursor"], r["cursor"])

    def test_pedidos_invalidos_sao_recusados(self):
        ruins = [None, "x", {"id": "a"}, pedido(id_="com espaço"), pedido(dia="ontem"),
                 pedido(atualizado="quando"), pedido(itens=[]), pedido(obs="x" * 40000)]
        r = self.sync(pedidos=ruins + [pedido()]).get_json()
        self.assertEqual(r["recusados"], len(ruins))
        self.assertEqual(len(r["pedidos"]), 1)
        self.assertEqual(self.c.post("/api/sincronizar", data="lixo", headers=AUT).status_code, 400)
        self.assertEqual(self.sync(desde=-1).status_code, 400)

    def test_banco_recriado_manda_tudo_de_novo(self):
        self.sync(pedidos=[pedido()])
        r = self.sync(desde=999).get_json()
        self.assertEqual(len(r["pedidos"]), 1)

    def test_apaga_pedidos_muito_antigos(self):
        velho = (date.today() - timedelta(days=120)).isoformat()
        r = self.sync(pedidos=[pedido("velho", dia=velho), pedido()]).get_json()
        self.assertEqual([p["id"] for p in r["pedidos"]], ["2026-12-13-1-aaaaa"])

    def test_resposta_em_paginas(self):
        import servidor
        antes = servidor.LIMITE_RESPOSTA
        servidor.LIMITE_RESPOSTA = 2
        try:
            self.sync(pedidos=[pedido(f"p{i}") for i in range(5)])
            r = self.sync().get_json()
            self.assertEqual((len(r["pedidos"]), r["mais"]), (2, True))
            r = self.sync(desde=r["cursor"]).get_json()
            r = self.sync(desde=r["cursor"]).get_json()
            self.assertEqual((len(r["pedidos"]), r["mais"]), (1, False))
        finally:
            servidor.LIMITE_RESPOSTA = antes


if __name__ == "__main__":
    unittest.main()
