# Térmica 58 — PWA para impressora térmica via Bluetooth

App web instalável (PWA) para controlar pelo celular Android uma impressora térmica de recibos 58 mm
(**POS-5890U / firmware 58-LL**, ESC/POS, USB + Bluetooth 3.0/4.0) usando **Web Bluetooth (BLE)**.
Não precisa de loja de apps nem de SDK nativo: é só HTML, CSS e JavaScript puro.

## Funções

- Conexão BLE com **descoberta automática** da característica de escrita (não precisa saber o UUID)
- Texto livre com alinhamento, negrito e fonte grande, com quebra automática em 32 colunas
- **Acentos do português** corretos (desliga o modo chinês e usa a CodePage 16 / Windows-1252)
- QR Code nativo (`GS ( k`) e código de barras CODE128
- Impressão de **imagem/logo** com dithering Floyd–Steinberg e prévia de como vai sair
- Testes rápidos: acentos, recibo de exemplo, régua de 32 colunas
- Envio em pacotes com fila, para não perder dados no BLE
- Funciona offline depois de aberta a primeira vez (service worker)

## Como usar

1. Publique a pasta em HTTPS. O Web Bluetooth só funciona em contexto seguro. O jeito mais fácil é o
   **GitHub Pages**: suba o repositório e ative em *Settings → Pages → Deploy from branch*.
2. No Android, abra o link no **Chrome**, com Bluetooth e localização ligados.
3. Toque em **Conectar impressora** e escolha `BLUETOOTH PRINTER` (ou o nome que aparecer).
4. Rode o teste de **Acentos** primeiro.
5. Para instalar como app, use *menu ⋮ → Adicionar à tela inicial*.

## Estrutura

```
index.html        interface
style.css         estilos (mobile first, tema escuro)
js/escpos.js      gerador de comandos ESC/POS (puro, testado)
js/modelos.js     páginas de teste e recibo de exemplo
js/ble.js         conexão Web Bluetooth, descoberta e envio em pacotes
js/app.js         liga a interface aos módulos
sw.js             cache offline
tests/            testes unitários (node --test)
```

## Testes

```bash
npm test
```

## Detalhes da impressora (autoteste)

| Item | Valor |
|---|---|
| Padrão de comandos | Epson ESC/POS |
| Largura | 384 pontos/linha (48 mm, 203 dpi) |
| Colunas | 32 (fonte A) |
| Velocidade | 70 mm/s |
| CodePage | 16 = WPC1252 |
| Interface | USB + Bluetooth 3.0 (SPP) e 4.0 (BLE) |

## Problemas comuns

- **A impressora não aparece na lista:** desfaça o pareamento dela nas configurações de Bluetooth do
  Android e tente de novo, e confira se a localização está ligada.
- **"Nenhuma característica de escrita":** no nRF Connect, conecte e veja na aba *CLIENT* o UUID do
  serviço que tem WRITE. Depois adicione esse UUID em `SERVICOS_CONHECIDOS` (`js/ble.js`).
- **Impressão cortada ou com caracteres estranhos:** em *Ajustes de envio*, diminua o tamanho do pacote
  (por exemplo, 50) ou aumente a pausa (por exemplo, 40 ms).

## Próximos passos

- Modelos de recibo salvos (localStorage) e histórico de impressões
- Receber texto pelo botão "Compartilhar" do Android (Web Share Target)
- QR Code em imagem, para impressoras sem `GS ( k`
- App nativo com SPP, para imprimir imagens mais rápido

Licença MIT.
