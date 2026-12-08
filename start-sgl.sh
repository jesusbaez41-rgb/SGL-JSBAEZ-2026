#!/usr/bin/env bash
# ============================================================
#  SGL - arranque completo de la plataforma
#  Uso:  sudo /opt/sgl-web/start-sgl.sh
#  Es idempotente: se puede ejecutar las veces que haga falta.
# ============================================================
set -uo pipefail

DIR="/opt/sgl-web"
BRIDGE_URL="http://172.18.0.1:4444"

say()  { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
ok()   { printf '   \033[1;32m[OK]\033[0m %s\n' "$*"; }
warn() { printf '   \033[1;33m[!]\033[0m %s\n' "$*"; }
fail() { printf '   \033[1;31m[X]\033[0m %s\n' "$*"; }

# El script necesita root (docker, systemctl y lectura de .env).
if [ "$(id -u)" -ne 0 ]; then
  exec sudo -E bash "$0" "$@"
fi

cd "$DIR" || { fail "No existe $DIR"; exit 1; }

say "1/5 Docker"
systemctl is-active --quiet docker || systemctl start docker
systemctl is-active --quiet docker && ok "docker activo" || { fail "docker no arrancó"; exit 1; }

say "2/5 MeshCentral"
systemctl is-active --quiet meshcentral || systemctl start meshcentral
systemctl is-active --quiet meshcentral && ok "meshcentral activo" || warn "meshcentral no arrancó"

say "3/5 Contenedores SGL"
docker compose up -d
ok "docker compose up -d"

say "4/5 Salud de PostgreSQL y backend"
estado=""
for _ in $(seq 1 60); do
  estado=$(docker inspect -f '{{.State.Health.Status}}' sgl-db 2>/dev/null || echo starting)
  [ "$estado" = "healthy" ] && break
  sleep 2
done
[ "$estado" = "healthy" ] && ok "PostgreSQL healthy" || warn "PostgreSQL: $estado"

estado=""
for _ in $(seq 1 60); do
  estado=$(docker inspect -f '{{.State.Health.Status}}' sgl-backend 2>/dev/null || echo starting)
  [ "$estado" = "healthy" ] && break
  sleep 2
done
[ "$estado" = "healthy" ] && ok "backend healthy" || warn "backend: $estado"

say "5/5 Bridge MeshCentral"
TOKEN=$(sed -n 's/^MESH_API_TOKEN=//p' "$DIR/.env" | head -1 | tr -d '"' | tr -d "'")
bridge_ok=0
for i in $(seq 1 30); do
  if curl -sf -m 5 -H "x-api-key: $TOKEN" "$BRIDGE_URL/health" >/dev/null 2>&1; then
    bridge_ok=1
    break
  fi
  # Si arrancó antes que la red de Docker, se reintenta.
  if [ "$i" -eq 5 ] || [ "$i" -eq 15 ]; then
    systemctl restart sgl-mesh-bridge
  fi
  sleep 2
done
if [ "$bridge_ok" -eq 1 ]; then
  ok "bridge responde en $BRIDGE_URL"
else
  fail "el bridge no responde; revisar: journalctl -u sgl-mesh-bridge -n 50"
fi

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
say "Listo"
docker compose ps
printf '\n   Web:      http://%s:8080\n' "${IP:-<ip-del-servidor>}"
printf '   Health:   http://%s:8080/api/health\n' "${IP:-<ip-del-servidor>}"
printf '   MeshCtrl: https://%s:4433\n' "${IP:-<ip-del-servidor>}"
printf '   Logs:     docker compose logs -f backend   |   journalctl -u sgl-mesh-bridge -f\n\n'

if [ "$bridge_ok" -ne 1 ]; then
  exit 1
fi
