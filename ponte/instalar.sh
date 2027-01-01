#!/usr/bin/env bash
# Instalador do PC da loja — Sonho Gelado Açaí
# Uso (no terminal do PC da loja, logado como o usuário que vai usar o sistema):
#   curl -fsSL https://juan-desenvolvedor.github.io/sonhogelado/ponte/instalar.sh -o instalar.sh
#   bash instalar.sh
#
# O que faz:
#   1. instala a ponte de impressão USB como serviço do usuário (inicia sozinha no login)
#   2. dá permissão de acesso à impressora USB (grupo lp)
#   3. instala o Google Chrome, se faltar
#   4. abre o app da loja, o WhatsApp Web e o Gestor do iFood ao ligar o PC
#   5. mantém a tela sempre ligada (sem bloqueio/suspensão)
#   6. testa a ponte no final
# Opcional: "bash instalar.sh --ifood" liga a impressão automática do Gestor do iFood;
# "bash instalar.sh --sem-ifood" desliga. Sem opção, mantém como estava (de fábrica: desligada).
# Pode rodar de novo quantas vezes quiser (atualiza tudo).
set -euo pipefail

SITE="https://juan-desenvolvedor.github.io/sonhogelado"
APP_URL="$SITE/loja/?ativar=loja"
PASTA="$HOME/.local/share/sonhogelado"
SERVICO="$HOME/.config/systemd/user/ponte-impressora.service"
AUTOSTART="$HOME/.config/autostart"

verde() { printf '\033[32m%s\033[0m\n' "$*"; }
amarelo() { printf '\033[33m%s\033[0m\n' "$*"; }
vermelho() { printf '\033[31m%s\033[0m\n' "$*"; }
passo() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

if [ "$(id -u)" -eq 0 ]; then
  vermelho "Rode como o usuário normal (sem sudo). O script pede a senha quando precisar."
  exit 1
fi
case "${1:-}" in
  --ifood) IFOOD=1 ;;
  --sem-ifood) IFOOD=0 ;;
  "") if grep -qs '^Environment=PONTE_IFOOD=1$' "$SERVICO"; then IFOOD=1; else IFOOD=0; fi ;;
  *) vermelho "Opção desconhecida: $1 (use --ifood ou --sem-ifood)"; exit 1 ;;
esac
command -v python3 >/dev/null || { vermelho "python3 não encontrado. Instale com: sudo apt install python3"; exit 1; }

passo "1/6 Ponte de impressão USB"
mkdir -p "$PASTA" "$(dirname "$SERVICO")"
curl -fsSL "$SITE/ponte/ponte_impressora.py" -o "$PASTA/ponte_impressora.py.novo"
curl -fsSL "$SITE/ponte/comanda_ifood.py" -o "$PASTA/comanda_ifood.py.novo"
python3 -m py_compile "$PASTA/ponte_impressora.py.novo" "$PASTA/comanda_ifood.py.novo"
mv "$PASTA/comanda_ifood.py.novo" "$PASTA/comanda_ifood.py"
mv "$PASTA/ponte_impressora.py.novo" "$PASTA/ponte_impressora.py"
cat > "$SERVICO" <<EOF
[Unit]
Description=Ponte de impressão USB — Sonho Gelado Açaí
After=default.target

[Service]
Environment=PONTE_IFOOD=$IFOOD
ExecStart=/usr/bin/python3 $PASTA/ponte_impressora.py
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable ponte-impressora.service >/dev/null
systemctl --user restart ponte-impressora.service
verde "Ponte instalada e iniciada."
[ "$IFOOD" = 1 ] && verde "Impressão do iFood: LIGADA." || echo "Impressão do iFood: desligada."

passo "2/6 Permissão na impressora USB (vai pedir a sua senha)"
if id -nG "$USER" | grep -qw lp; then
  verde "O usuário já está no grupo lp."
  PRECISA_REINICIAR=0
else
  sudo usermod -aG lp "$USER"
  verde "Permissão dada. Vale depois de reiniciar o PC."
  PRECISA_REINICIAR=1
fi

passo "3/6 Google Chrome"
if command -v google-chrome >/dev/null; then
  verde "Chrome já instalado."
  CHROME=google-chrome
