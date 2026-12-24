#!/usr/bin/env bash
# Снаружи открыт только SSH. Сайт работает через Cloudflare Tunnel: он сам
# соединяется наружу, поэтому 80 и 443 не нужны.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

ensure_packages firewalld
ensure_service firewalld.service

fw() { firewall-cmd --permanent --zone=public "$@"; }
dirty=0
if [[ $(firewall-cmd --get-default-zone) != public ]]; then
  firewall-cmd --quiet --set-default-zone=public
  changed "зона по умолчанию public"
fi
for s in $(fw --list-services); do
  if [[ $s != ssh ]]; then fw --quiet --remove-service="$s"; changed "закрыта служба $s"; dirty=1; fi
done
for p in $(fw --list-ports); do
  fw --quiet --remove-port="$p"; changed "закрыт порт $p"; dirty=1
done
if ! fw --quiet --query-service=ssh; then fw --quiet --add-service=ssh; changed "открыт ssh"; dirty=1; fi
if [[ $(fw --get-target) != DROP ]]; then fw --quiet --set-target=DROP; changed "остальное отбрасывается"; dirty=1; fi
# Без ICMP ломается определение размера пакета, поэтому он разрешён.
if ! fw --quiet --query-protocol=icmp; then fw --quiet --add-protocol=icmp; changed "разрешён icmp"; dirty=1; fi
if ! fw --quiet --query-protocol=ipv6-icmp; then fw --quiet --add-protocol=ipv6-icmp; changed "разрешён ipv6-icmp"; dirty=1; fi
if ((dirty)); then
  firewall-cmd --quiet --reload
  # Docker держит свои правила рядом: после перезагрузки firewalld их надо вернуть.
  if systemctl is-active --quiet docker.service; then systemctl restart docker.service; fi
fi
