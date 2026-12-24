#!/usr/bin/env bash
# Cloudflare кодом. Запускать на сервере от root, Node ставить не нужно.
#   cf.sh plan staging     показать изменения, ничего не меняя
#   cf.sh apply staging    сделать
# Токен вводится скрыто и нигде не сохраняется. Права токена: README.md.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=infra/server/lib.sh
source "$here/../server/lib.sh"
mode=${1:-}
[[ $mode == plan || $mode == apply ]] || die "нужно: cf.sh plan|apply staging|prod"
need_env "${2:-}"
[[ -f $ENV_FILE ]] || die "нет $ENV_FILE, сначала infra/server/secrets.sh $ENV_NAME"
check_file "$ENV_FILE"

printf 'Токен Cloudflare (не показывается): ' >&2
IFS= read -rs CLOUDFLARE_API_TOKEN || die "ввод прерван"
echo >&2
[[ $CLOUDFLARE_API_TOKEN =~ ^[A-Za-z0-9_-]{30,}$ ]] || die "это не похоже на токен API"
export CLOUDFLARE_API_TOKEN

umask 077
out=$(mktemp -d "$ETC/.cf.XXXXXX")
trap 'rm -rf "$out"' EXIT
for k in CF_ACCOUNT_ID CF_ZONE SITE_HOST EDITORS MEDIA_SIGNING_KEY; do
  v=$(env_get "$ENV_FILE" "$k")
  [[ -n $v ]] || die "в $ENV_FILE нет $k, запустите infra/server/secrets.sh $ENV_NAME"
  export "$k=$v"
done

image=node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
opts=(--rm --read-only --cap-drop ALL --cap-add DAC_OVERRIDE --security-opt no-new-privileges --memory 256m
  -v "$here:/app:ro,z" -v "$out:/out:z" -w /app -e OUT_FILE=/out/result
  -e CLOUDFLARE_API_TOKEN -e CF_ACCOUNT_ID -e CF_ZONE -e SITE_HOST -e EDITORS -e MEDIA_SIGNING_KEY)
docker run "${opts[@]}" "$image" node cf.mjs "$mode" "$ENV_NAME"

if [[ -s $out/result ]]; then
  while IFS='=' read -r k v; do env_set "$ENV_FILE" "$k" <<<"$v"; done <"$out/result"
  echo "Токен туннеля, ключи Turnstile и имена бакетов записаны в $ENV_FILE"
fi
