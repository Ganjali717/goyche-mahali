#!/usr/bin/env bash
# Пакеты, время, SELinux.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

# curl бывает из пакета curl или curl-minimal, они исключают друг друга.
command -v curl >/dev/null || ensure_packages curl
ensure_packages tar gnupg2 jq iproute openssl policycoreutils-python-utils chrony logrotate

ensure_service chronyd.service

if [[ $(readlink -f /etc/localtime) != /usr/share/zoneinfo/UTC && $(readlink -f /etc/localtime) != /usr/share/zoneinfo/Etc/UTC ]]; then
  ln -sfn /usr/share/zoneinfo/UTC /etc/localtime
  changed "часовой пояс UTC"
fi

# SELinux остаётся включённым. Выключенный сам не включаем: нужна переразметка
# файлов и перезагрузка, это решает человек.
case $(getenforce) in
  Enforcing) ;;
  Permissive)
    setenforce 1
    changed "SELinux переведён в enforcing"
    ;;
  Disabled) in_container || die "SELinux выключен. Включите его в /etc/selinux/config, создайте /.autorelabel и перезагрузите сервер" ;;
esac
if [[ -f /etc/selinux/config ]] && ! grep -qx 'SELINUX=enforcing' /etc/selinux/config; then
  sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config
  grep -qx 'SELINUX=enforcing' /etc/selinux/config || echo 'SELINUX=enforcing' >>/etc/selinux/config
  changed "SELinux enforcing в конфигурации"
fi
