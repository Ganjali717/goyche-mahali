#!/usr/bin/env bash
# Какие цели контракта (docs/PLAN.md, раздел 5) уже есть в Makefile и какие
# образы можно собрать. Печатает строки key=value для $GITHUB_OUTPUT.
#
#   targets.sh [<ref базовой ветки>]
#
# Цели нет: предупреждение и false, задание в CI будет «skipped», а не зелёным.
# Цель была в базовой ветке и пропала: ошибка, так проверку не отключить.
set -euo pipefail

readonly TARGETS=(lint test build e2e)
base_ref=${1:-}
failed=0

has_target() { # текст Makefile на stdin
  grep -qE "^([A-Za-z0-9_.-]+[[:space:]]+)*$1([[:space:]]+[A-Za-z0-9_.-]+)*[[:space:]]*::?([^=:]|\$)"
}

note() { # уровень, текст
  if [[ -n ${GITHUB_ACTIONS:-} ]]; then echo "::$1::$2" >&2; else echo "$1: $2" >&2; fi
}

at_base() { # путь -> содержимое в базовой ветке, пусто если файла нет
  [[ -n $base_ref ]] || return 0
  git cat-file -e "$base_ref:$1" 2>/dev/null || return 0
  git show "$base_ref:$1"
}

if [[ -n $base_ref ]] && ! git rev-parse -q --verify "$base_ref^{commit}" >/dev/null; then
  note error "Базовая ветка $base_ref недоступна, сравнить цели не с чем"
  exit 1
fi

head_makefile=''
[[ -f Makefile ]] && head_makefile=$(<Makefile)
base_makefile=$(at_base Makefile)

for t in "${TARGETS[@]}"; do
  if has_target "$t" <<<"$head_makefile"; then
    echo "$t=true"
  else
    echo "$t=false"
    if has_target "$t" <<<"$base_makefile"; then
      note error "Цель make $t была в базовой ветке и пропала"
      failed=1
    else
      note warning "Цели make $t ещё нет: проверка ПРОПУЩЕНА, она не пройдена"
    fi
  fi
done

images=()
for app in backend frontend infra/clamav infra/backup; do
  if [[ -f $app/Dockerfile ]]; then
    images+=("\"$app\"")
  elif [[ -n $(at_base "$app/Dockerfile") ]]; then
    note error "$app/Dockerfile был в базовой ветке и пропал"
    failed=1
  else
    note warning "$app/Dockerfile ещё нет: сборка образа ПРОПУЩЕНА"
  fi
done
(IFS=,; echo "images=[${images[*]//infra\//}]")

exit "$failed"
