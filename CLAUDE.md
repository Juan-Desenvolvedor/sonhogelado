# CLAUDE.md — Térmica 58 PWA

PWA em JavaScript puro (ES modules, sem build) para imprimir via Web Bluetooth numa térmica 58 mm ESC/POS.

## Comandos
- Testes: `npm test` (node --test, Node 20+)
- Servir local: `python3 -m http.server 8000` (Web Bluetooth exige HTTPS fora de localhost)

## Arquitetura
- `js/escpos.js`: puro, sem DOM. Toda lógica de bytes fica aqui e precisa de teste em `tests/`.
- `js/ble.js`: só transporte (Bluetooth). Não monta comandos ESC/POS.
- `js/modelos.js`: layouts de impressão, usando o builder `EscPos`.
- `js/app.js`: só a ligação com a interface.

## Regras da impressora
- Todo trabalho começa com `EscPos().init()`: ESC @, FS . (desliga GB18030) e ESC t 16 (WPC1252).
- O texto vai em Windows-1252, nunca em UTF-8.
- Largura de 384 pontos e 32 colunas na fonte A. Imagens são enviadas em faixas de até 255 linhas.
- O BLE envia em pacotes (padrão 100 bytes, 20 ms de pausa), configuráveis pela interface.

## Convenções
- Código e mensagens em português; nada de `innerHTML` com dados externos (use `textContent`).
- Ao adicionar um arquivo novo, inclua-o na lista `ARQUIVOS` do `sw.js` e incremente `VERSAO`.
