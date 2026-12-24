#!/usr/bin/env bash
# Создаёт .env для разработки из .env.example со случайными ключами.
# Готовый .env не меняет. Значения на экран не выводит.
set -euo pipefail
cd "$(dirname "$0")/../.."

if [[ -e .env ]]; then
  echo ".env уже есть, ничего не меняю"
  exit 0
fi

umask 077
tmp=$(mktemp .env.XXXXXX)
trap 'rm -f "$tmp"' EXIT
while IFS= read -r line; do
  case $line in
    SESSION_KEY= | TOTP_KEY= | MEDIA_SIGNING_KEY=) line+=$(openssl rand -base64 32) ;;
    R2_ACCESS_KEY_ID=) line+=$(openssl rand -hex 10) ;;
    R2_SECRET_ACCESS_KEY=) line+=$(openssl rand -hex 20) ;;
  esac
  printf '%s\n' "$line"
done <.env.example >"$tmp"
mv "$tmp" .env
echo "Создан .env со случайными ключами"
