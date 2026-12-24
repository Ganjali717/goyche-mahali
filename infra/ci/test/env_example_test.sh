#!/usr/bin/env bash
# .env.example содержит ровно переменные контракта и ни одного секрета.
set -euo pipefail
cd "$(dirname "$0")/../../.."

# shellcheck disable=SC2016 # обратные кавычки это разметка Markdown
contract=$(grep -E '^`APP_ENV`' docs/PLAN.md | grep -oE '`[A-Z][A-Z0-9_]+`' | tr -d '`' | sort -u)
example=$(grep -oE '^[A-Z][A-Z0-9_]+=' .env.example | tr -d '=' | sort -u)
[[ $(wc -l <<<"$contract") -ge 15 ]] || { echo "FAIL: контракт в docs/PLAN.md не распознан" >&2; exit 1; }
diff <(echo "$contract") <(echo "$example") || { echo "FAIL: .env.example расходится с контрактом" >&2; exit 1; }

if grep -E '^(SESSION_KEY|TOTP_KEY|MEDIA_SIGNING_KEY|R2_(SECRET_)?ACCESS_KEY(_ID)?|TURNSTILE_SECRET_KEY|SMTP_URL)=.' .env.example; then
  echo "FAIL: в .env.example попало значение секрета" >&2
  exit 1
fi
echo OK
