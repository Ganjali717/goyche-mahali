#!/usr/bin/env bash
# Только чтение: хватит ли места и памяти, есть ли Docker, что на сервере чужое.
# Не хватает: останавливаемся до первого изменения.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

mb() { awk -v k="$1:" '$1 == k { print int($2 / 1024) }' /proc/meminfo; }

# Если стек уже работает, его память свободна для него самого.
ours=0
current=$(systemctl show "$SLICE" --property=MemoryCurrent --value 2>/dev/null || true)
if [[ $current =~ ^[0-9]+$ ]]; then ours=$((current / 1048576)); fi
avail=$(mb MemAvailable)
echo "  память: всего $(mb MemTotal) МБ, доступно $avail МБ, занято нашим стеком $ours МБ, нужно $STACK_MB МБ"
echo "  подкачка: всего $(mb SwapTotal) МБ, свободно $(mb SwapFree) МБ"

docker_dir=/var/lib/docker
[[ -d $docker_dir ]] || docker_dir=/var/lib
disk=$(df -Pm "$docker_dir" | awk 'NR == 2 { print $4 }')
echo "  диск: свободно $disk МБ, нужно $DISK_MB МБ"

((avail + ours >= STACK_MB)) || die "не хватает памяти: доступно $((avail + ours)) МБ из $STACK_MB. Ничего не изменено"
((disk >= DISK_MB)) || die "не хватает места на диске: $disk МБ из $DISK_MB. Ничего не изменено"

[[ $DEDICATED == 0 ]] || exit 0

command -v docker >/dev/null || die "Docker не установлен. На общем сервере его ставит владелец сервера, на своём: run.sh --dedicated"
docker info >/dev/null 2>&1 || die "Docker установлен, но не отвечает. Сам не запускаю: это может поднять чужие контейнеры"
compose=$(docker compose version --short 2>/dev/null || true)
if [[ $(printf '2.24.0\n%s\n' "${compose#v}" | sort -V | head -n1) != 2.24.0 ]]; then
  die "нужен Docker Compose 2.24 или новее, здесь: ${compose:-нет}"
fi
[[ $(docker info --format '{{.CgroupVersion}} {{.CgroupDriver}}') == "2 systemd" ]] ||
  die "нужны cgroup v2 и драйвер systemd: без них не ограничить память всего стека"

echo "  чужие контейнеры (не трогаем):"
foreign=$(foreign_containers)
while IFS= read -r l; do echo "    ${l:-нет}"; done <<<"$foreign"

# Отличия от рекомендаций только показываем: сервер не наш целиком.
note() { echo "  к сведению: $*"; }
sshd_conf=$(sshd -T 2>/dev/null || true)
if grep -qx 'passwordauthentication yes' <<<"$sshd_conf"; then note "SSH пускает по паролю"; fi
if grep -qE '^permitrootlogin (yes|without-password|prohibit-password)$' <<<"$sshd_conf"; then note "root может входить по SSH"; fi
allow=$(grep -E '^allow(users|groups) ' <<<"$sshd_conf" || true)
if [[ -n $allow ]]; then note "SSH пускает только избранных (${allow//$'\n'/; }). Для деплоя добавьте туда $PROJECT_USER"; fi
if command -v getenforce >/dev/null && [[ $(getenforce) != Enforcing ]]; then note "SELinux: $(getenforce)"; fi
if ! systemctl is-active --quiet dnf-automatic.timer dnf-automatic-install.timer unattended-upgrades.service 2>/dev/null; then
  note "автоматические обновления безопасности не найдены"
fi
if (($(mb SwapTotal) == 0)); then note "подкачки нет: при проверке файлов антивирусом запаса не будет"; fi
