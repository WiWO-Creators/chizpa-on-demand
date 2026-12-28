#!/usr/bin/env bash
# Levanta los servicios locales de desarrollo con podman (sin compose):
# Postgres 17, Redis 7 y SeaweedFS como almacenamiento compatible con S3 (R2 en producción).
# Uso: scripts/dev-services.sh [up|down|status]
set -euo pipefail

PG_PORT="${CHIZPA_PG_PORT:-56432}"
REDIS_PORT="${CHIZPA_REDIS_PORT:-56379}"
S3_PORT="${CHIZPA_S3_PORT:-56333}"

ensure() {
  local name="$1"; shift
  if podman container exists "$name"; then
    podman start "$name" >/dev/null
  else
    podman run -d --name "$name" "$@" >/dev/null
  fi
  echo "$name listo"
}

up() {
  ensure chizpa-postgres -p "127.0.0.1:${PG_PORT}:5432" \
    -e POSTGRES_USER=chizpa -e POSTGRES_PASSWORD=chizpa -e POSTGRES_DB=chizpa \
    -v chizpa-pgdata:/var/lib/postgresql/data docker.io/library/postgres:17
  ensure chizpa-redis -p "127.0.0.1:${REDIS_PORT}:6379" \
    -v chizpa-redisdata:/data docker.io/library/redis:7 \
    redis-server --appendonly yes --maxmemory-policy noeviction
  ensure chizpa-s3 -p "127.0.0.1:${S3_PORT}:8333" \
    -v chizpa-s3data:/data docker.io/chrislusf/seaweedfs:latest server -s3 -dir=/data
}

down() {
  podman stop chizpa-postgres chizpa-redis chizpa-s3 >/dev/null 2>&1 || true
  echo "servicios detenidos"
}

case "${1:-up}" in
  up) up ;;
  down) down ;;
  status) podman ps -a --filter name=chizpa- --format '{{.Names}} {{.Status}}' ;;
  *) echo "uso: $0 [up|down|status]" >&2; exit 64 ;;
esac
