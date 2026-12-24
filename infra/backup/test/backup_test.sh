#!/usr/bin/env bash
# Бэкап и восстановление на настоящих PostgreSQL и S3. Нужен образ goyce-backup:dev,
# а с goyce-backend:dev проверяется настоящая схема с импортированными данными.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../../.."
p=goyce-backup-test
tmp=$(mktemp -d)
cleanup() {
  docker rm -fv $p-pg $p-s3 >/dev/null 2>&1 || true
  docker network rm $p >/dev/null 2>&1 || true
  docker volume rm $p-work >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
die() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }
cleanup
mkdir -p "$tmp"
docker network create --internal $p >/dev/null

ak=$(openssl rand -hex 10)
sk=$(openssl rand -hex 20)
docker run -d --name $p-pg --network $p -e POSTGRES_USER=goyce -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-alpine >/dev/null
docker run -d --name $p-s3 --network $p -e ROOT_ACCESS_KEY="$ak" -e ROOT_SECRET_KEY="$sk" --entrypoint /bin/sh \
  versity/versitygw:v1.12.0 -c 'mkdir -p /data/m-masters /data/m-protected /data/m-quarantine /data/m-backups && exec versitygw --port :7070 --allow-any-region posix /data' >/dev/null
for _ in $(seq 60); do docker exec $p-pg pg_isready -q -U goyce -h 127.0.0.1 && break; sleep 0.5; done
db="postgres://goyce@$p-pg:5432/goyce?sslmode=disable"
psql() { docker exec -i $p-pg psql -U goyce -d goyce -Atq -v ON_ERROR_STOP=1; }
s3() { docker exec -i $p-s3 "$@"; }

tool() { docker run --rm --entrypoint "$1" goyce-backup:dev "${@:2}"; }
owner=$(tool age-keygen -pq=false 2>/dev/null)
server=$(tool age-keygen -pq=false 2>/dev/null)
owner_id=$(grep SECRET <<<"$owner")
server_id=$(grep SECRET <<<"$server")
recipient=$(sed -n 's/^# public key: //p' <<<"$owner")
# Второй ключ владельца: обычный SSH, с комментарием, как в ~/.ssh/id_ed25519.pub
ssh-keygen -q -t ed25519 -N '' -C 'owner laptop' -f "$tmp/ssh"
cat >"$tmp/env" <<EOF
DATABASE_URL=$db
BACKUP_BUCKET=m-backups
BACKUP_IDENTITY=$server_id
BACKUP_RECIPIENTS=$recipient;$(<"$tmp/ssh.pub")
R2_BUCKET_MASTERS=m-masters
R2_BUCKET_PROTECTED=m-protected
R2_BUCKET_QUARANTINE=m-quarantine
RCLONE_CONFIG_R2_TYPE=s3
RCLONE_CONFIG_R2_PROVIDER=Other
RCLONE_CONFIG_R2_ENDPOINT=http://$p-s3:7070
RCLONE_CONFIG_R2_REGION=auto
RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
RCLONE_CONFIG_R2_ACCESS_KEY_ID=$ak
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$sk
EOF
backup() { docker run --rm -i --network $p --read-only --cap-drop ALL --security-opt no-new-privileges --memory 256m --tmpfs /tmp -v $p-work:/work --env-file "$tmp/env" "${EXTRA[@]}" goyce-backup:dev "$@"; }
EXTRA=()
fails() { # текст, команда
  local out
  if out=$("${@:2}" 2>&1); then die "должно было упасть: ${*:2}"; fi
  [[ $out == *"$1"* ]] || die "ожидалось «$1», получено: $out"
}

# --- данные
fails 'в базе нет таблиц' backup run
if docker image inspect goyce-backend:dev >/dev/null 2>&1; then
  goyce() { docker run --rm --network $p -e APP_ENV=development -e DATABASE_URL="$db" goyce-backend:dev "$@" >/dev/null 2>&1; }
  goyce migrate up || die "миграции"
  goyce import || echo "   импорт не выполнен, проверяю на схеме без данных"
fi
psql <<'SQL'
create schema extra;
create table extra."Странное имя" (id int generated always as identity primary key, t text);
insert into extra."Странное имя" (t) select 'Göyçə ' || g from generate_series(1, 5000) g;
create table blobs (b bytea);
insert into blobs select decode(repeat(md5(g::text), 300), 'hex') from generate_series(1, 200) g;
SQL

# --- полный круг, пока редактор продолжает писать
(for i in $(seq 200); do echo "insert into extra.\"Странное имя\" (t) values ('во время бэкапа $i');"; done | psql) &
backup run 2>&1 | tee "$tmp/o"
wait
grep -q 'всё сошлось' "$tmp/o" || die "нет сверки"
backup verify 2>/dev/null || die "verify"
[[ $(backup list | grep -c 'db/daily/') == 1 && $(backup list | grep -c 'db/monthly/') == 1 ]] || die "$(backup list)"
file=$(s3 sh -c 'ls /data/m-backups/db/daily')
s3 cat "/data/m-backups/db/daily/$file" >"$tmp/b.age"
if grep -aq 'Göyçə\|PGDMP' "$tmp/b.age"; then die "бэкап не зашифрован"; fi
[[ $(docker run --rm -v $p-work:/w busybox:1.37 find /w -type f | wc -l) == 0 ]] || die "на диске остались незашифрованные файлы"
ok "снят во время записи, зашифрован, скачан обратно, восстановлен, строки сошлись"

