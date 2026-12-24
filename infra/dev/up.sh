#!/usr/bin/env bash
# Поднять локальный стек.
#   up.sh          база, хранилище, Caddy; приложение запускаете сами
#   up.sh --app    ещё и приложение в контейнерах, собранное из Dockerfile
#   up.sh --scan   ещё и ClamAV (~1,3 ГБ памяти, первый запуск до 5 минут)
set -euo pipefail
cd "$(dirname "$0")/../.."
infra/dev/init-env.sh

profiles=()
for a in "$@"; do
  case $a in
    --app)
      profiles+=(--profile app)
      BACKEND_CONTEXT=$(infra/ci/build-context.sh backend)
      FRONTEND_CONTEXT=$(infra/ci/build-context.sh frontend)
      export BACKEND_CONTEXT FRONTEND_CONTEXT
      export DEV_API_UPSTREAM=api:8080 DEV_WEB_UPSTREAM=web:3000
      ;;
    --scan)
      profiles+=(--profile scan)
      export DEV_APP_CLAMAV_ADDR=clamav:3310
      ;;
    *) echo "неизвестный ключ: $a" >&2; exit 2 ;;
  esac
done

docker compose -f compose.dev.yml ${profiles[@]+"${profiles[@]}"} up -d --build --wait --wait-timeout 420
url=http://localhost:${DEV_HTTP_PORT:-8088}
if [[ " $* " == *" --app "* ]]; then
  for path in /healthz /; do
    for _ in $(seq 60); do
      curl -fsS -o /dev/null "$url$path" 2>/dev/null && continue 2
      sleep 1
    done
    echo "приложение не отвечает на $path" >&2
    docker compose -f compose.dev.yml ${profiles[@]+"${profiles[@]}"} logs --tail 50 >&2
    exit 1
  done
fi
echo "Готово: $url"
