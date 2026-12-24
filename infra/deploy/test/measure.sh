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
for n in "${names[@]}"; do
  idle[$n]=$(own "$(cg "$n")")
  load[$n]=${idle[$n]}
done
total_idle=$(own "$slice")

caddy_ip=$(docker inspect -f '{{(index .NetworkSettings.Networks "goyce-mahali-staging_inner").IPAddress}}' "$p-caddy-1")
python3 - "$caddy_ip" <<'PY' &
# 25 посетителей без пауз, 30 секунд
import collections, http.client, sys, threading, time
paths = ["/", "/az", "/ru", "/api/v1/villages", "/api/v1/people", "/sitemap.xml"]
codes, end = collections.Counter(), time.time() + 30
def visitor(n):
    while time.time() < end:
        for p in paths:
            try:
                c = http.client.HTTPConnection(sys.argv[1], 8080, timeout=30)
                c.request("GET", p)
                r = c.getresponse()
                r.read()
                codes[r.status // 100] += 1
            except Exception:
                codes["сбой"] += 1
ts = [threading.Thread(target=visitor, args=(i,)) for i in range(25)]
[t.start() for t in ts]
[t.join() for t in ts]
total = sum(codes.values())
print(f"нагрузка: {total} запросов за 30 с, {total / 30:.0f} в секунду, ответы {dict(codes)}")
assert not codes[5] and not codes["сбой"], codes
PY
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
ip=$(docker inspect -f '{{(index .NetworkSettings.Networks "goyce-mahali-scan").IPAddress}}' goyce-mahali-shared-clamav-1)
python3 - "$ip" <<'PY' || { docker logs --tail 15 goyce-mahali-shared-clamav-1; cat "$slice/memory.events" "$(cg goyce-mahali-shared-clamav-1)/memory.events"; exit 1; } >&2
import os, socket, struct, sys, time
def scan(chunks):
    s = socket.create_connection((sys.argv[1], 3310), 10)
    s.settimeout(290)
    s.sendall(b"zINSTREAM\0")
    for c in chunks:
        s.sendall(struct.pack(">I", len(c)) + c)
    s.sendall(bytes(4))
    return s.recv(4096)
def scan_twice(make):  # второй раз по уже загруженным базам
    scan(make())
    return scan(make())
t = time.time()
r = scan([b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR" + b"-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"])
assert b"FOUND" in r, r
print(f"антивирус нашёл EICAR за {time.time() - t:.0f} с вместе с запуском clamd")
b, t = os.urandom(1 << 20), time.time()
r = scan_twice(lambda: (b for _ in range(300)))
assert r.endswith(b" OK\0"), r
print(f"файл 300 МБ проверен дважды за {time.time() - t:.0f} с")
PY
scan_peak=$(own "$(cg goyce-mahali-shared-clamav-1)")
total_scan=$(own "$slice")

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
