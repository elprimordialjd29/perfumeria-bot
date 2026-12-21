#!/usr/bin/env bash
# Instala en el servidor (Ubuntu/Debian) la base de datos del bot y el panel web.
# No toca las bases de datos ni las apps que ya existan: solo crea las suyas.
#
# Uso (como root):
#   curl -fsSL https://raw.githubusercontent.com/elprimordialjd29/perfumeria-bot/main/panel/servidor/instalar.sh -o instalar.sh
#   sudo PANEL_PASSWORD='una-clave-para-entrar' META_MENSUAL=10000000 bash instalar.sh
#
# Se puede volver a ejecutar sin problema: actualiza el código y reinicia el panel.
set -euo pipefail

RAMA="${RAMA:-main}"
REPO="${REPO:-https://github.com/elprimordialjd29/perfumeria-bot.git}"
DIR=/opt/salma-bot
ENV_FILE=/etc/salma-panel.env
DB=salma_ventas
DB_USER=salma
PUERTO_PANEL="${PUERTO_PANEL:-3100}"
META_MENSUAL="${META_MENSUAL:-10000000}"

[ "$(id -u)" = 0 ] || { echo "Ejecuta como root (sudo)."; exit 1; }
[ -n "${PANEL_PASSWORD:-}" ] || { echo "Falta PANEL_PASSWORD='la clave para entrar al panel'"; exit 1; }

paso() { echo -e "\n\033[1;35m▸ $*\033[0m"; }

# ── 1. Paquetes ──────────────────────────────────────────────────────
paso "Revisando paquetes"
export DEBIAN_FRONTEND=noninteractive
command -v git  >/dev/null || { apt-get update -q; apt-get install -y -q git; }
if ! pg_lsclusters -h 2>/dev/null | grep -q .; then
  # Si otro proyecto (p. ej. un Postgres en Docker) ya usa el 5432, este va en el 5433.
  OCUPADO=$( (ss -Hltn 'sport = :5432' 2>/dev/null || true) | wc -l)
  apt-get update -q; apt-get install -y -q postgresql
  if [ "$OCUPADO" -gt 0 ]; then
    VER=$(pg_lsclusters -h | awk 'NR==1{print $1}')
    echo "El puerto 5432 ya está en uso por otra app: esta base de datos usará el 5433"
    pg_conftool "$VER" main set port 5433
    systemctl restart postgresql
  fi
fi
NODE_MAYOR=$(node -v 2>/dev/null | sed 's/^v\([0-9]*\).*/\1/' || echo 0)
if [ "${NODE_MAYOR:-0}" -lt 18 ]; then
  echo "Instalando Node.js 20 (el panel necesita 18 o más)"
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y -q nodejs
fi

# ── 2. Base de datos ─────────────────────────────────────────────────
paso "Base de datos $DB"
systemctl enable --now postgresql >/dev/null
PG_PORT=$(pg_lsclusters -h | awk 'NR==1{print $3}')
psql_root() { sudo -u postgres psql -p "$PG_PORT" -v ON_ERROR_STOP=1 -qtAX "$@"; }

if [ -f "$ENV_FILE" ] && grep -q '^DB_PASS=' "$ENV_FILE"; then
  DB_PASS=$(grep '^DB_PASS=' "$ENV_FILE" | cut -d= -f2-)
else
  DB_PASS=$(openssl rand -hex 24)
fi

if [ "$(psql_root -c "select 1 from pg_roles where rolname='$DB_USER'")" != 1 ]; then
  psql_root -c "create role $DB_USER login password '$DB_PASS'"
else
  psql_root -c "alter role $DB_USER password '$DB_PASS'"
fi
[ "$(psql_root -c "select 1 from pg_database where datname='$DB'")" = 1 ] || psql_root -c "create database $DB owner $DB_USER"

# Aceptar conexiones de Railway (por internet) solo con SSL y clave, solo a esta base.
HBA=$(psql_root -c "show hba_file")
REGLA="hostssl $DB $DB_USER 0.0.0.0/0 scram-sha-256"
grep -qF "$REGLA" "$HBA" || { echo "$REGLA" >> "$HBA"; echo "Regla agregada a $HBA"; }
psql_root -c "alter system set listen_addresses = '*'"
psql_root -c "alter system set password_encryption = 'scram-sha-256'"
psql_root -c "alter role $DB_USER password '$DB_PASS'"   # se guarda con scram
if [ "$(psql_root -c 'show ssl')" != on ]; then
  echo "⚠️  PostgreSQL no tiene SSL activado. En Debian/Ubuntu viene activado por defecto;"
  echo "   revisa ssl = on en postgresql.conf, si no Railway no podrá conectar."
fi
systemctl restart postgresql

# ── 3. Código del panel ──────────────────────────────────────────────
paso "Código en $DIR (rama $RAMA)"
id salma >/dev/null 2>&1 || useradd --system --home "$DIR" --shell /usr/sbin/nologin salma
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch -q origin "$RAMA" && git -C "$DIR" checkout -q -B "$RAMA" FETCH_HEAD
else
  git clone -q --branch "$RAMA" "$REPO" "$DIR"
fi
(cd "$DIR/panel" && npm ci --omit=dev --no-audit --no-fund -q)
chown -R salma:salma "$DIR"

# ── 4. Configuración y servicio ─────────────────────────────────────
paso "Servicio salma-panel (puerto $PUERTO_PANEL)"
PANEL_SECRET=$( [ -f "$ENV_FILE" ] && grep '^PANEL_SECRET=' "$ENV_FILE" | cut -d= -f2- || true )
PANEL_SECRET=${PANEL_SECRET:-$(openssl rand -hex 32)}
umask 077
cat > "$ENV_FILE" <<EOF
DB_PASS=$DB_PASS
DATABASE_URL=postgres://$DB_USER:$DB_PASS@127.0.0.1:$PG_PORT/$DB
PANEL_PASSWORD=$PANEL_PASSWORD
PANEL_SECRET=$PANEL_SECRET
META_MENSUAL=$META_MENSUAL
PORT=$PUERTO_PANEL
TZ=America/Bogota
EOF
umask 022

cat > /etc/systemd/system/salma-panel.service <<EOF
[Unit]
Description=Panel de ventas SALMA PERFUM
After=network.target postgresql.service

[Service]
User=salma
WorkingDirectory=$DIR/panel
EnvironmentFile=$ENV_FILE
ExecStart=$(command -v node) server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable salma-panel >/dev/null
systemctl restart salma-panel

# ── 5. Firewall ──────────────────────────────────────────────────────
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  paso "Abriendo puertos en ufw"
  ufw allow "$PG_PORT"/tcp >/dev/null
  ufw allow "$PUERTO_PANEL"/tcp >/dev/null
fi

sleep 2
IP=$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
systemctl is-active --quiet salma-panel && ESTADO="✅ funcionando" || ESTADO="❌ no arrancó (journalctl -u salma-panel -n 50)"

cat <<EOF

════════════════════════════════════════════════════════════════════
  Panel: http://$IP:$PUERTO_PANEL   $ESTADO
  Clave para entrar: la que pusiste en PANEL_PASSWORD

  Ahora en Railway → bot → Variables, agrega estas dos:

    DATABASE_URL=postgres://$DB_USER:$DB_PASS@$IP:$PG_PORT/$DB
    PGSSL=true

  En 3 minutos el bot empieza a guardar el histórico; en Telegram
  escribe /historico para ver cómo va.

  Si tu proveedor (Contabo, etc.) tiene firewall propio, abre ahí
  también los puertos $PG_PORT y $PUERTO_PANEL.
════════════════════════════════════════════════════════════════════
EOF
