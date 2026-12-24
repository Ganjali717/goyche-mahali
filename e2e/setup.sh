#!/usr/bin/env bash
# Готовит данные для e2e. Нужен DATABASE_URL той же базы, с которой работает поднятый стек.
set -euo pipefail
cd "$(dirname "$0")/../backend"
: "${DATABASE_URL:?нужна база поднятого стека}"
go build -o bin/goyce ./cmd/goyce
bin/goyce migrate up
bin/goyce import ../data/goyce-db.json
