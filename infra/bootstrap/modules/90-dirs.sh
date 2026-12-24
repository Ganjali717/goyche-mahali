#!/usr/bin/env bash
# Каталоги проекта. Секреты лежат в /etc/goyce-mahali, читает их только root.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

ensure_dir /etc/goyce-mahali 700 root:root
ensure_dir /opt/goyce-mahali 755 root:root
ensure_dir /var/lib/goyce-mahali 750 root:root
ensure_dir /var/backups/goyce-mahali 700 root:root
for f in /etc/goyce-mahali/*.env; do
  [[ -e $f ]] || continue
  if [[ $(stat -c '%a %U:%G' "$f") != "600 root:root" ]]; then
    chown root:root "$f"
    chmod 600 "$f"
    changed "права $f"
  fi
done
