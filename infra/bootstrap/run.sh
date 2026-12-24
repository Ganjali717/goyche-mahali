#!/usr/bin/env bash
# Подготовка сервера. Запускать от root, можно повторять.
#
#   run.sh                       общий сервер: создаёт только своё, чужое читает
#   run.sh --check               только проверка, без изменений
#   run.sh --dedicated           пустой сервер, целиком наш: ещё SSH, firewall,
#                                Docker, обновления, подкачка, журналы, SELinux
#   run.sh --dedicated ssh ...   из них только названные модули
#
# Настройки необязательны, их можно положить в /etc/goyce-mahali/bootstrap.conf:
#   STACK_MB=1536     предел памяти всего стека
#   DISK_MB=8192      сколько места должно быть свободно
#   ADMIN_USER=goyce, SWAP_MB=2048   только для --dedicated
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)

DEDICATED=0 check_only=0
wanted=()
for a in "$@"; do
  case $a in
    --dedicated) DEDICATED=1 ;;
    --check) check_only=1 ;;
    -*) sed -n '2,16s/^# \{0,1\}//p' "$0"; exit 2 ;;
    *) wanted+=("$a") ;;
  esac
done
((EUID == 0)) || { echo "нужен root" >&2; exit 1; }
if ((${#wanted[@]} && !DEDICATED)); then
  echo "отдельные модули (${wanted[*]}) меняют весь сервер, им нужен --dedicated" >&2
  exit 2
fi

if [[ -f /etc/goyce-mahali/bootstrap.conf ]]; then
  # shellcheck source=/dev/null
  source /etc/goyce-mahali/bootstrap.conf
fi
STACK_MB=${STACK_MB:-1536} DISK_MB=${DISK_MB:-8192} SWAP_MB=${SWAP_MB:-2048} ADMIN_USER=${ADMIN_USER:-goyce}
PROJECT_USER=goyce-mahali SLICE=goyce-mahali.slice
for v in STACK_MB DISK_MB SWAP_MB; do
  [[ ${!v} =~ ^[0-9]+$ ]] || { echo "$v: нужно число" >&2; exit 1; }
done
[[ $ADMIN_USER =~ ^[a-z][a-z0-9-]{1,30}$ && $ADMIN_USER != root ]] || { echo "ADMIN_USER: недопустимое имя" >&2; exit 1; }

GOYCE_CHANGES=$(mktemp)
trap 'rm -f "$GOYCE_CHANGES"' EXIT
export DEDICATED STACK_MB DISK_MB SWAP_MB ADMIN_USER PROJECT_USER SLICE GOYCE_CHANGES
# shellcheck source=infra/bootstrap/lib.sh
source "$here/lib.sh"

run() { # файл модуля
  local name rc=0
  name=$(basename "$1" .sh)
  echo "== ${name#*-}"
  bash "$1" || rc=$?
  ((rc == 0)) || { echo "Модуль ${name#*-} остановился с кодом $rc, следующие не запускались." >&2; exit "$rc"; }
}

if ((DEDICATED)); then
  # shellcheck source=/dev/null
  source /etc/os-release
  [[ $ID == rocky && ${VERSION_ID%%.*} == 10 ]] || { echo "--dedicated только для Rocky Linux 10, здесь $PRETTY_NAME" >&2; exit 1; }
  # Флаг не спасёт от ошибки: есть признаки соседа, значит сервер не только наш.
  signs=()
  if command -v docker >/dev/null; then
    if docker info >/dev/null 2>&1; then
      while IFS= read -r l; do [[ -z $l ]] || signs+=("контейнер $l"); done <<<"$(foreign_containers)"
    elif [[ -n $(ls -A /var/lib/docker/containers 2>/dev/null) ]]; then
      signs+=("Docker остановлен, но контейнеры на диске есть")
    fi
  fi
  while IFS= read -r l; do [[ -z $l ]] || signs+=("кто-то слушает $l"); done \
    <<<"$(ss -Hltn 2>/dev/null | awk '$4 ~ /:(80|443|3306|5432)$/ { print $4 }')"
  if ((${#signs[@]})); then
    echo "ОТКАЗ: на сервере есть чужое, --dedicated его сломает:" >&2
    printf '  %s\n' "${signs[@]}" >&2
    exit 3
  fi
fi

run "$here/shared/10-check.sh"
((!check_only)) || { echo "Проверка закончена, изменений нет."; exit 0; }

if ((DEDICATED)); then
  known=()
  for m in "$here"/dedicated/[0-9]*.sh; do name=$(basename "$m" .sh); known+=("${name#*-}"); done
  for w in "${wanted[@]}"; do
    [[ " ${known[*]} " == *" $w "* ]] || { echo "нет модуля $w, есть: ${known[*]}" >&2; exit 2; }
  done
  for m in "$here"/dedicated/[0-9]*.sh; do
    name=$(basename "$m" .sh)
    if ((${#wanted[@]})) && [[ " ${wanted[*]} " != *" ${name#*-} "* ]]; then continue; fi
    run "$m"
  done
fi
if ((${#wanted[@]} == 0)); then
  for m in "$here"/shared/[2-9]*.sh; do run "$m"; done
fi
echo "Готово. Изменений: $(wc -l <"$GOYCE_CHANGES")"
