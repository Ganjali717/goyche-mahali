#!/usr/bin/env bash
# Журналы не должны съесть диск. Логи контейнеров ограничивает сам Docker (70-docker).
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

put_file /etc/systemd/journald.conf.d/goyce.conf 644 <<'CONF'
[Journal]
Storage=persistent
SystemMaxUse=300M
MaxRetentionSec=30day
CONF
if ((FILE_CHANGED)); then systemctl restart systemd-journald.service; fi

ensure_dir /var/log/goyce-mahali 750 root:root
put_file /etc/logrotate.d/goyce-mahali 644 <<'CONF'
/var/log/goyce-mahali/*.log {
    weekly
    rotate 8
    maxsize 20M
    compress
    delaycompress
    missingok
    notifempty
    create 0640 root root
}
CONF
logrotate --debug /etc/logrotate.d/goyce-mahali >/dev/null 2>&1 || die "настройка logrotate не принята"
ensure_service logrotate.timer
