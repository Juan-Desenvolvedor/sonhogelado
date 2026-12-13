# Sonho Gelado Açaí — App de pedidos com impressora térmica

![testes](https://github.com/Juan-Desenvolvedor/sonhogelado/actions/workflows/testes.yml/badge.svg)

PWA (app web instalável) para a **Sonho Gelado Açaí** (Juiz de Fora) registrar pedidos de delivery do
WhatsApp e do iFood e imprimir comandas e recibos numa **impressora térmica 58 mm via Bluetooth**,
direto do celular Android. Não usa servidor, loja de apps nem dependências: é HTML, CSS e JavaScript puro.

- **Cardápio para os clientes:** https://juan-desenvolvedor.github.io/sonhogelado/
- **App da loja:** https://juan-desenvolvedor.github.io/sonhogelado/loja/

## Funções

- **Montar o açaí com toques:** tamanho, complementos grátis (com limite por copo), adicionais pagos, quantidade e observação.
- **Pedido completo:** cliente, telefone, entrega ou retirada, bairro, taxa de entrega, Pix, dinheiro com troco ou cartão.
- **Duas vias impressas:**
  - *Montagem (cozinha):* letras grandes, só o que precisa para montar o copo, sem preços.
  - *Entrega:* logo da loja, endereço, itens, total, troco e **QR Code Pix com o valor exato**.
- **Pedidos do iFood:** comanda de montagem com o número do pedido, sem duplicar a cobrança.
- **Confirmação no WhatsApp:** um toque abre a conversa com o cliente e o resumo do pedido já escrito, incluindo o Pix copia e cola.
- **Pedidos do dia:** reimpressão, cancelamento, total vendido por forma de pagamento e **fechamento do caixa impresso**.
- **Ajustes:** dados da loja, chave Pix, taxa de entrega, logo, **cardápio editável** e backup/restauração em JSON.
- **Impressora:** descoberta automática do Bluetooth, reconexão automática e testes de impressão.
- Funciona offline depois da primeira abertura.

## Cardápio digital (pedidos pelo WhatsApp)

**Link para os clientes:** https://juan-desenvolvedor.github.io/sonhogelado/

1. O cliente monta o açaí, informa os dados e toca em **Enviar pedido**.
2. O WhatsApp abre com o pedido escrito (só texto, sem link) para o número da loja.
3. A loja traz o pedido para o app de dois jeitos:
   - segura a mensagem → **Compartilhar** → **Sonho Gelado** (Web Share Target do app instalado), ou
   - copia a mensagem e usa **Colar pedido do WhatsApp**.
4. O app lê a mensagem e **recalcula os preços pelo cardápio da loja** (o valor escrito na mensagem é ignorado).
5. **Salvar e imprimir.**

**Editar o cardápio pelo app:** aba **Cardápio** → loja aberta/fechada, aviso, taxa, tamanhos, complementos e
adicionais → **Salvar e publicar no site**. O app grava o `cardapio.json` no GitHub pela API, com um token
*fine-grained* (só `Contents: read and write` neste repositório) guardado apenas no celular da loja e fora do backup.

**Cliente que toca no link da loja** vê só "Seu pedido já foi enviado ✔" e um botão para voltar ao cardápio: o app
abre apenas no celular da loja, reconhecido automaticamente. Celular novo ou dados apagados: abrir
`/loja/?ativar=loja` uma vez. Os dados nunca saem do celular da loja.

Sem servidor. O leitor aguenta o que o WhatsApp faz com o texto (formatação removida, recuo perdido,
mensagem encaminhada). O cardápio público fica em `cardapio.json`; no app,
*Ajustes → Cardápio digital → Usar o cardápio do site* copia os mesmos preços para o celular.

## PC da loja (impressora USB)

No PC da loja (Linux Mint), a impressora fica no **USB** e o app imprime por uma **ponte local**
(`ponte/ponte_impressora.py`, só biblioteca padrão do Python), que escuta apenas em `127.0.0.1:9101`,
aceita só o site da loja (CORS + checagem de Host contra DNS rebinding) e grava os bytes em `/dev/usb/lp0`.
Ela também guarda um backup diário dos pedidos em `~/Backups-Loja` (60 dias).

Instalação (uma vez, no PC da loja, sem sudo — o script pede a senha quando precisa):

```bash
curl -fsSL https://juan-desenvolvedor.github.io/sonhogelado/ponte/instalar.sh -o instalar.sh
bash instalar.sh
```

O app detecta a ponte sozinho e passa a imprimir pelo USB; no celular continua usando Bluetooth.

## PC e celular juntos (sincronização)

Com o servidor próprio (`servidor/`, Flask + SQLite) no ar, o PC e o celular veem os mesmos pedidos e o mesmo
fechamento. O PC numera `#001` e o celular `C-001`, para nunca repetir número. Sem internet, os pedidos esperam
no aparelho e vão sozinhos quando a conexão volta. Como colocar no ar: [servidor/README.md](servidor/README.md).
Depois, em cada aparelho: *Ajustes → Sincronização*.

## Como usar

1. Abra **/loja/** no **Chrome do Android** e instale com *⋮ → Adicionar à tela inicial*.
2. Toque em **🖨️ Conectar** (no topo) e escolha `BLUETOOTH PRINTER`.
3. Em **Ajustes → Cardápio**, cadastre os tamanhos, complementos e adicionais.
4. Faça um pedido de teste em **Ajustes → Impressora → Pedido de exemplo**.

Os dados ficam **só no celular** (localStorage). Use **Ajustes → Backup** de vez em quando: se passar
7 dias sem backup, o app mostra um aviso no topo com o botão **Baixar backup**. No PC, a ponte faz o backup sozinha.

## Arquitetura

```
index.html       cardápio digital do cliente (página principal)
loja/            app da loja (PWA: index.html, manifest.json, sw.js)
cardapio.json    cardápio público, publicado pelo próprio app

js/escpos.js   gerador de comandos ESC/POS (texto em Windows-1252, QR, raster, dithering)
js/pix.js      BR Code do Pix (EMV + CRC16-CCITT), normalização de chave
js/pedido.js   regras do pedido, totais, troco, vias de impressão, mensagem WhatsApp, fechamento
js/pedidoweb.js pedido do cliente: mensagem, leitura da mensagem, recálculo de preços
js/pedir.js    cardápio digital do cliente
js/publicar.js publica o cardapio.json no GitHub (API contents)
js/store.js    persistência local, numeração diária (#001…), histórico de 60 dias, backup
js/ble.js      Web Bluetooth: descoberta da característica de escrita, envio em pacotes, reconexão
js/app.js      interface (pedido, pedidos do dia, ajustes, impressora)
js/tela-cardapio.js aba Cardápio (editor e publicação)
js/ui.js       utilitários de tela; js/logo.js logo em 1 bit para a impressora
js/sync.js     sincronização com o servidor próprio (offline primeiro)
servidor/      servidor de sincronização (Flask + SQLite)
```

Os módulos de regra (`escpos`, `pix`, `pedido`, `store`) são puros e testados sem navegador.

## Testes

```bash
npm test                                   # 95 testes unitários (node --test)
python3 -m unittest discover ponte          # 10 testes da ponte USB
python3 -m http.server 8765 &
python3 tests/e2e.py                       # ponta a ponta com Bluetooth simulado (Playwright)
python3 tests/e2e_cardapio.py              # cardápio digital -> WhatsApp -> app
python3 tests/e2e_usb.py /tmp/lp0           # app imprimindo pela ponte USB real
python3 -m unittest discover servidor       # 10 testes do servidor de sincronização (precisa de flask)
python3 tests/e2e_sync.py                   # PC e celular sincronizando (servidor no ar, veja o arquivo)
```

O CRC do Pix é validado contra o exemplo oficial do manual do BR Code do Banco Central.

## Impressora

POS-5890U (firmware 58-LL): ESC/POS Epson, 384 pontos/linha (32 colunas), CodePage 16 (WPC1252),
USB + Bluetooth 3.0/4.0. Todo trabalho começa com `ESC @`, `FS .` (desliga o modo chinês) e `ESC t 16`.

## Próximos passos

- Integração oficial com a API do iFood para receber os pedidos automaticamente (pode usar o mesmo `servidor/`;
  precisa de cadastro no Portal do Desenvolvedor iFood)

Fonte: Figtree (SIL Open Font License), embutida em `fonts/` para funcionar offline.

Licença MIT.
