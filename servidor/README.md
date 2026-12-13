# Servidor de sincronização (PC e celular)

Guarda os pedidos do PC da loja e do celular num só lugar, para os dois verem a mesma lista
e o mesmo fechamento de caixa. É um Flask pequeno com SQLite: só `flask` para instalar.

- O PC numera `#001, #002…` e o celular numera `C-001, C-002…`. Assim, mesmo sem internet,
  os dois nunca criam o mesmo número.
- Sem internet, cada aparelho guarda os pedidos e envia quando a conexão volta.
- Quando o mesmo pedido é mudado nos dois aparelhos (por exemplo, cancelado), vale a mudança mais recente.
- O servidor só aceita o site da loja (CORS) e pede o código de acesso em toda chamada.
- Pedidos com mais de 90 dias são apagados. O backup diário continua no PC, em `~/Backups-Loja`.

## Colocar no ar (PythonAnywhere, plano grátis)

1. Crie uma conta em https://www.pythonanywhere.com (plano *Beginner*, grátis).
   No resto deste guia, `USUARIO` é o seu nome de usuário de lá.
2. Abra **Consoles → Bash** e rode:

   ```bash
   git clone https://github.com/juan-desenvolvedor/sonhogelado.git
   cd sonhogelado/servidor
   pip install --user -r requirements.txt
   python3 -c "import secrets; print(secrets.token_urlsafe(24))" > .token
   cat .token
   ```

   O último comando mostra o **código de acesso**. Guarde-o: ele vai ser digitado no PC e no celular.
   O arquivo `.token` não vai para o GitHub.
3. Na aba **Web**: *Add a new web app → Manual configuration →* a versão mais nova do Python.
4. Ainda na aba **Web**, abra o **WSGI configuration file**, apague tudo e deixe só isto
   (troque `USUARIO`):

   ```python
   import sys
   sys.path.insert(0, "/home/USUARIO/sonhogelado/servidor")
   from wsgi import application
   ```

5. Toque em **Reload**. Abra `https://USUARIO.pythonanywhere.com/api/saude` no navegador:
   se aparecer `Código de acesso errado`, o servidor está no ar (o navegador não manda o código).
6. No app da loja, **no PC e no celular**: *Ajustes → Sincronização* → endereço
   `https://USUARIO.pythonanywhere.com`, o código de acesso, **Salvar e testar**.

No plano grátis, o PythonAnywhere pede para entrar no site e tocar em **Run until 3 months from today**
na aba **Web** a cada 3 meses. Sem isso, o servidor sai do ar e o app volta a funcionar só no
aparelho, sem perder pedidos, até você renovar.

**Atualizar o servidor:** no console Bash, rode `cd ~/sonhogelado && git pull` e toque em **Reload** na aba Web.

## Outras hospedagens

Qualquer lugar com Python e HTTPS serve. Use um disco que não se apague, porque o banco é um arquivo:

```bash
pip install -r requirements.txt gunicorn
SYNC_TOKEN=... SYNC_BANCO=/dados/pedidos.db gunicorn -w 1 -b 0.0.0.0:8090 wsgi:application
```

| Variável | Para quê | Padrão |
|---|---|---|
| `SYNC_TOKEN` | código de acesso, com pelo menos 16 caracteres (ou o arquivo `.token`) | obrigatório |
| `SYNC_ORIGENS` | sites que podem usar o servidor, separados por vírgula | `https://juan-desenvolvedor.github.io` |
| `SYNC_BANCO` | arquivo do banco SQLite | `servidor/pedidos.db` |

## Testes

```bash
python3 -m unittest discover servidor
```