# --- ключи
names=$(docker run --rm -i --entrypoint sh -e K="$owner_id" goyce-backup:dev -c 'echo "$K" >/tmp/k; cat >/tmp/f; age -d -i /tmp/k /tmp/f | tar -t' <"$tmp/b.age")
[[ $names == *db.dump* ]] || die "ключ владельца не открывает бэкап"
chmod 755 "$tmp"
docker run --rm -v "$tmp:/k:ro,z" --user 0 --entrypoint sh goyce-backup:dev -c 'age -d -i /k/ssh /k/b.age | tar -t' >"$tmp/names" || die "SSH-ключ владельца не открывает бэкап"
grep -q db.dump "$tmp/names" || die "SSH-ключ: в архиве нет дампа"
echo 'TOTP_KEY=проверка-секретов-длиннее-чем-ничего' | backup secrets 2>/dev/null
s3 sh -c 'cat /data/m-backups/secrets/*' >"$tmp/s.age"
opens() { docker run --rm -i --entrypoint sh -e K="$1" goyce-backup:dev -c 'echo "$K" >/tmp/k; cat >/tmp/f; age -d -i /tmp/k /tmp/f' <"$tmp/s.age" 2>/dev/null; }
[[ $(opens "$owner_id") == TOTP_KEY=* ]] || die "владелец не открывает секреты"
if opens "$server_id" >/dev/null; then die "сервер может открыть копию секретов"; fi
ok "бэкап открывают владелец и сервер, секреты только владелец"

# --- проверка обязана замечать порчу
EXTRA=(-e BACKUP_RECIPIENTS=)
fails 'нет ключа владельца' backup run
EXTRA=(-e "BACKUP_RECIPIENTS=age1испорчен")
fails 'проверьте ключ владельца' backup run
EXTRA=(-e "BACKUP_IDENTITY=$owner_id")
backup verify 2>/dev/null || die "ключом владельца тоже должно проверяться"
EXTRA=(-e "BACKUP_IDENTITY=$(tool age-keygen -pq=false 2>/dev/null | grep SECRET)")
fails 'не расшифровывается' backup verify
EXTRA=()
s3 sh -c "cd /data/m-backups/db/daily && head -c 20000 $file >z && cp z 9999-short.tar.age && rm z"
fails 'не расшифровывается' backup verify
s3 rm /data/m-backups/db/daily/9999-short.tar.age
# Дамп целый, но в нём не хватает одной строки: такое ловит только сверка.
docker run --rm -i --entrypoint sh -e K="$server_id" goyce-backup:dev -c '
  cd /tmp && echo "$K" >k && cat >f && age -d -i k f | tar -x && sed -i "s/^public.blobs\t200$/public.blobs\t201/" counts.tsv &&
  tar -c db.dump counts.tsv | age -r $(age-keygen -y k)' <"$tmp/b.age" >"$tmp/less.age"
s3 sh -c 'cat >/data/m-backups/db/daily/9999-less.tar.age' <"$tmp/less.age"
fails 'число строк не сошлось' backup verify
s3 rm /data/m-backups/db/daily/9999-less.tar.age
fails 'нет db/daily/нет.tar.age' backup verify db/daily/нет.tar.age
ok "обрезанный файл, чужой ключ и потерянная строка замечены"

# --- восстановление в базу
backup fetch latest 2>/dev/null >"$tmp/d"
docker exec $p-pg createdb -U goyce again
docker exec -i $p-pg pg_restore -U goyce -d again --no-owner --exit-on-error <"$tmp/d"
[[ $(docker exec $p-pg psql -U goyce -d again -Atc 'select count(*) from blobs') == 200 ]] || die "fetch"
ok "дамп из хранилища разворачивается в новую базу"

# --- медиа
s3 sh -c 'mkdir -p /data/m-masters/2026 && head -c 300000 /dev/urandom >"/data/m-masters/2026/şəkil 1.jpg" && head -c 1000 /dev/urandom >/data/m-protected/a.webp'
backup media 2>&1 | sed 's/^/   /'
s3 sh -c 'mkdir -p /data/m-quarantine/submission/7 /data/m-quarantine/upload/x && echo nene >/data/m-quarantine/submission/7/ailə.jpg && echo part >/data/m-quarantine/upload/x/00001'
backup media 2>&1 | sed 's/^/   /'
s3 test -f /data/m-backups/media/submission/7/ailə.jpg || die "файл заявки не скопирован"
if s3 test -e /data/m-backups/media/submission/x -o -e /data/m-backups/media/upload; then die "скопированы части загрузок"; fi
s3 cmp '/data/m-masters/2026/şəkil 1.jpg' '/data/m-backups/media/masters/2026/şəkil 1.jpg' || die "копия отличается"
s3 rm '/data/m-masters/2026/şəkil 1.jpg'
backup media >/dev/null 2>&1
s3 test -f '/data/m-backups/media/masters/2026/şəkil 1.jpg' || die "удаление на сайте стёрло копию"
s3 sh -c 'echo испорчен >"/data/m-masters/2026/şəkil 1.jpg"'
if backup media >/dev/null 2>&1; then die "порча исходника не замечена"; fi
[[ $(s3 stat -c %s '/data/m-backups/media/masters/2026/şəkil 1.jpg') == 300000 ]] || die "порча исходника затёрла копию"
# Медиатека пропала: копия возвращает всё, а то, что уцелело, не трогает.
s3 sh -c 'rm -r /data/m-protected/a.webp /data/m-quarantine/submission'
backup media-restore 2>/dev/null || die "media-restore"
s3 cmp /data/m-protected/a.webp /data/m-backups/media/protected/a.webp || die "файл не вернулся"
s3 test -f /data/m-quarantine/submission/7/ailə.jpg || die "файл заявки не вернулся"
[[ $(s3 cat '/data/m-masters/2026/şəkil 1.jpg') == испорчен ]] || die "возврат переписал существующий файл"
ok "медиа: копия полная, удаление и порча источника её не трогают, пропавшее возвращается"
echo "Бэкапы исправны."
