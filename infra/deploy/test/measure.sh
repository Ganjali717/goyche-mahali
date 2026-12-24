#!/usr/bin/env bash
# Сколько памяти занимает стек: в покое, под нагрузкой, при проверке файла антивирусом.
# Запускать на сервере, где работает staging и cgroup v2. Печатает таблицу Markdown.
set -euo pipefail
p=goyce-mahali-staging
slice=/sys/fs/cgroup/goyce.slice/goyce-mahali.slice
mb() { echo $(($1 / 1048576)); }
cg() { docker inspect -f '{{.Id}}' "$1" | sed "s#.*#$slice/docker-&.scope#"; }
own() { awk '$1 == "anon" || $1 == "kernel" || $1 == "shmem" { s += $2 } END { print int(s / 1048576) }' "$1/memory.stat"; }

declare -A idle load
names=("$p-postgres-1" "$p-api-1" "$p-web-1" "$p-caddy-1" goyce-mahali-shared-clamav-1)
for n in "${names[@]}"; do idle[$n]=$(own "$(cg "$n")"); done
total_idle=$(own "$slice")

for _ in $(seq 25); do
  docker exec "$p-caddy-1" sh -c 'i=0; while [ $i -lt 60 ]; do for u in / /az /api/v1/villages /healthz; do wget -q -T 20 -O /dev/null http://127.0.0.1:8080$u; done; i=$((i+1)); done' >/dev/null 2>&1 &
done
peak_total=0
while [[ -n $(jobs -rp) ]]; do
  for n in "${names[@]}"; do v=$(own "$(cg "$n")"); ((v <= ${load[$n]:-0})) || load[$n]=$v; done
  v=$(own "$slice")
  ((v <= peak_total)) || peak_total=$v
  sleep 0.5
done

# Проверка настоящего файла: посредник поднимает clamd с полной базой.
for _ in $(seq 60); do
  docker exec goyce-mahali-shared-clamav-1 sh -c 'test -e /var/lib/clamav/main.cvd -o -e /var/lib/clamav/main.cld' && break
  sleep 5
done
start=$SECONDS
# shellcheck disable=SC2016
answer=$(printf '%s%s' 'X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR' '-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' | timeout 200 docker run --rm -i --network goyce-mahali-scan busybox:1.37 sh -c '{ printf "zINSTREAM\0\0\0\0\104"; cat; printf "\0\0\0\0"; sleep 90; } | nc clamav 3310 & sleep 80; kill %1 2>/dev/null; true' | tr -d '\0')
[[ $answer == *FOUND* ]] || { echo "FAIL: ClamAV: $answer" >&2; docker logs --tail 20 goyce-mahali-shared-clamav-1 >&2; exit 1; }
scan_peak=$(own "$(cg goyce-mahali-shared-clamav-1)")
total_scan=$(own "$slice")
echo "антивирус нашёл EICAR ($((SECONDS - start)) с вместе с ожиданием теста)"

echo "| Сервис | Лимит, МБ | В покое | Под нагрузкой |"
echo "|---|---|---|---|"
for n in "${names[@]}"; do
  limit=$(mb "$(docker inspect -f '{{.HostConfig.Memory}}' "$n")")
  s=${n#goyce-mahali-*-}
  l=${load[$n]}
  if [[ $s == clamav-1 ]]; then l="$scan_peak при проверке файла"; fi
  echo "| ${s%-1} | $limit | ${idle[$n]} | $l |"
done
echo "| **весь slice** | $(mb "$(<"$slice/memory.max")") | $total_idle | $peak_total, с антивирусом $total_scan |"
echo "Архитектура: $(uname -m). Без кэша файлов: ядро отдаёт его первым."
oom=$(awk '$1 == "oom_kill" { print $2 }' "$slice/memory.events")
((oom == 0)) || { echo "FAIL: ядро убивало процессы в slice: $oom" >&2; exit 1; }
