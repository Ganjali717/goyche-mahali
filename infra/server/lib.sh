# shellcheck shell=bash
# Файлы /etc/goyce-mahali/<окружение>.env: чтение и запись без утечек.
# Значения идут через stdin и файлы, в аргументы команд и вывод не попадают.

ETC=${GOYCE_ETC:-/etc/goyce-mahali}

die() { echo "ОШИБКА: $*" >&2; exit 1; }

need_env() { # проверить имя окружения и задать ENV_FILE
  [[ ${1:-} == staging || ${1:-} == prod ]] || die "укажите окружение: staging или prod"
  # shellcheck disable=SC2034 # читают те, кто подключает этот файл
  ENV_NAME=$1
  ENV_FILE=$ETC/$1.env
}

check_file() { # секрет, который может прочитать кто-то кроме владельца, не секрет
  [[ -f $1 ]] || return 0
  [[ $(stat -c %a "$1") == 600 ]] || die "$1: нужны права 600, сейчас $(stat -c %a "$1")"
}

env_get() { # файл, имя -> значение
  [[ -f $1 ]] || return 0
  local line
  while IFS= read -r line; do
    if [[ $line == "$2="* ]]; then printf '%s' "${line#*=}"; return 0; fi
  done <"$1"
}

env_set() { # файл, имя; значение из stdin
  local file=$1 name=$2 value tmp line found=0
  IFS= read -r value || [[ -n $value ]] || true
  # Файл читают и docker, и compose, и оболочка. Эти знаки они понимают по-разному.
  case $value in
    *[\$\'\"\\\`\ \#]* | *$'\t'*) die "$name: пробелы, кавычки, \$, #, \\ и \` не допускаются. В адресах их кодируют через %" ;;
  esac
  tmp=$(mktemp "$(dirname "$file")/.env.XXXXXX")
  chmod 600 "$tmp"
  if [[ -f $file ]]; then
    while IFS= read -r line; do
      if [[ $line == "$name="* ]]; then found=1; line="$name=$value"; fi
      printf '%s\n' "$line"
    done <"$file" >"$tmp"
  fi
  if ((!found)); then printf '%s=%s\n' "$name" "$value" >>"$tmp"; fi
  mv -f "$tmp" "$file"
}

ask() { # имя, вопрос, регулярное выражение, [hidden], [optional]; спрашивает только недостающее
  local name=$1 question=$2 re=$3 value='' hidden=0 optional=0
  shift 3
  [[ " $* " != *" hidden "* ]] || hidden=1
  [[ " $* " != *" optional "* ]] || optional=1
  if [[ -n $(env_get "$ENV_FILE" "$name") ]]; then return 0; fi
  while true; do
    printf '%s: ' "$question" >&2
    if ((hidden)); then
      IFS= read -rs value || die "ввод прерван"
      echo >&2
    else
      IFS= read -r value || die "ввод прерван"
    fi
    if [[ -z $value ]] && ((optional)); then echo "  пропущено" >&2; return 0; fi
    if [[ $value =~ $re ]]; then break; fi
    echo "  не похоже на правильное значение, попробуйте ещё раз" >&2
  done
  env_set "$ENV_FILE" "$name" <<<"$value"
}

generate() { # имя, команда: только если значения ещё нет
  if [[ -n $(env_get "$ENV_FILE" "$1") ]]; then return 0; fi
  "${@:2}" | env_set "$ENV_FILE" "$1"
  echo "создан $1"
}
