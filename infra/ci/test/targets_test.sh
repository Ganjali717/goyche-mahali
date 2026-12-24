#!/usr/bin/env bash
# Самопроверка targets.sh и gate.sh: CI не должен врать в обе стороны.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unset GITHUB_ACTIONS GITHUB_STEP_SUMMARY

die() { echo "FAIL: $*" >&2; exit 1; }
want() { grep -qxF -- "$2" <<<"$1" || die "нет строки «$2» в: $1"; }

cd "$tmp"
git init -q -b main .
git config user.email t@example.invalid
git config user.name t
git commit -q --allow-empty -m empty

out=$("$here/targets.sh" 2>err)
want "$out" lint=false
want "$out" 'images=[]'
grep -q 'ПРОПУЩЕНА' err || die 'пропуск без предупреждения'

printf 'test := 1\nlint fmt: dep\n\ttrue\nbuild::\n\ttrue\n.PHONY: e2e\n' >Makefile
mkdir backend && touch backend/Dockerfile
out=$("$here/targets.sh" 2>/dev/null)
want "$out" lint=true
want "$out" build=true
want "$out" test=false # присваивание не цель
want "$out" e2e=false  # .PHONY не цель
want "$out" 'images=["backend"]'
mkdir -p infra/clamav && touch infra/clamav/Dockerfile
want "$("$here/targets.sh" 2>/dev/null)" 'images=["backend","clamav"]'

git add -A && git commit -qm base
printf 'build:\n\ttrue\n' >Makefile
if "$here/targets.sh" HEAD >/dev/null 2>err; then die 'пропавшая цель lint не замечена'; fi
grep -q 'make lint была' err || die 'нет объяснения про lint'
if "$here/targets.sh" no-such-ref >/dev/null 2>&1; then die 'неизвестная база принята'; fi

gate() { NEEDS=$1 "$here/gate.sh" >/dev/null 2>&1; }
o='"outputs":{"lint":"false","test":"true","images":"[]"}'
gate '{"detect":{"result":"success",'"$o"'},"lint":{"result":"skipped"},"images":{"result":"skipped"},"test":{"result":"success"}}' || die 'честный пропуск отклонён'
if gate '{"detect":{"result":"success",'"$o"'},"test":{"result":"skipped"}}'; then die 'пропуск существующей цели принят'; fi
if gate '{"detect":{"result":"success",'"$o"'},"security":{"result":"skipped"}}'; then die 'пропуск security принят'; fi
if gate '{"detect":{"result":"failure","outputs":{}},"test":{"result":"skipped"}}'; then die 'сбой detect принят'; fi
if gate '{"detect":{"result":"success",'"$o"'},"test":{"result":"cancelled"}}'; then die 'отмена принята'; fi
echo OK
