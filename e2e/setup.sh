#!/usr/bin/env bash
# Готовит данные для e2e. Нужен DATABASE_URL той же базы, с которой работает поднятый стек.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f .env ]]; then # поднятый стек шифрует секреты кодов своим ключом
  TOTP_KEY=${TOTP_KEY:-$(sed -n 's/^TOTP_KEY=//p' .env)}
  export TOTP_KEY
fi
export APP_ENV=development # демо-пользователи бывают только в нём
mkdir -p var
cd backend
: "${DATABASE_URL:?нужна база поднятого стека}"
go build -o bin/goyce ./cmd/goyce
bin/goyce migrate up
bin/goyce import ../data/goyce-db.json
bin/goyce demo-users "$PWD/../var/e2e-users.json"
