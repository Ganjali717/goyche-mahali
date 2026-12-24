#!/usr/bin/env bash
# Подготовка сервера Rocky Linux 10. Запускать от root, можно повторять.
#
#   run.sh              все модули по порядку
#   run.sh ssh docker   только названные
#
# Настройки необязательны, их можно положить в /etc/goyce-mahali/bootstrap.conf:
#   ADMIN_USER=goyce      имя пользователя вместо root
#   SWAP_MB=2048          размер файла подкачки
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)

((EUID == 0)) || { echo "нужен root" >&2; exit 1; }
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == rocky && ${VERSION_ID%%.*} == 10 ]] || { echo "нужен Rocky Linux 10, здесь $PRETTY_NAME" >&2; exit 1; }

if [[ -f /etc/goyce-mahali/bootstrap.conf ]]; then
  # shellcheck source=/dev/null
  source /etc/goyce-mahali/bootstrap.conf
fi
export ADMIN_USER=${ADMIN_USER:-goyce} SWAP_MB=${SWAP_MB:-2048}
[[ $ADMIN_USER =~ ^[a-z][a-z0-9-]{1,30}$ && $ADMIN_USER != root ]] || { echo "ADMIN_USER: недопустимое имя" >&2; exit 1; }
[[ $SWAP_MB =~ ^[0-9]+$ ]] || { echo "SWAP_MB: нужно число" >&2; exit 1; }

GOYCE_CHANGES=$(mktemp)
export GOYCE_CHANGES
trap 'rm -f "$GOYCE_CHANGES"' EXIT

wanted=("$@")
known=()
for m in "$here"/modules/[0-9]*.sh; do
  name=$(basename "$m" .sh)
  known+=("${name#*-}")
done
for w in "${wanted[@]}"; do
  [[ " ${known[*]} " == *" $w "* ]] || { echo "нет модуля $w, есть: ${known[*]}" >&2; exit 2; }
done

for m in "$here"/modules/[0-9]*.sh; do
  name=$(basename "$m" .sh)
  name=${name#*-}
  if ((${#wanted[@]})) && [[ " ${wanted[*]} " != *" $name "* ]]; then continue; fi
  echo "== $name"
  bash "$m" || { rc=$?; echo "Модуль $name остановился с кодом $rc, следующие не запускались." >&2; exit "$rc"; }
done
echo "Готово. Изменений: $(wc -l <"$GOYCE_CHANGES")"
