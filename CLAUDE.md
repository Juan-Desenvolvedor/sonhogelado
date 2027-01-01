# CLAUDE.md — Sonho Gelado Açaí (app de pedidos)

PWA em JavaScript puro (ES modules, sem build) para registrar pedidos de açaí (WhatsApp/iFood/balcão)
e imprimir via Web Bluetooth numa térmica 58 mm ESC/POS. Usuária final: dona da loja, no celular Android.

## Comandos
- Testes: `npm test` (node --test, Node 20+) e `python3 -m unittest discover ponte`
- E2E: `python3 -m http.server 8765 &`, `python3 tests/e2e.py`, `python3 tests/e2e_cardapio.py`, `python3 tests/e2e_publicar.py` `python3 tests/e2e_som.py` `python3 tests/e2e_guia.py` e `python3 tests/e2e_ifood.py` (Playwright)
- Servir local: `python3 -m http.server 8000` (Web Bluetooth exige HTTPS fora de localhost)

## Arquitetura
- `index.html` (raiz): cardápio digital do cliente. `loja/`: app da loja (PWA com manifest e sw próprios, escopo /loja/).
- Caminhos sempre relativos (o site roda em /sonhogelado/ no GitHub Pages). `pedir.html` só redireciona para a raiz.
- `js/escpos.js`: puro, sem DOM. Toda lógica de bytes fica aqui e precisa de teste em `tests/`.
- `js/ble.js`: só transporte (Bluetooth). Não monta comandos ESC/POS.
- `js/usb.js` + `ponte/ponte_impressora.py`: transporte USB no PC da loja via ponte local 127.0.0.1:9101 (mesma interface do BLE). `ponte/instalar.sh` instala serviço systemd de usuário, grupo lp, Chrome e autostart.
- `ponte/comanda_ifood.py`: comanda do Gestor do iFood -> ESC/POS (puro). A ponte só atende o Gestor em 127.0.0.1:4013 com `PONTE_IFOOD=1` (`instalar.sh --ifood`); nunca registrar no log o conteúdo do pedido. Não copiar código do iFood nem dos projetos derivados dele.
- `js/pix.js`: BR Code Pix (puro, testado contra o exemplo do Bacen).
- `js/pedido.js`: regras do pedido, vias de impressão, WhatsApp, fechamento (puro).
- Frutas e caldas grátis (`EXTRAS` em `pedido.js`): listas próprias, fora dos complementos, com limite por tamanho (1 se faltar).
- `js/store.js`: localStorage + backup; `normalizar()` valida tudo que entra.
- `js/pedidoweb.js`: mensagem do cliente + link curto #p= (base62, deflate, CRC16) e leitura dela; preços sempre recalculados.
- `js/publicar.js`: cardápio publicado (puro): montar, validar, comparar aparelhos (`decidirSincronia`) e ler por REST. A gravação fica em `nuvem.js`.
- `js/acesso.js`: portão do app da loja (só o aparelho da loja; recuperação por /loja/?ativar=loja). Não protege segredo: os dados já ficam só no aparelho.
- `js/som.js`: alarme de pedido novo. O navegador bloqueia som até o primeiro toque; a faixa `#btnSom` avisa.
- `js/modelos.js`: páginas de teste da impressora.
- `js/visual.js`: frase e fatos da abertura, e como o nome livre do tamanho vira bloco e desenho (puro). Prévia do link: `og:image` em `index.html` com endereço completo; se o site mudar de endereço, atualizar. O novo visual fica em `.visual` no fim do `style.css` (cliente e loja; `.loja` ajusta o app da loja).
- Guia "Como pedir" (`#dlgGuia`, em `pedir.js`): 3 passos no máximo; abre sozinho só na primeira visita com a loja aberta (`sonhogelado.guiavisto` no localStorage) e depois pelo botão do topo. Os testes do cliente marcam como visto antes de abrir a página.
- `js/app.js`: só a ligação com a interface.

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
- O service worker só intercepta GET do próprio site (nunca o Firebase).

## Pedidos online (Firebase)
- `js/firebase-config.js` (config pública) + `js/nuvem.js` (SDK por CDN, carregado sob demanda).
- Cliente grava em `pedidos` (status "novo"); o app da loja, logado com `EMAIL_LOJA` (Google), ouve em
  tempo real e mostra em `#chegando` com alarme repetido. Só depois do toque em Aceitar ele reivindica por
  transação (sem impressão dupla), recalcula preços, salva e imprime. Recusar não salva nem imprime.
- `situacao/{id do pedido}` = `{status: recebido|recusado, em}`, sem dados do cliente: a loja grava, o cliente lê
  só a do pedido dele. Gravada à parte: se falhar, o pedido segue. Nunca dizer "recebido" sem essa resposta.
- Abrir/fechar a loja: `gravarAberto` muda só `loja.aberto` no cardápio publicado, sem levar edições não publicadas.
- Cardápio publicado: documento `publico/cardapio` (`json` em texto). A loja grava logada; cliente e outros aparelhos leem.
  `cardapio.json` só vale enquanto nada foi publicado. Mudança não publicada de um aparelho nunca é apagada sozinha.
- Segurança: `firestore.rules` (colar no console). Sem `EMAIL_LOJA` o cardápio volta ao WhatsApp.
- Teste: `tests/e2e_online.py` com SDK falso em `tests/fakes/` (localStorage + BroadcastChannel).
