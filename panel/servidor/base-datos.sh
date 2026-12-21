#!/usr/bin/env bash
# Crea en TU servidor la base de datos PostgreSQL del bot Chu y muestra la DATABASE_URL
# que va en Railway. No toca otras bases de datos ni otras apps.
# Se puede ejecutar varias veces: siempre muestra la misma clave.
#   bash base-datos.sh        (como root)
set -euo pipefail

DB=salma_ventas
DB_USER=salma
IP_PUBLICA="${IP_PUBLICA:-207.180.243.127}"
CLAVES=/etc/salma-db.env

[ "$(id -u)" = 0 ] || { echo "Ejecuta como root (sudo bash base-datos.sh)"; exit 1; }
paso() { echo -e "\n\033[1;35m▸ $*\033[0m"; }
export DEBIAN_FRONTEND=noninteractive

paso "1/4 PostgreSQL"
if ! command -v pg_lsclusters >/dev/null || ! pg_lsclusters -h 2>/dev/null | grep -q .; then
  # Si otra app (p. ej. un Postgres en Docker) ya usa el 5432, esta base va en el 5433
  OCUPADO=$( (ss -Hltn 'sport = :5432' 2>/dev/null || true) | wc -l)
  apt-get update -q && apt-get install -y -q postgresql
  if [ "$OCUPADO" -gt 0 ]; then
    VER=$(pg_lsclusters -h | awk 'NR==1{print $1}')
    echo "El 5432 ya lo usa otra app: esta base usará el 5433"
    pg_conftool "$VER" main set port 5433
  fi
fi
systemctl enable --now postgresql >/dev/null 2>&1 || true
PG_PORT=$(pg_lsclusters -h | awk 'NR==1{print $3}')
psql_root() { (cd /tmp && runuser -u postgres -- psql -p "$PG_PORT" -v ON_ERROR_STOP=1 -qtAX "$@"); }
echo "PostgreSQL $(pg_lsclusters -h | awk 'NR==1{print $1}') en el puerto $PG_PORT"

paso "2/4 Base $DB y usuario $DB_USER"
if [ -f "$CLAVES" ]; then . "$CLAVES"
elif [ -f /etc/salma-panel.env ] && grep -q '^DB_PASS=' /etc/salma-panel.env; then
  DB_PASS=$(grep '^DB_PASS=' /etc/salma-panel.env | cut -d= -f2-)
else DB_PASS=$(openssl rand -hex 24); fi
umask 077; echo "DB_PASS=$DB_PASS" > "$CLAVES"

[ "$(psql_root -c "select 1 from pg_roles where rolname = '$DB_USER'")" = 1 ] \
  || psql_root -c "create role $DB_USER login"
psql_root -c "set password_encryption = 'scram-sha-256'" -c "alter role $DB_USER login password '$DB_PASS'"
[ "$(psql_root -c "select 1 from pg_database where datname = '$DB'")" = 1 ] \
  || psql_root -c "create database $DB owner $DB_USER"
echo "Listo (la clave queda guardada en $CLAVES)"

paso "3/4 Permitir que Railway se conecte (solo con SSL y clave, solo a esta base)"
HBA=$(psql_root -c "show hba_file")
REGLA="hostssl $DB $DB_USER 0.0.0.0/0 scram-sha-256"
grep -qF "$REGLA" "$HBA" || echo "$REGLA" >> "$HBA"
psql_root -c "alter system set password_encryption = 'scram-sha-256'"
psql_root -c "select pg_reload_conf()" >/dev/null   # aplica la regla sin cortar a otras apps
# Solo si PostgreSQL no escucha aún por internet hace falta reiniciarlo (2-3 segundos)
if [ "$(psql_root -c "show listen_addresses")" != "*" ]; then
  psql_root -c "alter system set listen_addresses = '*'"
  echo "Reiniciando PostgreSQL (2-3 segundos) para que escuche conexiones de Railway…"
  systemctl restart postgresql 2>/dev/null || pg_ctlcluster $(pg_lsclusters -h | awk 'NR==1{print $1" "$2}') restart
  sleep 2
fi
[ "$(psql_root -c "show ssl")" = on ] || echo "⚠️  SSL apagado: pon ssl = on en postgresql.conf o Railway no podrá entrar"
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow "$PG_PORT"/tcp >/dev/null && echo "Puerto $PG_PORT abierto en ufw"
fi

paso "4/4 Comprobación"
PGPASSWORD="$DB_PASS" psql "host=127.0.0.1 port=$PG_PORT dbname=$DB user=$DB_USER sslmode=require" -qtAc "select 'Conexión con SSL OK'"
echo "Bases que hay en este PostgreSQL:"
psql_root -c "select '  - ' || datname from pg_database where not datistemplate order by 1"

cat <<FIN

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 Copia estas 2 variables en Railway → perfumeria-bot → Variables:

   DATABASE_URL = postgres://$DB_USER:$DB_PASS@$IP_PUBLICA:$PG_PORT/$DB
   PGSSL        = true

 (No borres SUPABASE_URL ni SUPABASE_KEY todavía: el bot los usa para
  copiar tus datos a este servidor la primera vez.)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
FIN
