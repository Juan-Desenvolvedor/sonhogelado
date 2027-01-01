# Sonho Gelado Açaí — App de pedidos com impressora térmica

![testes](https://github.com/Juan-Desenvolvedor/sonhogelado/actions/workflows/testes.yml/badge.svg)

PWA (app web instalável) para a **Sonho Gelado Açaí** (Juiz de Fora) registrar pedidos de delivery do
WhatsApp e do iFood e imprimir comandas e recibos numa **impressora térmica 58 mm via Bluetooth**,
direto do celular Android ou pelo USB do PC da loja. É HTML, CSS e JavaScript puro, sem loja de apps e sem
servidor próprio: os pedidos online e o cardápio publicado passam pelo Firebase, do Google.

- **Cardápio para os clientes:** https://juan-desenvolvedor.github.io/sonhogelado/
- **App da loja:** https://juan-desenvolvedor.github.io/sonhogelado/loja/

## Demonstração

<p align="center"><a href="https://juan-desenvolvedor.github.io/sonhogelado/docs/demo/demonstracao.mp4"><img src="icons/link-whatsapp.jpg" alt="Assistir à demonstração do app" width="480"></a></p>

**[Vídeo de 24 segundos: do pedido do cliente à comanda impressa](https://juan-desenvolvedor.github.io/sonhogelado/docs/demo/demonstracao.mp4)**, com dados fictícios.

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
- **App da loja offline:** depois da primeira abertura, registra e imprime pedidos sem internet. Os pedidos online precisam de conexão.

## Pedidos online em tempo real

**Link para os clientes:** https://juan-desenvolvedor.github.io/sonhogelado/

Na primeira visita com a loja aberta, um guia de 3 passos ensina a pedir. Ele fecha em **Pular** e volta pelo botão **Como pedir**, no topo.

1. O cliente monta o açaí, informa os dados e toca em **Enviar pedido**. A tela mostra **Pedido enviado**.
2. O pedido aparece no topo do app da loja na hora, com alarme que repete até alguém responder.
3. **Aceitar e imprimir** recalcula os preços pelo cardápio da loja, salva, imprime e muda a tela do cliente para
   **Pedido recebido**. Só então aparece o código Pix. **Recusar** não imprime e avisa o cliente.

A faixa **Loja aberta / Loja fechada** no topo do app muda na hora o que o cliente vê. Usa Firebase (Firestore e login
Google) e exige as regras de `firestore.rules` publicadas no console.

### Se o Firebase falhar: pedido pelo WhatsApp

O WhatsApp do cliente abre com o pedido escrito para o número da loja. A loja traz o pedido para o app de dois jeitos:

- segura a mensagem → **Compartilhar** → **Sonho Gelado** (com o app instalado), ou
- copia a mensagem e usa **Colar pedido do WhatsApp**.

O leitor aguenta o que o WhatsApp faz com o texto (formatação removida, recuo perdido, mensagem encaminhada), e o
valor escrito na mensagem é ignorado: os preços são sempre recalculados.

## Cardápio e acesso

**Editar o cardápio pelo app:** aba **Cardápio** → loja aberta/fechada, aviso, taxa, tamanhos, complementos e
adicionais → **Salvar e publicar**. O cardápio vai para o Firebase (documento `publico/cardapio`), com a conta Google
da loja, e vale para o link dos clientes e para os outros aparelhos da loja. Se um aparelho tiver uma mudança ainda não
publicada, o app avisa e pergunta qual cardápio vale, sem apagar nada sozinho. Exige as regras de `firestore.rules`
publicadas no console do Firebase.

**Cliente que toca no link da loja** vê só "Seu pedido já foi enviado ✔" e um botão para voltar ao cardápio: o app
abre apenas no celular da loja, reconhecido automaticamente. Celular novo ou dados apagados: abrir
`/loja/?ativar=loja` uma vez.

O `cardapio.json` é só o cardápio inicial, usado enquanto nada foi publicado.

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

### Impressão automática do iFood (opcional, vem desligada)

A ponte também pode receber a comanda do Gestor de Pedidos do iFood aberto no Chrome do PC da loja.
Ela não entra na conta do iFood, não aceita nem cancela pedidos e não guarda o conteúdo deles.
Não é uma integração oficial: confira os termos do iFood e tenha o sim da dona da conta antes de ligar.

```bash
bash instalar.sh --ifood       # liga
bash instalar.sh --sem-ifood   # desliga
```

No Gestor, nas configurações de impressão: impressora **Impressora da loja**, fabricante **Epson**, **32 colunas**
e impressão automática ligada. Se o Chrome pedir acesso à rede local, toque em **Permitir**.
Deixe o Gestor aberto em uma aba só, para não imprimir em dobro.
Se a impressora estiver desligada ou sem papel, a comanda espera até 10 minutos e sai com o aviso "IMPRESSA COM ATRASO".

## Como usar

1. Abra **/loja/** no **Chrome do Android** e instale com *⋮ → Adicionar à tela inicial*.
2. Toque em **🖨️ Conectar** (no topo) e escolha `BLUETOOTH PRINTER`.
3. Em **Ajustes**, entre com a conta Google da loja para receber os pedidos online.
4. Na aba **Cardápio**, confira tamanhos, complementos, frutas, caldas e adicionais.
5. Faça um pedido de teste em **Ajustes → Impressora → Pedido de exemplo**.

## Onde ficam os dados

- **No aparelho da loja:** histórico de pedidos, caixa e ajustes (localStorage). Use **Ajustes → Backup** de vez em quando.
- **No Firebase:** cada pedido online, com nome, telefone, endereço e itens. Pelas regras, só a conta Google da loja lê.
  O cardápio publicado e a resposta "recebido" ou "recusado" têm leitura pública, sem dados do cliente.
- **No PC da loja:** backup diário dos pedidos em `~/Backups-Loja`, por 60 dias.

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
js/nuvem.js    pedidos online e gravação do cardápio (Firebase)
js/som.js      alarme de pedido novo
js/visual.js   abertura e desenho dos tamanhos
js/usb.js      impressão pela ponte USB do PC
js/acesso.js   app da loja só abre no aparelho da loja
js/ble.js      Web Bluetooth: descoberta da característica de escrita, envio em pacotes, reconexão
js/app.js      interface
```

Os módulos de regra (`escpos`, `pix`, `pedido`, `store`) são puros e testados sem navegador.

## Testes

```bash
npm test                                   # 106 testes unitários (node --test)
python3 -m unittest discover ponte          # 32 testes da ponte USB e da comanda do iFood
python3 -m http.server 8765 &
python3 tests/e2e.py                       # ponta a ponta com Bluetooth simulado (Playwright)
python3 tests/e2e_cardapio.py              # cardápio digital -> WhatsApp -> app
python3 tests/e2e_guia.py                  # guia "Como pedir" do cliente
python3 tests/e2e_publicar.py              # publicar o cardápio -> cliente e outros aparelhos
python3 tests/e2e_online.py                # pedido online: aceitar, recusar, loja aberta/fechada
python3 tests/e2e_som.py                   # alarme de pedido novo
python3 tests/e2e_atualizacao.py           # app da loja abre na versão nova
python3 tests/e2e_usb.py /tmp/lp0           # app imprimindo pela ponte USB real (precisa da ponte ligada, como e2e_online)
python3 tests/e2e_ifood.py                 # Gestor do iFood simulado imprimindo pela ponte
```

O CRC do Pix é validado contra o exemplo oficial do manual do BR Code do Banco Central.

## Impressora

POS-5890U (firmware 58-LL): ESC/POS Epson, 384 pontos/linha (32 colunas), CodePage 16 (WPC1252),
USB + Bluetooth 3.0/4.0. Todo trabalho começa com `ESC @`, `FS .` (desliga o modo chinês) e `ESC t 16`.

## Próximos passos

- Integração oficial com a API do iFood (backend Flask) para receber os pedidos automaticamente

Fonte: Figtree (SIL Open Font License), embutida em `fonts/` para funcionar offline.

© 2026 Juan Pablo Neves · JPN Tecnologia. Todos os direitos reservados.
