#!/usr/bin/env python3
"""Servidor de sincronização da Sonho Gelado Açaí.

Guarda os pedidos do PC da loja e do celular num só lugar (SQLite), para os dois
verem a mesma lista e o mesmo fechamento de caixa. O app continua funcionando sem
internet: cada aparelho guarda os pedidos e manda quando a conexão voltar.

Regra de conflito: vale a versão com `atualizadoEm` mais recente.

Configuração (variáveis de ambiente):
  SYNC_TOKEN    código de acesso (obrigatório; o mesmo digitado no app)
  SYNC_ORIGENS  sites que podem chamar o servidor (padrão: o site da loja)
  SYNC_BANCO    arquivo do banco (padrão: pedidos.db ao lado deste arquivo)

Rotas (todas pedem "Authorization: Bearer <SYNC_TOKEN>"):
  GET  /api/saude        -> {"ok": true, "versao": "...", "pedidos": N}
  POST /api/sincronizar  -> corpo {"desde": cursor, "pedidos": [...]}
                            resposta {"ok": true, "pedidos": [...], "cursor": N, "mais": bool}
"""
from __future__ import annotations

import hmac
import json
import os
import re
import sqlite3
from datetime import date, datetime, timedelta
from pathlib import Path

from flask import Flask, g, jsonify, request

