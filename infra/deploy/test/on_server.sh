#!/usr/bin/env bash
# Деплой по-настоящему: на сервере, где уже прошёл bootstrap. Запускать от root
# ТОЛЬКО на одноразовой машине: тест пишет в /etc/goyce-mahali и /opt/goyce-mahali.
# Нужны локальные образы goyce-backend:dev, goyce-frontend:dev, goyce-clamav:dev, goyce-backup:dev.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ ${THROWAWAY_MACHINE:-} == yes ]] || { echo "только для одноразовой машины: THROWAWAY_MACHINE=yes" >&2; exit 1; }
die() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }
says() { local out; out=$("${@:2}" 2>&1) || true; [[ $out == *"$1"* ]]; } # says <текст> <команда>
etc=/etc/goyce-mahali
repo=127.0.0.1:5000/goyce
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sha() { printf "$1%.0s" {1..40}; }
A=$(sha a) B=$(sha b) BADMIG=$(sha c) BADAPI=$(sha d)
g=/usr/local/sbin/goyce-mahali

# --- реестр с версиями: a и b хорошие, c ломает миграцию, d не поднимается
docker rm -f test-registry >/dev/null 2>&1 || true
docker run -d --name test-registry -p 127.0.0.1:5000:5000 registry:3 >/dev/null
sleep 3
fake() { # имя, что делать при migrate
  printf 'FROM busybox:1.37\nRUN printf "#!/bin/sh\\n[ \\"\\$1\\" = migrate ] && exit %s\\nexec sleep 3600\\n" >/e && chmod +x /e\nENTRYPOINT ["/e"]\n' "$2" | docker build -q -t "$1" - >/dev/null
}
fake bad-migrate 1
fake bad-api 0
docker rm -f neighbour >/dev/null 2>&1 || true
docker run -d --name neighbour busybox:1.37 sleep 100000 >/dev/null
started=$(docker inspect -f '{{.State.StartedAt}}' neighbour)
push() { # версия, образ backend
  local v
  for v in "backend=$2" frontend=goyce-frontend:dev clamav=goyce-clamav:dev backup=goyce-backup:dev; do
    # у каждой версии свой digest, как в жизни
    printf 'FROM %s\nLABEL v=%s\n' "${v#*=}" "$1" | docker build -q -t "$repo/${v%%=*}:sha-$1" - >/dev/null
    docker push -q "$repo/${v%%=*}:sha-$1" >/dev/null
    docker rmi "$repo/${v%%=*}:sha-$1" >/dev/null
  done
}
push "$A" goyce-backend:dev
push "$B" goyce-backend:dev
push "$BADMIG" bad-migrate
push "$BADAPI" bad-api

# --- установка
infra/deploy/install.sh
says 'не изменились' infra/deploy/install.sh || die "повторная установка что-то делает"
echo "IMAGE_REPO=$repo" >"$etc/deploy.conf"
if $g deploy staging "$A" >"$tmp/o" 2>&1; then die "деплой без секретов прошёл"; fi
r2=$(openssl rand -hex 32)
printf '%s\n' staging.example.az example.az "$(sha 1 | cut -c1-32)" a@example.com "${r2:0:32}" "$r2" '' '' '' '' '' | infra/server/secrets.sh staging >/dev/null 2>&1 || true
source infra/server/lib.sh
need_env staging
for kv in TURNSTILE_SITE_KEY=site TURNSTILE_SECRET_KEY=secret R2_BUCKET_PUBLIC=t-public R2_BUCKET_PROTECTED=t-protected R2_BUCKET_MASTERS=t-masters \
  R2_BUCKET_QUARANTINE=t-quarantine R2_BUCKET_BACKUPS=t-backups R2_ENDPOINT=http://test-storage:7070; do
  env_set "$ENV_FILE" "${kv%%=*}" <<<"${kv#*=}"
done
if $g deploy staging 'latest; reboot' >"$tmp/o" 2>&1; then die "принята кривая версия"; fi
if $g deploy prod "$A" >"$tmp/o" 2>&1; then die "prod принял sha"; fi
if $g deploy staging "$(sha e)" >"$tmp/o" 2>&1; then die "принята версия без образов"; fi
grep -q 'Ничего не изменено' "$tmp/o" || die "$(cat "$tmp/o")"
[[ -z $(docker ps -q --filter label=com.docker.compose.project=goyce-mahali-staging) ]] || die "отказ что-то запустил"
ok "без секретов, с кривой версией и без образов деплой не начинается"

