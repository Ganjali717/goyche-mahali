#!/usr/bin/env bash
# Обновления безопасности каждую ночь; перезагрузка только если она нужна
# (ядро, glibc). 23:30 UTC это 03:30 в Баку.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

ensure_packages dnf-automatic
put_file /etc/dnf/automatic.conf 644 <<'CONF'
# infra/bootstrap
[commands]
upgrade_type = security
download_updates = yes
apply_updates = yes
reboot = when-needed
reboot_command = "shutdown -r +2 'Перезагрузка после обновлений безопасности'"
[emitters]
emit_via = stdio
CONF
put_file /etc/systemd/system/dnf-automatic.timer.d/goyce.conf 644 <<'CONF'
[Timer]
OnCalendar=
OnCalendar=*-*-* 23:30:00
RandomizedDelaySec=10m
CONF
if ((FILE_CHANGED)); then
  systemctl daemon-reload
  if systemctl is-active --quiet dnf-automatic.timer; then systemctl restart dnf-automatic.timer; fi
fi
ensure_service dnf-automatic.timer
