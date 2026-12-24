#!/usr/bin/env bash
# Проверка локального стека: база, хранилище, маршруты Caddy. Приложение
# заменяют заглушки. Свой проект, свои порты и чистые тома: ваш стек не тронет.
#   smoke.sh [--clamav]
set -euo pipefail
cd "$(dirname "$0")/../.."

export COMPOSE_PROJECT_NAME=goyce-smoke
export DEV_PG_PORT=25432 DEV_S3_PORT=27070 DEV_HTTP_PORT=28088 DEV_CLAMAV_PORT=23310
export DEV_API_UPSTREAM=host.docker.internal:28080 DEV_WEB_UPSTREAM=host.docker.internal:23000
R2_ACCESS_KEY_ID=$(openssl rand -hex 10)
R2_SECRET_ACCESS_KEY=$(openssl rand -hex 20)
export R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY

dc() { docker compose -f compose.dev.yml "$@"; }
tmp=$(mktemp -d)
stub_pid=
cleanup() {
  [[ -z $stub_pid ]] || kill "$stub_pid" 2>/dev/null || true
  dc --profile scan down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
ok() { echo "ok: $*"; }
die() { echo "FAIL: $*" >&2; dc logs --tail 8 >&2 || true; exit 1; }

dc up -d --wait --quiet-pull 2>/dev/null || die "стек не поднялся"

ver=$(dc exec -T postgres psql -U goyce -d goyce_dev -Atc 'create extension pg_trgm; show server_version_num' | tail -n1)
[[ $ver == 18* ]] || die "ожидался PostgreSQL 18, получен $ver"
ok "PostgreSQL 18, pg_trgm"

s3() { # метод, путь, доп. аргументы curl
  local m=$1 p=$2
  shift 2
  # Ключи передаём через файл настроек, чтобы их не было в списке процессов.
  curl -sS --noproxy '*' -o "$tmp/out" -w '%{http_code}' -X "$m" \
    --aws-sigv4 'aws:amz:auto:s3' -K <(printf 'user = "%s:%s"\n' "$R2_ACCESS_KEY_ID" "$R2_SECRET_ACCESS_KEY") \
    "$@" "http://127.0.0.1:$DEV_S3_PORT$p"
}
head -c 200000 /dev/urandom >"$tmp/file"
for b in public protected masters quarantine; do
  [[ $(s3 PUT "/goyce-mahali-$b/dir/a.bin" --data-binary "@$tmp/file") == 200 ]] || die "запись в $b: $(cat "$tmp/out")"
  [[ $(s3 GET "/goyce-mahali-$b/dir/a.bin") == 200 ]] || die "чтение из $b"
  cmp -s "$tmp/file" "$tmp/out" || die "в $b файл изменился"
  [[ $(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' "http://127.0.0.1:$DEV_S3_PORT/goyce-mahali-$b/dir/a.bin") == 403 ]] ||
    die "$b открыт без подписи"
done
ok "S3: четыре бакета, регион auto, без подписи 403"

base=http://127.0.0.1:$DEV_HTTP_PORT
get() { curl -sS --noproxy '*' -D "$tmp/h" -o "$tmp/out" -w '%{http_code}' "$@"; }
[[ $(get "$base/") == 502 ]] || die "без приложения ожидался 502"

node -e '
  const http = require("http");
  for (const [name, port] of [["api", 28080], ["web", 23000]])
    http.createServer((q, r) => {
      r.setHeader("X-Powered-By", "stub");
      r.end(JSON.stringify({ name, url: q.url, ip: q.headers["x-real-ip"], xff: q.headers["x-forwarded-for"] }));
    }).listen(port, "0.0.0.0");
' &
stub_pid=$!
for _ in $(seq 50); do [[ $(get "$base/" || true) == 200 ]] && break; sleep 0.2; done

route() { # путь, ожидаемое приложение
  [[ $(get "$base$1") == 200 && $(jq -r .name "$tmp/out") == "$2" ]] || die "$1 должен идти в $2: $(cat "$tmp/out")"
}
route / web
route /cms/people web
route /api/v1/villages api
route /api/cms/v1/people api
route /healthz api
route /media/x.jpg api
route /sitemap.xml api
[[ $(get "$base/readyz") == 404 ]] || die "/readyz виден снаружи"
ok "маршруты Caddy"

get -H 'Cf-Connecting-Ip: 203.0.113.7' -H 'X-Forwarded-For: 198.51.100.1' "$base/api/v1/x?s=SIGNATURE&q=kend" >/dev/null
[[ $(jq -r '.ip + " " + .xff' "$tmp/out") == "203.0.113.7 203.0.113.7" ]] || die "адрес посетителя: $(cat "$tmp/out")"
grep -qi '^x-content-type-options: nosniff' "$tmp/h" || die "нет nosniff"
grep -qi '^content-security-policy:' "$tmp/h" || die "нет CSP"
if grep -qiE '^(server|x-powered-by|strict-transport-security):' "$tmp/h"; then die "лишние заголовки: $(cat "$tmp/h")"; fi
sleep 1
logs=$(dc logs --no-log-prefix caddy)
grep -q 'q=kend' <<<"$logs" || die "запроса нет в логе"
if grep -qE 'SIGNATURE|203\.0\.113\.7' <<<"$logs"; then die "в лог попали подпись или адрес посетителя"; fi
ok "адрес посетителя, заголовки, чистый лог"

if [[ ${1:-} == --clamav ]]; then
  dc --profile scan up -d --wait --wait-timeout 420 --quiet-pull clamav 2>/dev/null || die "ClamAV не поднялся"
  # EICAR собираем из частей, чтобы антивирусы не ругались на сам скрипт.
  # shellcheck disable=SC2016
  eicar='X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR''-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
  answer=$(printf '%s' "$eicar" | dc exec -T clamav clamdscan --no-summary - || true)
  grep -q FOUND <<<"$answer" || die "ClamAV не нашёл EICAR: $answer"
  ok "ClamAV нашёл EICAR"
fi
echo "Стек исправен."
