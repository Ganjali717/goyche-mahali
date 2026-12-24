#!/usr/bin/env bash
# Приложение вместе с S3 и настоящим ClamAV: файл из формы «Поделитесь» проверяется
# и попадает в карантин, заражённый не принимается, а при лежащем антивирусе ждёт.
# Нужны образы goyce-backend:dev и goyce-clamav:dev и доступ к базам ClamAV
# (или том с базами в CLAMAV_DB).
set -euo pipefail
p=goyce-media-test
tmp=$(mktemp -d)
db=${CLAMAV_DB:-$p-db}
cleanup() {
  docker rm -fv $p-pg $p-s3 $p-clam $p-api >/dev/null 2>&1 || true
  docker network rm $p >/dev/null 2>&1 || true
  if [[ -z ${CLAMAV_DB:-} ]]; then docker volume rm $p-db >/dev/null 2>&1 || true; fi
  rm -rf -- "${tmp:?}"
}
trap cleanup EXIT
die() { echo "FAIL: $*" >&2; docker logs --tail 15 $p-api >&2 || true; exit 1; }
ok() { echo "ok: $*"; }
ak=$(openssl rand -hex 10)
sk=$(openssl rand -hex 20)
docker network create $p >/dev/null
docker run -d --name $p-pg --network $p -e POSTGRES_USER=goyce -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-alpine >/dev/null
docker run -d --name $p-s3 --network $p -e ROOT_ACCESS_KEY="$ak" -e ROOT_SECRET_KEY="$sk" --entrypoint /bin/sh versity/versitygw:v1.12.0 \
  -c 'mkdir -p /data/m-public /data/m-protected /data/m-masters /data/m-quarantine && exec versitygw --port :7070 --allow-any-region posix /data' >/dev/null
docker run -d --name $p-clam --network $p --network-alias clamav --memory 1280m --read-only --tmpfs /tmp --cap-drop ALL -v "$db:/var/lib/clamav" goyce-clamav:dev >/dev/null
for _ in $(seq 60); do docker exec $p-pg pg_isready -q -U goyce -h 127.0.0.1 && break; sleep 0.5; done
for _ in $(seq 90); do docker exec $p-clam sh -c 'test -e /var/lib/clamav/main.cvd -o -e /var/lib/clamav/main.cld' && break; sleep 4; done
# Своя подпись: EICAR узнаётся только в начале файла, а форма берёт лишь снимки и документы.
docker run --rm -u 0 -v "$db:/d" busybox:1.37 sh -c "echo 'Goyce.Test:0:*:$(printf goyce-virus-test | od -An -tx1 | tr -d ' \n')' >/d/goyce-test.ndb && chmod 644 /d/goyce-test.ndb"

env=(-e APP_ENV=development -e "DATABASE_URL=postgres://goyce@$p-pg:5432/goyce?sslmode=disable" -e PUBLIC_URL=http://site.test
  -e STORAGE_DRIVER=r2 -e "R2_ENDPOINT=http://$p-s3:7070" -e "R2_ACCESS_KEY_ID=$ak" -e "R2_SECRET_ACCESS_KEY=$sk"
  -e R2_BUCKET_PUBLIC=m-public -e R2_BUCKET_PROTECTED=m-protected -e R2_BUCKET_MASTERS=m-masters -e R2_BUCKET_QUARANTINE=m-quarantine
  -e CLAMAV_ADDR=clamav:3310)
docker run --rm --network $p "${env[@]}" goyce-backend:dev migrate up >/dev/null 2>&1 || die "миграции"
docker run -d --name $p-api --network $p --read-only --cap-drop ALL -v /tmp "${env[@]}" goyce-backend:dev serve >/dev/null
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $p-api)
for _ in $(seq 50); do curl -fsS --noproxy '*' -o /dev/null "http://$ip:8080/readyz" 2>/dev/null && break; sleep 0.2; done

python3 - "$tmp" <<'PY'
import struct, sys, zlib
def png(text):
    c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    raw = b"".join(b"\0" + bytes((x * y) % 256 for x in range(192)) for y in range(64))
    return b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", 64, 64, 8, 2, 0, 0, 0)) + c(b"tEXt", b"Comment\0" + text) + c(b"IDAT", zlib.compress(raw)) + c(b"IEND", b"")
open(sys.argv[1] + "/clean.png", "wb").write(png(b"kend"))
open(sys.argv[1] + "/bad.png", "wb").write(png(b"goyce-virus-test"))
PY
send() { # файл -> код ответа, тело в $tmp/out
  curl -sS --noproxy '*' -m 120 -o "$tmp/out" -w '%{http_code}' -H 'Origin: http://site.test' -F kind=photo -F name=Ali -F contact=ali@example.com \
    -F village=Zod -F body=Shekil -F lang=az -F consent=true -F "file=@$1;type=image/png" "http://$ip:8080/api/v1/submissions"
}
sql() { docker exec $p-pg psql -U goyce -d goyce -Atqc "$1"; }
files() { docker exec $p-s3 sh -c 'find /data/m-quarantine -type f | wc -l'; }

code=$(send "$tmp/clean.png")
[[ $code == 201 ]] || die "чистый снимок: $code $(cat "$tmp/out")"
[[ $(files) == 1 && $(sql 'select scan from submission order by id desc limit 1') == clean ]] || die "чистый снимок не лёг в карантин: $(files), $(sql 'select scan from submission')"
ok "чистый снимок проверен ClamAV и лежит в S3"

code=$(send "$tmp/bad.png")
[[ $code == 4* && $(files) == 1 ]] || die "заражённый снимок принят: $code, файлов $(files)"
ok "заражённый снимок отклонён ($code), в хранилище не попал"

docker stop $p-clam >/dev/null
code=$(send "$tmp/clean.png")
[[ $code == 201 && $(sql 'select scan from submission order by id desc limit 1') == pending ]] || die "без антивируса: $code $(cat "$tmp/out")"
docker start $p-clam >/dev/null
docker restart $p-api >/dev/null # повторная проверка идёт сразу при запуске
for _ in $(seq 60); do [[ $(sql 'select scan from submission order by id desc limit 1') == clean ]] && break; sleep 1; done
[[ $(sql 'select scan from submission order by id desc limit 1') == clean ]] || die "ожидавший файл не перепроверен"
ok "антивирус лежал: файл дождался и проверен потом"
echo "Приложение, S3 и ClamAV работают вместе."
