"""Ponto de entrada para hospedagem WSGI (PythonAnywhere, gunicorn...).

O SYNC_TOKEN vem do ambiente ou do arquivo .token ao lado deste (uma linha, fora do git).
"""
import os
from pathlib import Path

arquivo = Path(__file__).with_name(".token")
if not os.environ.get("SYNC_TOKEN") and arquivo.exists():
    os.environ["SYNC_TOKEN"] = arquivo.read_text().strip()

from servidor import criar_app  # noqa: E402

application = criar_app()
