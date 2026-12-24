#!/usr/bin/env bash
# Весь путь на настоящей ВМ с SELinux: bootstrap, установка, деплой по SSH-ключу,
# откат, антивирус с настоящими базами, замер памяти под нагрузкой.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../../.."
vm=infra/test/vm.sh
root() { "$vm" ssh "bash -eo pipefail -c $(printf '%q' "$1")"; }
[[ -n ${VM_KEEP:-} ]] || trap '"$vm" down' EXIT
for i in backend frontend clamav backup; do
  docker image inspect "goyce-$i:dev" >/dev/null || { echo "нужен образ goyce-$i:dev" >&2; exit 1; }
done
"$vm" down
"$vm" up
git ls-files -z -co --exclude-standard -- infra compose.prod.yml compose.shared.yml | tar -cz --null -T - | root 'mkdir -p /root/repo && tar xz -C /root/repo'
# Зеркало: Docker Hub ограничивает число скачиваний с адреса раннера.
root '/root/repo/infra/bootstrap/run.sh --dedicated docker >/dev/null && jq ". + {\"registry-mirrors\": [\"https://mirror.gcr.io\"]}" /etc/docker/daemon.json >/root/d && cp /root/d /etc/docker/daemon.json && systemctl restart docker && dnf -y -q install nmap-ncat audit >/dev/null 2>&1 && /root/repo/infra/bootstrap/run.sh | tail -1'
docker save goyce-backend:dev goyce-frontend:dev goyce-clamav:dev goyce-backup:dev | gzip -1 | root 'gunzip | docker load -q'
root 'cd /root/repo && THROWAWAY_MACHINE=yes TEST_SSH=1 MEASURE=1 infra/deploy/test/on_server.sh'
denied=$(root 'ausearch -m avc -ts today 2>/dev/null | grep denied || true')
[[ -z $denied ]] || { echo "FAIL: отказы SELinux: $denied" >&2; exit 1; }
[[ $("$vm" ssh getenforce) == Enforcing ]] || { echo "FAIL: SELinux не enforcing" >&2; exit 1; }
echo "ok: SELinux enforcing, отказов нет"
