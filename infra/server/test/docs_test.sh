#!/usr/bin/env bash
# Документы не врут: каждый секрет описан, каждая названная команда и файл существуют.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../../.."
fail=0
bad() { echo "FAIL: $*" >&2; fail=1; }
for name in $(sed -nE '/^readonly (REQUIRED|OPTIONAL)=/,/\)/p' infra/server/secrets.sh | grep -oE '[A-Z][A-Z0-9_]{4,}' | grep -vE '^(REQUIRED|OPTIONAL)$') \
  $(grep -ohE '(secrets|vars)\.[A-Z_]+' .github/workflows/*.yml | cut -d. -f2 | sort -u); do
  grep -q "\`$name\`" docs/SECRETS.md || bad "$name не описан в docs/SECRETS.md"
done
while read -r cmd; do
  grep -qE "^#   goyce-mahali $cmd " infra/deploy/goyce-mahali || bad "команды goyce-mahali $cmd нет"
done < <(grep -ohE 'goyce-mahali [a-z-]+ (staging|prod)' docs/*.md infra/*/README.md | awk '{ print $2 }' | sort -u)
while read -r f; do
  [[ -e $f ]] || bad "нет файла $f"
done < <(grep -ohE '\binfra/[a-z0-9_./-]+\.(sh|md)' docs/HANDOVER.md docs/SECRETS.md infra/*/README.md | sort -u)
if grep -nE '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b' docs/*.md | grep -vE '127\.0\.0\.1|0\.0\.0\.0'; then bad "в документах адрес IP"; fi
((!fail)) || exit 1
echo OK
