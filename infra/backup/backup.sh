#!/usr/bin/env bash
# Бэкап базы и медиа. Работает в контейнере, запускает его goyce-mahali backup.
#
#   backup run            база: снять, зашифровать, отправить, скачать обратно, восстановить, сверить
#   backup media          скопировать новые файлы медиатеки
#   backup media-restore  вернуть из копии файлы, которых нет в медиатеке
#   backup secrets        зашифровать файл секретов (stdin) ключом владельца
#   backup verify <имя>   проверить бэкап из хранилища, latest или имя
#   backup fetch <имя>    расшифрованный дамп в stdout, для восстановления
#   backup list
#
# Бэкап шифруется двумя ключами: владельца (хранится не на сервере) и сервера
# (чтобы сервер мог сам проверить восстановление). Секреты только ключом владельца.
set -euo pipefail
umask 077
export LC_ALL=C

work=$(mktemp -d /work/run.XXXXXX)
pgdata=$work/pg
cleanup() {
  if [[ -f $pgdata/postmaster.pid ]]; then pg_ctl -D "$pgdata" -m immediate stop >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

say() { echo "$(date -u +%H:%M:%S) $*" >&2; }
die() { echo "ОШИБКА: $*" >&2; exit 1; }

bucket() { echo "r2:${BACKUP_BUCKET:?}"; }
r() { rclone --config /dev/null --log-level ERROR --retries 3 --low-level-retries 5 --timeout 60s --contimeout 15s "$@"; }

# Предупреждение про квантовые компьютеры выбор не меняет: SSH-ключи обычные.
encrypt() { age -e -R "$work/recipients" 2> >(grep -v pq-warning >&2 || true); }

owner_recipients() {
  [[ -n ${BACKUP_RECIPIENTS:-} ]] || die "нет ключа владельца: без него бэкап не открыть, если сервер погибнет. См. docs/SECRETS.md"
  tr ';' '\n' <<<"$BACKUP_RECIPIENTS" | sed '/^[[:space:]]*$/d'
}
server_identity() { printf '%s\n' "${BACKUP_IDENTITY:?нет ключа сервера}"; }

# --- база --------------------------------------------------------------------

# Число строк и дамп берутся из одного снимка базы, иначе правка редактора между
# двумя запросами выглядела бы как порча бэкапа.
dump() { # каталог
  local out=$1 snapshot
  coproc PSQL { psql "$DATABASE_URL" -XAtq -v ON_ERROR_STOP=1 -F $'\t' 2>&1; }
  local to=${PSQL[1]} from=${PSQL[0]} pid=$PSQL_PID line
  echo "begin isolation level repeatable read read only; select pg_export_snapshot();" >&"$to"
  IFS= read -r -t 30 -u "$from" snapshot || die "база не отвечает"
  [[ $snapshot =~ ^[0-9A-F-]+$ ]] || die "снимок базы: $snapshot"
  pg_dump "$DATABASE_URL" --snapshot="$snapshot" -Fc --no-owner --no-acl -f "$out/db.dump"
  {
    counts_sql
    echo "select 'END';"
  } >&"$to"
  # Без конвейера: в подоболочке дескрипторы coproc закрыты.
  while IFS= read -r -t 120 -u "$from" line; do
    [[ $line != END ]] || break
    [[ $line == *$'\t'* ]] || die "подсчёт строк: $line"
    echo "$line"
  done >"$work/counts"
  sort "$work/counts" >"$out/counts.tsv"
  echo '\q' >&"$to"
  wait "$pid" || true
  [[ $line == END ]] || die "подсчёт строк прервался"
  [[ -s $out/counts.tsv ]] || die "в базе нет таблиц"
}

counts_sql() {
  cat <<'SQL'
select format('select %L, count(*) from %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'm') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_'
order by 1 \gexec
SQL
}

restore_check() { # файл .age: расшифровать, поднять чистую базу, восстановить, сверить
  local file=$1 dir=$work/check diffs
  install -d "$dir"
  age -d -i <(server_identity) "$file" | tar -x -C "$dir" || die "бэкап не расшифровывается"
  [[ -s $dir/db.dump && -s $dir/counts.tsv ]] || die "в бэкапе нет дампа или числа строк"
  initdb -D "$pgdata" -U check --auth=trust --no-sync --locale=C --encoding=UTF8 >/dev/null
  pg_ctl -D "$pgdata" -w -l "$work/pg.log" -o "-c listen_addresses='' -c unix_socket_directories=$work -c fsync=off -c shared_buffers=32MB -c max_connections=5" start >/dev/null ||
    die "чистая база не поднялась: $(tail -n3 "$work/pg.log")"
  createdb -h "$work" -U check restored
  pg_restore -h "$work" -U check -d restored --no-owner --no-acl --exit-on-error "$dir/db.dump" || die "дамп не восстанавливается"
  counts_sql | psql -h "$work" -U check -d restored -XAtq -v ON_ERROR_STOP=1 -F $'\t' | sort >"$work/restored.tsv"
  diffs=$(diff "$dir/counts.tsv" "$work/restored.tsv" || true)
  [[ -z $diffs ]] || die "число строк не сошлось:"$'\n'"$diffs"
  pg_ctl -D "$pgdata" -m immediate stop >/dev/null
  rm -rf "$pgdata"
  say "восстановлено в чистую базу: таблиц $(wc -l <"$work/restored.tsv"), строк $(awk -F '\t' '{ s += $2 } END { print s }' "$work/restored.tsv"), всё сошлось"
}

cmd_run() {
  local name file month size
  name=$(date -u +%Y-%m-%dT%H%M%SZ).tar.age
  owner_recipients >"$work/recipients"
  server_identity | age-keygen -y >>"$work/recipients" || die "ключ сервера негоден"
  install -d "$work/new"
  dump "$work/new"
  file=$work/$name
  tar -c -C "$work/new" db.dump counts.tsv | encrypt >"$file" || die "шифрование: проверьте ключ владельца"
  rm -rf "$work/new"
  size=$(stat -c %s "$file")
  r copyto "$file" "$(bucket)/db/daily/$name"
  rm -f "$file"
  # Проверяем не то, что отправили, а то, что лежит в хранилище.
  r copyto "$(bucket)/db/daily/$name" "$work/back.age"
  [[ $(stat -c %s "$work/back.age") == "$size" ]] || die "в хранилище файл другого размера"
  restore_check "$work/back.age"
  month=$(date -u +%Y-%m)
  if [[ -z $(r lsf "$(bucket)/db/monthly/" --include "$month-*" 2>/dev/null || true) ]]; then
    r copyto "$work/back.age" "$(bucket)/db/monthly/$name"
    say "сохранён и как месячный"
  fi
  say "готово: db/daily/$name, $((size / 1024)) КБ"
}

latest() {
  local n
  n=$(r lsf "$(bucket)/db/daily/" | sort | tail -n1)
  [[ -n $n ]] || die "в хранилище нет ни одного бэкапа"
  echo "db/daily/$n"
}
resolve() {
  case $1 in
    latest) latest ;;
    db/daily/*.tar.age | db/monthly/*.tar.age) echo "$1" ;;
    *) die "имя вида db/daily/2026-12-25T020000Z.tar.age или latest" ;;
  esac
}

download() { # rclone может промолчать про отсутствующий файл
  r copyto "$(bucket)/$1" "$work/back.age" || die "нет $1"
  [[ -s $work/back.age ]] || die "нет $1"
}

cmd_verify() {
  local name
  name=$(resolve "${1:-latest}")
  download "$name"
  say "проверяю $name"
  restore_check "$work/back.age"
}

cmd_fetch() {
  local name
  name=$(resolve "${1:?имя}")
  download "$name"
  restore_check "$work/back.age"
  cat "$work/check/db.dump"
}

# --- медиа и секреты -----------------------------------------------------------

cmd_media() {
  local q=${R2_BUCKET_QUARANTINE:?}
  # Исходник никогда не меняется. Если изменился, это порча: не затираем ею копию.
  copy_new "$R2_BUCKET_MASTERS" masters --immutable
  copy_new "$R2_BUCKET_PROTECTED" protected
  # Файлы народного архива: до разбора заявки они существуют только здесь.
  copy_new "$q/submission" submission
}

copy_new() { # источник, папка в копии, ключи rclone
  local n
  # Папки submission нет, пока никто ничего не прислал.
  if [[ $1 == */* && -z $(r lsf "r2:${1%%/*}" --dirs-only --include "/${1#*/}/**" 2>/dev/null) ]]; then
    say "медиа $2: пока пусто"
    return 0
  fi
  # Только добавляем: удалённое на сайте в копии остаётся.
  # Сравниваем размер и сумму: время изменения хранилища округляют по-разному.
  r copy "${@:3}" --checksum --transfers 2 --checkers 4 --buffer-size 4M "r2:$1" "$(bucket)/media/$2" || die "медиа $2: копирование не прошло"
  # Каждый файл источника должен быть в копии с тем же размером и суммой.
  r check --one-way "r2:$1" "$(bucket)/media/$2" || die "копия $2 неполная"
  n=$(r lsf -R --files-only "r2:$1" | wc -l)
  say "медиа $2: в источнике $n, все есть в копии"
}