# --- первая версия
$g deploy staging "$A" | tee "$tmp/o" || die "первый деплой"
c=goyce-mahali-staging-caddy-1
web() { docker exec "$c" wget -q -T 30 -O - http://127.0.0.1:8080/; }
says '<html' web || die "сайт не отдаёт HTML"
docker exec "$c" wget -q -S -O /dev/null http://127.0.0.1:8080/ 2>"$tmp/h" || true
grep -qi 'x-robots-tag: noindex' "$tmp/h" || die "staging виден поисковикам: $(cat "$tmp/h")"
[[ $(docker ps --filter name=goyce-mahali- --format '{{.Ports}}' | grep -c -- '->' || true) == 0 ]] || die "есть открытые порты"
ok "первая версия работает, наружу не открыт ни один порт"

# --- изоляция
if docker exec "$c" wget -q -T 3 -O /dev/null http://example.com 2>/dev/null; then die "Caddy видит интернет"; fi
if docker exec "$c" nc -z -w 2 postgres 5432 2>/dev/null; then die "Caddy видит базу"; fi
for n in postgres api web caddy; do
  [[ $(docker inspect "goyce-mahali-staging-$n-1" -f '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CgroupParent}} {{.HostConfig.Privileged}}') == "true goyce-mahali.slice false" ]] || die "настройки $n"
done
r2=$(env_get "$ENV_FILE" R2_SECRET_ACCESS_KEY)
if grep -qF "$r2" "$tmp/o"; then die "секрет в выводе"; fi
[[ -z $(find /run/goyce-mahali -type f ! -name lock) ]] || die "временный файл с секретами остался"
ok "сети разделены, контейнеры только для чтения, секретов в выводе и на диске нет"

# --- вторая версия под нагрузкой: считаем ошибки посетителя
psql() { docker exec goyce-mahali-staging-postgres-1 psql -U goyce -d goyce -Atqc "$1"; }
psql 'create table probe(x int); insert into probe select generate_series(1,1000)'
pg_started=$(docker inspect -f '{{.State.StartedAt}}' goyce-mahali-staging-postgres-1)
(while [[ ! -f $tmp/stop ]]; do if web >/dev/null 2>&1; then echo ok; else echo bad; fi; done >"$tmp/visits") &
$g deploy staging "$B" >"$tmp/o" 2>&1 || die "вторая версия: $(cat "$tmp/o")"
touch "$tmp/stop"
wait
echo "   посетитель за время обновления: $(sort "$tmp/visits" | uniq -c | tr -s ' \n' ' ')"
[[ $(docker inspect -f '{{.State.StartedAt}}' goyce-mahali-staging-postgres-1) == "$pg_started" ]] || die "обновление перезапустило базу"
[[ $(find /var/backups/goyce-mahali/staging/before-deploy -name '*.dump' | wc -l) == 1 ]] || die "нет копии базы перед миграцией"
says "staging: $B" $g status staging || die "status"
ok "обновление: база не перезапускалась, копия перед миграцией есть"

# --- плохие версии
if $g deploy staging "$BADMIG" >"$tmp/o" 2>&1; then die "сломанная миграция принята"; fi
grep -q 'работает прежняя версия' "$tmp/o" || die "$(tail -5 "$tmp/o")"
says "staging: $B" $g status staging || die "версия изменилась"
web >/dev/null || die "сайт лёг после плохой миграции"
if HEALTH_WAIT=8 $g deploy staging "$BADAPI" >"$tmp/o" 2>&1; then die "мёртвая версия принята"; fi
grep -q "Работает прежняя, $B" "$tmp/o" || die "$(tail -15 "$tmp/o")"
web >/dev/null || die "сайт лёг после плохой версии"
ok "плохая миграция и мёртвая версия: сайт сам остался на прежней"

# --- откат
$g rollback staging >"$tmp/o" 2>&1 || die "$(cat "$tmp/o")"
says "staging: $A" $g status staging || die "откат не вернул версию"
$g rollback staging >/dev/null 2>&1
says "staging: $B" $g status staging || die "откат отката"
[[ $(psql 'select count(*) from probe') == 1000 ]] || die "данные пропали"
$g restart staging >/dev/null 2>&1 || die "restart"
$g run staging migrate status >"$tmp/o" 2>&1 || die "run: $(cat "$tmp/o")"
ok "откат одной командой туда и обратно, данные на месте"

# --- бэкап и восстановление
says 'бэкап не настроен' $g backup staging || die "бэкап без настроек"
docker rm -f test-storage >/dev/null 2>&1 || true
env_set "$ENV_FILE" BACKUP_R2_ACCESS_KEY_ID <<<"${r2:0:32}"
env_set "$ENV_FILE" BACKUP_R2_SECRET_ACCESS_KEY <<<"$r2"
docker run -d --name test-storage --network goyce-mahali-staging_out -e ROOT_ACCESS_KEY="${r2:0:32}" -e ROOT_SECRET_KEY="$r2" --entrypoint /bin/sh \
  versity/versitygw:v1.12.0 -c 'mkdir -p /data/t-masters /data/t-protected /data/t-quarantine /data/t-backups && echo foto >/data/t-masters/a.jpg && exec versitygw --port :7070 --allow-any-region posix /data' >/dev/null
ssh-keygen -q -t ed25519 -N '' -C 'owner laptop' -f "$tmp/owner"
{ echo '# ключи владельца'; cat "$tmp/owner.pub"; docker run --rm --entrypoint age-keygen goyce-backup:dev -pq=false 2>/dev/null | sed -n "s/^# public key: //p"; } >"$etc/backup-recipients.txt"
$g backup staging >"$tmp/o" 2>&1 || die "$(cat "$tmp/o")"
grep -q 'всё сошлось' "$tmp/o" || die "бэкап без сверки: $(cat "$tmp/o")"
if [[ -d /run/systemd/system ]]; then
  systemctl is-active -q goyce-mahali-backup@staging.timer || die "таймер бэкапа не включён"
  systemctl start goyce-mahali-backup@staging.service || die "бэкап через systemd: $(journalctl -u goyce-mahali-backup@staging -n 20 --no-pager)"
fi
$g verify staging >/dev/null 2>&1 || die "verify"
psql 'delete from probe where x > 10'
says 'отменено' bash -c "echo prod | $g restore staging latest" || die "восстановление без подтверждения"
[[ $(psql 'select count(*) from probe') == 10 ]] || die "отмена что-то изменила"
echo staging | $g restore staging latest >"$tmp/o" 2>&1 || die "$(cat "$tmp/o")"
[[ $(psql 'select count(*) from probe') == 1000 ]] || die "строки не вернулись"
web >/dev/null || die "сайт лёг после восстановления"
[[ $(psql "select count(*) from pg_database where datname like 'goyce_old_%'") == 1 ]] || die "прежняя база не сохранена"
[[ -z $(find /var/backups/goyce-mahali -name '.restore*') ]] || die "остался расшифрованный дамп"
ok "бэкап, таймер, восстановление: удалённые строки вернулись, прежняя база сохранена"

# --- наблюдение
$g health staging >"$tmp/o" 2>&1 || die "здоровый стек признан больным: $(cat "$tmp/o")"
docker stop goyce-mahali-staging-api-1 >/dev/null
says 'контейнер api: Exited' $g health staging || die "остановленный api не замечен"
docker start goyce-mahali-staging-api-1 >/dev/null
sleep 2
$g health staging >/dev/null 2>&1 || die "после починки всё ещё плохо"
if [[ -d /run/systemd/system ]]; then
  systemctl is-active -q goyce-mahali-monitor@staging.timer || die "таймер наблюдения не включён"
  systemctl start goyce-mahali-monitor@staging.service || die "наблюдение через systemd"
fi
ok "наблюдение: здоровый стек молчит, остановленный api замечен"

# --- ключ GitHub может только обновлять своё окружение
if id goyce-mahali >/dev/null 2>&1; then
  ssh-keygen -q -t ed25519 -N '' -f "$tmp/key"
  infra/deploy/install.sh --ci-key staging "$tmp/key.pub" >/dev/null
  infra/deploy/install.sh --ci-key staging "$tmp/key.pub" >/dev/null
  [[ $(wc -l </var/lib/goyce-mahali/.ssh/authorized_keys) == 1 ]] || die "ключ записан дважды"
  if [[ -n ${TEST_SSH:-} ]]; then
    ci() { ssh -F /dev/null -i "$tmp/key" -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR goyce-mahali@127.0.0.1 "$@" 2>&1; }
    hash=$(infra/deploy/config-hash.sh)
    ci deploy "$A" "$hash" >"$tmp/o" || die "деплой по ключу: $(cat "$tmp/o")"
    if grep -q '::warning::' "$tmp/o"; then die "ложное предупреждение о настройках"; fi
    says '::warning::Настройки' ci deploy "$B" "$(printf '0%.0s' {1..64})" || die "нет предупреждения об устаревших настройках"
    for bad in '' id 'deploy v1.0.0 x' "deploy $A $hash; id" "prod deploy $A $hash" "rollback" $'deploy\n'"$A"; do
      if ci "$bad" >"$tmp/o"; then die "разрешено: $bad"; fi
      if grep -q 'uid=' "$tmp/o"; then die "выполнена чужая команда: $bad"; fi
    done
    if ssh -F /dev/null -i "$tmp/key" -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR \
      -W 127.0.0.1:22 goyce-mahali@127.0.0.1 </dev/null 2>/dev/null | grep -ac '^SSH-' >/dev/null; then die "ключ пробрасывает порты"; fi
    ok "ключ GitHub: только обновление staging, другие команды и проброс портов закрыты"
  fi
fi

[[ $(docker inspect -f '{{.State.StartedAt}} {{.State.Running}}' neighbour) == "$started true" ]] || die "сосед задет"
docker image inspect busybox:1.37 >/dev/null || die "удалён чужой образ"
left=$(docker image ls --format '{{.Repository}}' | grep -c "^$repo/backend" || true)
((left <= 2)) || die "старые образы не убираются: $left"
ok "сосед не тронут, старые свои образы убраны"
$g status
if [[ -n ${MEASURE:-} ]]; then infra/deploy/test/measure.sh; fi

# --- учебная авария: сервера больше нет, есть только хранилище и SSH-ключ владельца
$g backup staging >/dev/null 2>&1 || die "бэкап перед аварией"
$g stop staging >/dev/null 2>&1
docker cp -q test-storage:/data/t-backups/secrets "$tmp/secrets"
docker network disconnect goyce-mahali-staging_out test-storage
docker ps -aq --filter label=com.docker.compose.project=goyce-mahali-staging | xargs -r docker rm -f >/dev/null
docker volume rm goyce-mahali-staging_pg goyce-mahali-staging_api_tmp goyce-mahali-staging_backup_work >/dev/null
docker network rm goyce-mahali-staging_db goyce-mahali-staging_inner goyce-mahali-staging_out >/dev/null
mv "$etc/staging.env" "$tmp/lost.env"
mv /opt/goyce-mahali/state/staging "$tmp/lost-state"
docker run --rm -v "$tmp:/k:ro,z" --user 0 --entrypoint sh goyce-backup:dev -c 'age -d -i /k/owner /k/secrets/*.env.age' >"$tmp/found.env" || die "SSH-ключ владельца не открывает секреты"
cmp "$tmp/found.env" "$tmp/lost.env" || die "секреты вернулись не те"
install -m 600 "$tmp/found.env" "$etc/staging.env"
$g deploy staging "$B" >"$tmp/o" 2>&1 || die "деплой на пустой сервер: $(cat "$tmp/o")"
docker network connect goyce-mahali-staging_out test-storage
echo staging | $g restore staging latest >"$tmp/o" 2>&1 || die "$(cat "$tmp/o")"
[[ $(psql 'select count(*) from probe') == 1000 ]] || die "данные не вернулись"
web >/dev/null || die "сайт не поднялся"
ok "авария: сервер стёрт, секреты и база подняты из хранилища ключом владельца"
echo "Деплой исправен."
