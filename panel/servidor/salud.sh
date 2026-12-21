#!/usr/bin/env bash
# Monitor del servidor para la pestaña «Estado» de la página (y los avisos de Chu).
# Cada minuto guarda CPU, RAM, disco, carga y el estado de los contenedores Docker en la
# base salma_ventas (tabla salud_muestras). SOLO LEE: no toca ninguna otra app ni base.
#
#   curl -fsSL https://<dirección-de-Chu>/instalar/salud.sh | sudo bash
#
# Se puede volver a ejecutar. Para quitarlo:  sudo bash salud.sh quitar
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Ejecuta como root (sudo)."; exit 1; }
paso() { echo -e "\n\033[1;35m▸ $*\033[0m"; }

if [ "${1:-}" = quitar ]; then
  systemctl disable --now salma-salud.timer 2>/dev/null || true
  rm -f /etc/systemd/system/salma-salud.timer /etc/systemd/system/salma-salud.service /usr/local/bin/salma-salud /etc/salma-salud.env
  systemctl daemon-reload
  echo "Monitor quitado."
  exit 0
fi

paso "1/3 Datos de la base salma_ventas"
DB_PASS=""
if [ -f /etc/salma-db.env ]; then DB_PASS=$(grep '^DB_PASS=' /etc/salma-db.env | cut -d= -f2-); fi
if [ -z "$DB_PASS" ] && [ -f /etc/salma-panel.env ]; then DB_PASS=$(grep '^DB_PASS=' /etc/salma-panel.env | cut -d= -f2-); fi
[ -n "$DB_PASS" ] || { echo "No encontré la clave de la base (falta /etc/salma-db.env). Ejecuta antes base-datos.sh"; exit 1; }
PG_PORT=$(pg_lsclusters -h 2>/dev/null | awk 'NR==1{print $3}')
PG_PORT=${PG_PORT:-5432}
umask 077
printf 'DB_PASS=%s\nPG_PORT=%s\n' "$DB_PASS" "$PG_PORT" > /etc/salma-salud.env
echo "Base en el puerto $PG_PORT"

paso "2/3 Programa que mide (cada minuto)"
cat > /usr/local/bin/salma-salud <<'PROGRAMA'
#!/usr/bin/env bash
# Mide el servidor y lo guarda en salma_ventas.salud_muestras (solo lectura del sistema).
set -eu
. /etc/salma-salud.env

cpu_total() { awk '/^cpu /{t=0; for(i=2;i<=NF;i++) t+=$i; print t, $5+$6}' /proc/stat; }
read -r t1 i1 < <(cpu_total); sleep 2; read -r t2 i2 < <(cpu_total)
cpu=$(awk -v t=$((t2 - t1)) -v i=$((i2 - i1)) 'BEGIN { if (t > 0) printf "%.1f", (t - i) * 100 / t; else print 0 }')

kb() { awk -v k="$1:" '$1 == k { print $2 * 1024 }' /proc/meminfo; }
mem_total=$(kb MemTotal); mem_libre=$(kb MemAvailable)
swap_total=$(kb SwapTotal); swap_libre=$(kb SwapFree)
read -r disco_total disco_usado < <(df -B1 --output=size,used / | tail -1)
carga=$(cut -d' ' -f1 /proc/loadavg)
nucleos=$(nproc)
encendido=$(cut -d. -f1 /proc/uptime)

# Contenedores Docker (solo se lee la lista; no se toca ninguno)
docker_json='[]'
if command -v docker >/dev/null 2>&1; then
  filas=$(timeout 10 docker ps -a --format '{"nombre":{{json .Names}},"imagen":{{json .Image}},"estado":{{json .Status}}}' 2>/dev/null | paste -sd, - || true)
  docker_json="[${filas}]"
fi

# Servicios del sistema que existan
servicios=""
for s in postgresql docker nginx caddy apache2; do
  if systemctl list-unit-files "$s.service" 2>/dev/null | grep -q "^$s.service"; then
    servicios="${servicios:+$servicios,}{\"nombre\":\"$s\",\"estado\":\"$(systemctl is-active "$s" 2>/dev/null || true)\"}"
  fi
done

detalle=$(printf '{"nucleos":%s,"uptime":%s,"swap_total":%s,"swap_usado":%s,"docker":%s,"servicios":[%s]}' \
  "$nucleos" "$encendido" "${swap_total:-0}" "$(( ${swap_total:-0} - ${swap_libre:-0} ))" "$docker_json" "$servicios")

PGPASSWORD="$DB_PASS" PGCONNECT_TIMEOUT=10 psql "host=127.0.0.1 port=$PG_PORT dbname=salma_ventas user=salma sslmode=prefer" \
  -qAtX -v ON_ERROR_STOP=1 \
  -v cpu="$cpu" -v mu="$((mem_total - mem_libre))" -v mt="$mem_total" -v du="$disco_usado" -v dt="$disco_total" \
  -v carga="$carga" -v det="$detalle" <<'SQL'
set client_min_messages = warning;
create table if not exists salud_muestras (
  fecha timestamptz not null default now(),
  origen text not null,
  cpu real, mem_usado bigint, mem_total bigint, disco_usado bigint, disco_total bigint, carga real,
  detalle jsonb
);
insert into salud_muestras (origen, cpu, mem_usado, mem_total, disco_usado, disco_total, carga, detalle)
values ('servidor', :'cpu', :'mu', :'mt', :'du', :'dt', :'carga', :'det'::jsonb);
SQL
PROGRAMA
chmod 755 /usr/local/bin/salma-salud

cat > /etc/systemd/system/salma-salud.service <<'UNIDAD'
[Unit]
Description=Monitor del servidor para Chu (CPU, RAM, disco, Docker)
After=postgresql.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/salma-salud
Nice=10
UNIDAD

cat > /etc/systemd/system/salma-salud.timer <<'UNIDAD'
[Unit]
Description=Mide el servidor cada minuto para Chu

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIDAD

systemctl daemon-reload
systemctl enable --now salma-salud.timer >/dev/null

paso "3/3 Prueba"
/usr/local/bin/salma-salud
PGPASSWORD="$DB_PASS" psql "host=127.0.0.1 port=$PG_PORT dbname=salma_ventas user=salma sslmode=prefer" -qAtX -c \
  "select 'Listo: CPU ' || cpu || '% · RAM ' || round(mem_usado * 100.0 / mem_total) || '% · disco ' || round(disco_usado * 100.0 / disco_total) || '%' from salud_muestras where origen = 'servidor' order by fecha desc limit 1"
echo "El monitor queda midiendo cada minuto. Mira la página → Estado."
