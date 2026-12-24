# shellcheck shell=bash
# Общие функции модулей. Модуль меняет систему только через них, поэтому
# каждое изменение видно в выводе и попадает в счётчик.

: "${GOYCE_CHANGES:=/dev/null}" # сюда пишется по строке на изменение

changed() {
  echo "  изменено: $*"
  echo "$*" >>"$GOYCE_CHANGES"
}
warn() { echo "  внимание: $*" >&2; }
die() { echo "  ОШИБКА: $*" >&2; exit 1; }

# Контейнеры, которые не относятся к нашим compose-проектам goyce-mahali-*.
foreign_containers() {
  docker ps -a --format '{{.Names}}\t{{.Label "com.docker.compose.project"}}\t{{.Status}}' |
    awk -F'\t' '$2 !~ /^goyce-mahali(-|$)/ { printf "%s (проект %s): %s\n", $1, ($2 == "" ? "без compose" : $2), $3 }'
}

# В контейнере нет своего ядра: часть настроек там проверить нельзя.
in_container() { systemd-detect-virt --quiet --container; }

# put_file <путь> <права> [владелец:группа]: содержимое со stdin, запись только
# при отличии. Возвращает 0 всегда; было ли изменение, говорит $FILE_CHANGED.
# shellcheck disable=SC2034
put_file() {
  local path=$1 mode=$2 owner=${3:-root:root} tmp
  FILE_CHANGED=0
  mkdir -p "$(dirname "$path")"
  tmp=$(mktemp "$(dirname "$path")/.goyce.XXXXXX")
  cat >"$tmp"
  chmod "$mode" "$tmp"
  chown "$owner" "$tmp"
  if [[ -f $path ]] && cmp -s "$tmp" "$path" &&
    [[ $(stat -c '%a %U:%G' "$tmp") == "$(stat -c '%a %U:%G' "$path")" ]]; then
    rm -f "$tmp"
    return 0
  fi
  mv -f "$tmp" "$path"
  if command -v restorecon >/dev/null; then restorecon "$path" 2>/dev/null || true; fi
  FILE_CHANGED=1
  changed "$path"
}

ensure_dir() { # путь, права, владелец:группа
  if [[ -d $1 && $(stat -c '%a %U:%G' "$1") == "$2 $3" ]]; then return 0; fi
  install -d -m "$2" -o "${3%:*}" -g "${3#*:}" "$1"
  changed "каталог $1"
}

ensure_packages() {
  local missing=() p
  for p in "$@"; do
    if ! rpm -q --quiet "$p"; then missing+=("$p"); fi
  done
  if ((${#missing[@]} == 0)); then return 0; fi
  dnf -y -q install "${missing[@]}" >/dev/null
  changed "пакеты: ${missing[*]}"
}

ensure_service() { # включён и запущен
  if ! systemctl is-enabled --quiet "$1"; then
    systemctl enable --quiet "$1"
    changed "$1 включён в автозапуск"
  fi
  if ! systemctl is-active --quiet "$1"; then
    systemctl start "$1"
    changed "$1 запущен"
  fi
}
