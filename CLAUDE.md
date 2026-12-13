# CLAUDE.md — Sonho Gelado Açaí (app de pedidos)

PWA em JavaScript puro (ES modules, sem build) para registrar pedidos de açaí (WhatsApp/iFood/balcão)
e imprimir via Web Bluetooth numa térmica 58 mm ESC/POS. Usuária final: dona da loja, no celular Android.

## Comandos
- Testes: `npm test` (node --test, Node 20+), `python3 -m unittest discover ponte` e `python3 -m unittest discover servidor` (flask)
- E2E: `python3 -m http.server 8765 &`, `python3 tests/e2e.py` e `python3 tests/e2e_cardapio.py` (Playwright).
  Rode-os com a ponte desligada: se ela responder em 127.0.0.1:9101 o app usa USB e o teste de Bluetooth falha.
- E2E da sincronização: servidor no ar (comando no topo de `tests/e2e_sync.py`) e `python3 tests/e2e_sync.py`.
- CI (`.github/workflows/testes.yml`): unitários, ponte, servidor e os quatro E2E.
- Servir local: `python3 -m http.server 8000` (Web Bluetooth exige HTTPS fora de localhost)

## Arquitetura
- `index.html` (raiz): cardápio digital do cliente. `loja/`: app da loja (PWA com manifest e sw próprios, escopo /loja/).
- Caminhos sempre relativos (o site roda em /sonhogelado/ no GitHub Pages). `pedir.html` só redireciona para a raiz.
- `js/escpos.js`: puro, sem DOM. Toda lógica de bytes fica aqui e precisa de teste em `tests/`.
- `js/ble.js`: só transporte (Bluetooth). Não monta comandos ESC/POS.
- `js/usb.js` + `ponte/ponte_impressora.py`: transporte USB no PC da loja via ponte local 127.0.0.1:9101 (mesma interface do BLE). `ponte/instalar.sh` instala serviço systemd de usuário, grupo lp, Chrome e autostart.
- `js/pix.js`: BR Code Pix (puro, testado contra o exemplo do Bacen).
- `js/pedido.js`: regras do pedido, vias de impressão, WhatsApp, fechamento (puro).
- `js/store.js`: localStorage + backup; `normalizar()`/`normalizarPedido()` validam tudo que entra (pedido estragado é descartado, campo estragado é consertado). Guarda `ultimoBackup` para o lembrete de 7 dias.
- `js/pedidoweb.js`: mensagem do cliente + link curto #p= (base62, deflate, CRC16) e leitura dela; preços sempre recalculados.
- `js/publicar.js`: grava cardapio.json via API do GitHub. Token só em localStorage próprio, nunca no backup nem na tela.
- `js/acesso.js`: portão do app da loja (só o aparelho da loja; recuperação por /loja/?ativar=loja). Não protege segredo: os dados já ficam só no aparelho.
- `js/modelos.js`: páginas de teste da impressora.
- `js/app.js`: só a ligação com a interface (pedido, pedidos do dia, ajustes, impressora).
- `js/ui.js`: utilitários de tela (`$`, `h`, `toast`, `log`, `segmento`, `copiar`). `js/logo.js`: logo em 1 bit.
- `js/sync.js` + `servidor/servidor.py`: sincronização PC↔celular (Flask + SQLite, offline primeiro).
  Vale o `atualizadoEm` mais recente; `sincronizadoEm` marca a versão que já foi ao servidor.
  Série do número: "" no caixa (#001), "C" no celular (C-001); use sempre `numeroDoPedido(p)`.
  Endereço e código do servidor ficam só no aparelho (`sonhogelado.sincronizacao`), nunca no backup.
- `js/tela-cardapio.js`: aba Cardápio (editor + publicar). Nova tela grande = novo `tela-*.js` com `iniciar…()`.

## Regras da impressora
- Todo trabalho começa com `EscPos().init()`: ESC @, FS . (desliga GB18030) e ESC t 16 (WPC1252).
- O texto vai em Windows-1252, nunca em UTF-8.
- Largura de 384 pontos e 32 colunas na fonte A. Imagens são enviadas em faixas de até 255 linhas.
- O BLE envia em pacotes (padrão 100 bytes, 20 ms de pausa), configuráveis pela interface.

## Convenções
- Código e mensagens em português; nada de `innerHTML` com dados externos (use `textContent`).
- Ao adicionar um arquivo novo, inclua-o na lista `ARQUIVOS` de `loja/sw.js` e incremente `VERSAO`.
- Interface pensada para uso rápido: botões grandes (≥ 44 px), poucas telas, nada de jargão.
- Valores em reais como número; sempre arredondar em centavos (`arred`).
- O service worker só intercepta GET do próprio site (nunca a API do GitHub).
