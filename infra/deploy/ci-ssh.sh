#!/usr/bin/env bash
# Просит сервер обновиться. Окружение определяет ключ, а не этот скрипт.
#   DEPLOY_HOST, DEPLOY_KNOWN_HOSTS, DEPLOY_SSH_KEY из секретов GitHub; ci-ssh.sh <версия>
set -euo pipefail
cd "$(dirname "$0")/../.."
version=${1:?версия}
for k in DEPLOY_HOST DEPLOY_KNOWN_HOSTS DEPLOY_SSH_KEY; do
  [[ -n ${!k:-} ]] || { echo "::error::Нет секрета $k. Как заполнить: docs/SECRETS.md"; exit 1; }
done
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
(umask 077 && printf '%s\n' "$DEPLOY_SSH_KEY" >"$dir/key" && printf '%s\n' "$DEPLOY_KNOWN_HOSTS" >"$dir/known")
# Отпечаток сервера проверяется строго: чужой сервер на том же адресе не примем.
ssh -F /dev/null -i "$dir/key" -p "${DEPLOY_PORT:-22}" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$dir/known" -o ServerAliveInterval=15 \
  "goyce-mahali@$DEPLOY_HOST" "deploy $version $(infra/deploy/config-hash.sh)"
