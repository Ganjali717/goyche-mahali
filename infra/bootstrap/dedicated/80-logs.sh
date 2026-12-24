#!/usr/bin/env bash
# Журнал systemd не должен съесть диск. Логи контейнеров ограничивает Docker (70-docker).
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

ensure_service logrotate.timer