cmd_media_restore() { # только недостающее: то, что есть на сайте, не меняем
  local pair src dst n
  for pair in "masters $R2_BUCKET_MASTERS" "protected $R2_BUCKET_PROTECTED" "submission ${R2_BUCKET_QUARANTINE:?}/submission"; do
    read -r src dst <<<"$pair"
    [[ -n $(r lsf "$(bucket)/media/" --dirs-only --include "/$src/**" 2>/dev/null) ]] || { say "медиа $src: в копии пусто"; continue; }
    r copy --ignore-existing --transfers 2 --checkers 4 --buffer-size 4M "$(bucket)/media/$src" "r2:$dst" || die "медиа $src: возврат не прошёл"
    n=$(r lsf -R --files-only "$(bucket)/media/$src" | wc -l)
    say "медиа $src: все $n файлов копии есть в медиатеке"
  done
}

cmd_secrets() {
  local name
  name=$(date -u +%Y-%m-%d).env.age
  owner_recipients >"$work/recipients"
  encrypt >"$work/s.age" || die "шифрование: проверьте ключ владельца"
  [[ $(stat -c %s "$work/s.age") -gt 300 ]] || die "файл секретов пуст"
  r copyto "$work/s.age" "$(bucket)/secrets/$name"
  say "секреты сохранены, открыть может только владелец: secrets/$name"
}

cmd=${1:-}
[[ $# -eq 0 ]] || shift
case $cmd in
  run) cmd_run ;;
  media) cmd_media ;;
  media-restore) cmd_media_restore ;;
  secrets) cmd_secrets ;;
  verify) cmd_verify "$@" ;;
  fetch) cmd_fetch "$@" ;;
  list) r lsl "$(bucket)" --include 'db/**' --include 'secrets/**' | sort -k4 ;;
  *) sed -n '4,10s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