VERSAO = "1.0.0"
DIAS_GUARDADOS = 90
MAX_PEDIDOS_POR_ENVIO = 500
MAX_BYTES_PEDIDO = 32 * 1024
LIMITE_RESPOSTA = 500
DIA_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ID_VALIDO = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def criar_app(token: str | None = None, origens: str | None = None, banco: str | None = None) -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024
    app.config["TOKEN"] = token if token is not None else os.environ.get("SYNC_TOKEN", "")
    app.config["ORIGENS"] = {
        o.strip().rstrip("/") for o in
        (origens if origens is not None else os.environ.get("SYNC_ORIGENS", "https://juan-desenvolvedor.github.io")).split(",")
        if o.strip()
    }
    app.config["BANCO"] = banco or os.environ.get("SYNC_BANCO", str(Path(__file__).with_name("pedidos.db")))
    if len(app.config["TOKEN"]) < 16:
        raise RuntimeError("Defina SYNC_TOKEN com pelo menos 16 caracteres.")

    def conexao() -> sqlite3.Connection:
        if "db" not in g:
            g.db = sqlite3.connect(app.config["BANCO"], timeout=10)
            g.db.execute("PRAGMA journal_mode=WAL")
            g.db.execute(
                "CREATE TABLE IF NOT EXISTS pedidos ("
                " id TEXT PRIMARY KEY, dia TEXT NOT NULL, atualizado TEXT NOT NULL,"
                " seq INTEGER NOT NULL, dados TEXT NOT NULL)"
            )
            g.db.execute("CREATE INDEX IF NOT EXISTS pedidos_seq ON pedidos(seq)")
        return g.db

    @app.teardown_appcontext
    def fechar(_erro):
        db = g.pop("db", None)
        if db is not None:
            db.close()

    # ---------- CORS: só o site da loja ----------
    @app.after_request
    def cors(resp):
        origem = request.headers.get("Origin", "").rstrip("/")
        if origem in app.config["ORIGENS"]:
            resp.headers["Access-Control-Allow-Origin"] = origem
            resp.headers["Vary"] = "Origin"
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            resp.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
            resp.headers["Access-Control-Max-Age"] = "600"
        resp.headers["Cache-Control"] = "no-store"
        return resp

    @app.before_request
    def portao():
        if request.method == "OPTIONS":
            return ("", 204)
        enviado = request.headers.get("Authorization", "")
        esperado = "Bearer " + app.config["TOKEN"]
        if not hmac.compare_digest(enviado.encode(), esperado.encode()):
            return jsonify(ok=False, erro="Código de acesso errado."), 401
        return None

    @app.errorhandler(413)
    def grande_demais(_e):
        return jsonify(ok=False, erro="Envio grande demais."), 413

    # ---------- rotas ----------
    @app.get("/api/saude")
    def saude():
        n = conexao().execute("SELECT COUNT(*) FROM pedidos").fetchone()[0]
        return jsonify(ok=True, versao=VERSAO, pedidos=n)

    @app.post("/api/sincronizar")
    def sincronizar():
        corpo = request.get_json(silent=True)
        if not isinstance(corpo, dict):
            return jsonify(ok=False, erro="Envie um JSON."), 400
        desde = corpo.get("desde", 0)
        pedidos = corpo.get("pedidos", [])
        if not isinstance(desde, int) or desde < 0 or not isinstance(pedidos, list):
            return jsonify(ok=False, erro="Formato inválido."), 400
        if len(pedidos) > MAX_PEDIDOS_POR_ENVIO:
            return jsonify(ok=False, erro="Pedidos demais num envio."), 400

        db = conexao()
        recusados = 0
        with db:  # uma transação: ou grava tudo, ou nada
            seq = db.execute("SELECT COALESCE(MAX(seq), 0) FROM pedidos").fetchone()[0]
            for p in pedidos:
                dados = pedido_valido(p)
                if not dados:
                    recusados += 1
                    continue
                atual = db.execute("SELECT atualizado FROM pedidos WHERE id = ?", (p["id"],)).fetchone()
                if atual and p["atualizadoEm"] <= atual[0]:
                    continue  # o servidor já tem esta versão ou uma mais nova
                seq += 1
                db.execute(
                    "INSERT INTO pedidos (id, dia, atualizado, seq, dados) VALUES (?, ?, ?, ?, ?)"
                    " ON CONFLICT(id) DO UPDATE SET dia = excluded.dia, atualizado = excluded.atualizado,"
                    " seq = excluded.seq, dados = excluded.dados",
                    (p["id"], p["dia"], p["atualizadoEm"], seq, dados),
                )
            limite = (date.today() - timedelta(days=DIAS_GUARDADOS)).isoformat()
            db.execute("DELETE FROM pedidos WHERE dia < ?", (limite,))

        maior = db.execute("SELECT COALESCE(MAX(seq), 0) FROM pedidos").fetchone()[0]
        if desde > maior:
            desde = 0  # banco do servidor foi recriado: o aparelho recebe tudo de novo
        linhas = db.execute(
            "SELECT seq, dados FROM pedidos WHERE seq > ? ORDER BY seq LIMIT ?", (desde, LIMITE_RESPOSTA + 1)
        ).fetchall()
        mais = len(linhas) > LIMITE_RESPOSTA
        linhas = linhas[:LIMITE_RESPOSTA]
        cursor = linhas[-1][0] if linhas else desde
        return jsonify(ok=True, pedidos=[json.loads(d) for _, d in linhas], cursor=cursor, mais=mais,
                       recusados=recusados)

    return app


def pedido_valido(p) -> str | None:
    """Confere o mínimo para guardar o pedido; devolve o JSON a gravar ou None."""
    if not isinstance(p, dict):
        return None
    if not isinstance(p.get("id"), str) or not ID_VALIDO.match(p["id"]):
        return None
    if not isinstance(p.get("dia"), str) or not DIA_ISO.match(p["dia"]):
        return None
    if not isinstance(p.get("atualizadoEm"), str):
        return None
    try:
        datetime.fromisoformat(p["atualizadoEm"].replace("Z", "+00:00"))
    except ValueError:
        return None
    if not isinstance(p.get("itens"), list) or not p["itens"]:
        return None
    dados = json.dumps(p, ensure_ascii=False, separators=(",", ":"))
    if len(dados.encode()) > MAX_BYTES_PEDIDO:
        return None
    return dados


if __name__ == "__main__":
    criar_app().run(host="127.0.0.1", port=int(os.environ.get("PORTA", "8090")))
