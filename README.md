# Sonho Gelado Açaí — App de pedidos com impressora térmica

![testes](https://github.com/Juan-Desenvolvedor/sonhogelado/actions/workflows/testes.yml/badge.svg)

PWA (app web instalável) para a **Sonho Gelado Açaí** (Juiz de Fora) registrar pedidos de delivery do
WhatsApp e do iFood e imprimir comandas e recibos numa **impressora térmica 58 mm via Bluetooth**,
direto do celular Android. Não usa servidor, loja de apps nem dependências: é HTML, CSS e JavaScript puro.

- **Cardápio para os clientes:** https://juan-desenvolvedor.github.io/sonhogelado/
- **App da loja:** https://juan-desenvolvedor.github.io/sonhogelado/loja/

## Demonstração

<p align="center"><img src="docs/demo/demonstracao.gif" alt="Cliente montando o açaí no cardápio digital" width="300"></p>

**[Vídeo de 1 minuto com narração (cliente → loja → impressora)](docs/demo/demonstracao.mp4)**

| Cardápio | Complementos | Entrega e pagamento | Pix na hora |
|---|---|---|---|
| ![Cardápio](docs/demo/1-cardapio.jpg) | ![Complementos](docs/demo/2-complementos.jpg) | ![Entrega e pagamento](docs/demo/3-entrega-e-pagamento.jpg) | ![Pedido enviado com Pix](docs/demo/4-pedido-enviado-pix.jpg) |

| O pedido chega na loja em tempo real | Comanda impressa sozinha |
|---|---|
| ![App da loja](docs/demo/5-loja-pedido-chegou.jpg) | <img src="docs/demo/6-comanda-impressa.png" alt="Comanda" width="220"> |

A loja também edita o cardápio pelo app ([print](docs/demo/7-loja-edita-cardapio.jpg)).
Telas geradas pela simulação abaixo, com cliente, telefone e chave Pix fictícios.

### Simulação sem loja nem impressora

- `python3 ferramentas/simular_demo.py`: sobe o site e a ponte USB, simula um pedido online completo
  (Firebase falso de `tests/fakes`) e salva as telas em `docs/demo/_saida/`.
- `python3 ferramentas/visualizar_comanda.py docs/demo/_saida/comanda.bin comanda`: transforma os bytes
  ESC/POS enviados à impressora em imagem (uma por via), para conferir o layout sem papel.

## Funções

- **Montar o açaí com toques:** tamanho, complementos, frutas e caldas grátis (cada um com seu limite por copo), adicionais pagos, quantidade e observação.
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
adicionais → **Salvar e publicar**. O cardápio vai para o Firebase (documento `publico/cardapio`), com a conta Google
da loja, e vale para o link dos clientes e para os outros aparelhos da loja. Se um aparelho tiver uma mudança ainda não
publicada, o app avisa e pergunta qual cardápio vale, sem apagar nada sozinho. Exige as regras de `firestore.rules`
publicadas no console do Firebase.

**Cliente que toca no link da loja** vê só "Seu pedido já foi enviado ✔" e um botão para voltar ao cardápio: o app
abre apenas no celular da loja, reconhecido automaticamente. Celular novo ou dados apagados: abrir
`/loja/?ativar=loja` uma vez. Os dados nunca saem do celular da loja.

Sem servidor. O leitor aguenta o que o WhatsApp faz com o texto (formatação removida, recuo perdido,
mensagem encaminhada). O `cardapio.json` é só o cardápio inicial, usado enquanto nada foi publicado.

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

## Como usar

1. Abra **/loja/** no **Chrome do Android** e instale com *⋮ → Adicionar à tela inicial*.
2. Toque em **🖨️ Conectar** (no topo) e escolha `BLUETOOTH PRINTER`.
3. Em **Ajustes → Cardápio**, cadastre os tamanhos, complementos e adicionais.
4. Faça um pedido de teste em **Ajustes → Impressora → Pedido de exemplo**.

Os dados ficam **só no celular** (localStorage). Use **Ajustes → Backup** de vez em quando.

## Arquitetura

```
index.html       cardápio digital do cliente (página principal)
loja/            app da loja (PWA: index.html, manifest.json, sw.js)
cardapio.json    cardápio inicial (vale até a primeira publicação)

js/escpos.js   gerador de comandos ESC/POS (texto em Windows-1252, QR, raster, dithering)
js/pix.js      BR Code do Pix (EMV + CRC16-CCITT), normalização de chave
js/pedido.js   regras do pedido, totais, troco, vias de impressão, mensagem WhatsApp, fechamento
js/pedidoweb.js pedido do cliente: mensagem, leitura da mensagem, recálculo de preços
js/pedir.js    cardápio digital do cliente
js/publicar.js cardápio publicado: comparação entre aparelhos e leitura pelo cliente
js/store.js    persistência local, numeração diária (#001…), histórico de 60 dias, backup
js/ble.js      Web Bluetooth: descoberta da característica de escrita, envio em pacotes, reconexão
js/app.js      interface
```

Os módulos de regra (`escpos`, `pix`, `pedido`, `store`) são puros e testados sem navegador.

## Testes

```bash
npm test                                   # 98 testes unitários (node --test)
python3 -m unittest discover ponte          # 10 testes da ponte USB
python3 -m http.server 8765 &
python3 tests/e2e.py                       # ponta a ponta com Bluetooth simulado (Playwright)
python3 tests/e2e_cardapio.py              # cardápio digital -> WhatsApp -> app
python3 tests/e2e_publicar.py              # publicar o cardápio -> cliente e outros aparelhos
python3 tests/e2e_usb.py /tmp/lp0           # app imprimindo pela ponte USB real
```

O CRC do Pix é validado contra o exemplo oficial do manual do BR Code do Banco Central.

## Impressora

POS-5890U (firmware 58-LL): ESC/POS Epson, 384 pontos/linha (32 colunas), CodePage 16 (WPC1252),
USB + Bluetooth 3.0/4.0. Todo trabalho começa com `ESC @`, `FS .` (desliga o modo chinês) e `ESC t 16`.

## Próximos passos

- Integração oficial com a API do iFood (backend Flask) para receber os pedidos automaticamente

Fonte: Figtree (SIL Open Font License), embutida em `fonts/` para funcionar offline.

Licença MIT.

## Pedidos online em tempo real
O cliente envia pelo cardápio e o pedido aparece no topo do app da loja na hora, com alarme que repete
até alguém responder. **Aceitar e imprimir** imprime e muda a tela do cliente de "enviado" para "recebido"
(só então aparece o código Pix); **Recusar** não imprime e avisa o cliente. A faixa **Loja aberta / Loja
fechada** no topo muda na hora o que o cliente vê. A resposta ao cliente exige as regras de `firestore.rules`. Usa Firebase (Firestore + login Google, plano gratuito). Se a nuvem
falhar, o pedido vai pelo WhatsApp como antes.
