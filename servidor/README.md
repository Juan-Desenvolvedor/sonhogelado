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
2. Na aba **Web**: *Add a new web app → Next → Manual configuration* (não "Flask") → a mesma versão do
   Python do console (ex.: 3.13) → *Next* até terminar. Faça isto **antes** do passo 4, porque criar o
   web app coloca um arquivo de configuração padrão por cima.
3. Abra **Consoles → Bash** e rode:

   ```bash
   git clone https://github.com/juan-desenvolvedor/sonhogelado.git
   cd sonhogelado/servidor
   pip install --user -r requirements.txt
   python3 -c "import secrets; print(secrets.token_urlsafe(24))" > .token
   cat .token
   ```

   O último comando mostra o **código de acesso**. Guarde-o (não mande por chat nem e-mail): ele vai ser
   digitado no PC e no celular. O arquivo `.token` não vai para o GitHub.
4. Ainda no console, aponte o site para o servidor. O endereço e o arquivo usam o usuário **em minúsculas**
   (`${USER,,}`), mesmo que ele tenha maiúsculas:

   ```bash
   U=${USER,,}; cat > /var/www/${U}_pythonanywhere_com_wsgi.py <<EOF
   import sys
   sys.path.insert(0, "/home/$USER/sonhogelado/servidor")
   from wsgi import application
   EOF
   ```

5. Na aba **Web**: ligue **Force HTTPS** e toque em **Reload**. Teste no console:

   ```bash
   curl -s https://${USER,,}.pythonanywhere.com/api/saude -H "Authorization: Bearer $(cat ~/sonhogelado/servidor/.token)"
   ```

   Deve aparecer `{"ok":true,"pedidos":0,"versao":"1.0.0"}`. Se der erro, veja o *error log* na aba Web.
6. No app da loja, **no PC e no celular**: *Ajustes → Sincronização* → endereço
   `https://USUARIO.pythonanywhere.com` (em minúsculas), o código de acesso, **Salvar e testar**.

**Renovação:** no plano grátis o site precisa ser renovado **todo mês**: entre no PythonAnywhere, aba **Web**,
botão **"Run until 1 month from today"**. Eles mandam um e-mail uma semana antes. Se esquecer, nada se perde:
o app volta a funcionar só no aparelho até você renovar, e depois sincroniza o que ficou esperando.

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