else
  if ! sudo apt-get check >/dev/null 2>&1; then
    vermelho "O sistema tem uma atualização pela metade e o apt não instala nada até resolver."
    echo "Rode estes comandos e depois rode 'bash instalar.sh' de novo:"
    echo "  sudo apt --fix-broken install -y"
    echo "  sudo apt update && sudo apt full-upgrade -y"
    exit 1
  fi
  amarelo "Instalando o Google Chrome (site oficial do Google)…"
  TMPDEB="$(mktemp --suffix=.deb)"
  curl -fsSL https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -o "$TMPDEB"
  sudo apt-get install -y "$TMPDEB"
  rm -f "$TMPDEB"
  CHROME=google-chrome
  verde "Chrome instalado."
fi

passo "4/6 Abrir o sistema ao ligar o PC"
mkdir -p "$AUTOSTART"
cat > "$AUTOSTART/sonhogelado-loja.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Sonho Gelado — Pedidos
Comment=App de pedidos da loja
Exec=$CHROME --autoplay-policy=no-user-gesture-required --app=$APP_URL
X-GNOME-Autostart-Delay=8
EOF
cat > "$AUTOSTART/sonhogelado-atendimento.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Sonho Gelado — WhatsApp e iFood
Comment=WhatsApp Web e Gestor de Pedidos do iFood
Exec=$CHROME https://web.whatsapp.com https://gestordepedidos.ifood.com.br
X-GNOME-Autostart-Delay=12
EOF
# atalho na área de trabalho / menu
mkdir -p "$HOME/.local/share/applications"
cp "$AUTOSTART/sonhogelado-loja.desktop" "$HOME/.local/share/applications/"
verde "App, WhatsApp Web e iFood vão abrir sozinhos ao ligar."

passo "5/6 Tela sempre ligada"
if command -v xfconf-query >/dev/null; then
  xfconf-query -c xfce4-power-manager -p /xfce4-power-manager/dpms-enabled -n -t bool -s false 2>/dev/null || true
  xfconf-query -c xfce4-power-manager -p /xfce4-power-manager/blank-on-ac -n -t int -s 0 2>/dev/null || true
  xfconf-query -c xfce4-power-manager -p /xfce4-power-manager/inactivity-on-ac -n -t int -s 0 2>/dev/null || true
  xfconf-query -c xfce4-screensaver -p /saver/enabled -n -t bool -s false 2>/dev/null || true
  xfconf-query -c xfce4-screensaver -p /lock/enabled -n -t bool -s false 2>/dev/null || true
  verde "Tela sem bloqueio e sem desligar (XFCE)."
elif command -v gsettings >/dev/null; then
  gsettings set org.cinnamon.desktop.session idle-delay 0 2>/dev/null || true
  gsettings set org.cinnamon.desktop.screensaver lock-enabled false 2>/dev/null || true
  gsettings set org.cinnamon.settings-daemon.plugins.power sleep-display-ac 0 2>/dev/null || true
  verde "Tela sem bloqueio e sem desligar (Cinnamon)."
else
  amarelo "Não reconheci o ambiente gráfico: desligue o bloqueio de tela nas configurações."
fi

passo "6/6 Teste da ponte"
sleep 1
if STATUS="$(curl -fsS http://127.0.0.1:9101/status)"; then
  verde "Ponte respondendo: $STATUS"
  if echo "$STATUS" | grep -q '"impressora": true'; then
    verde "Impressora USB encontrada."
  else
    amarelo "Impressora ainda não encontrada (normal se ela não estiver ligada no USB agora)."
  fi
  if [ "$IFOOD" = 1 ]; then
    if curl -fsS http://127.0.0.1:4013/printers >/dev/null; then
      verde "Parte do iFood respondendo."
    else
      vermelho "A parte do iFood não respondeu. Veja: journalctl --user -u ponte-impressora -n 50"
    fi
  fi
else
  vermelho "A ponte não respondeu. Veja o log com: journalctl --user -u ponte-impressora -n 50"
  exit 1
fi

echo
verde "Instalação concluída."
if [ "${PRECISA_REINICIAR:-0}" = 1 ]; then
  amarelo "REINICIE o PC para a permissão da impressora valer."
fi
echo "Na primeira vez que o app abrir, se o Chrome perguntar sobre acessar dispositivos da rede local, toque em PERMITIR."
