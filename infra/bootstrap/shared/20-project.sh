#!/usr/bin/env bash
# Всё, что принадлежит только нам: пользователь деплоя, каталоги, предел памяти
# на весь стек, ротация своих логов. Чужого модуль не касается.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

# Пользователь только для деплоя из GitHub: без пароля, без sudo, без группы docker.
# Что ему можно, решает модуль деплоя: одна команда, больше ничего.
if ! id "$PROJECT_USER" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "/var/lib/$PROJECT_USER" --shell /bin/bash "$PROJECT_USER"
  changed "пользователь $PROJECT_USER"
fi

ensure_dir /etc/goyce-mahali 700 root:root
ensure_dir /opt/goyce-mahali 755 root:root
ensure_dir /var/backups/goyce-mahali 700 root:root
ensure_dir /var/log/goyce-mahali 750 root:root
for f in /etc/goyce-mahali/*.env; do
  [[ -e $f ]] || continue
  if [[ $(stat -c '%a %U:%G' "$f") != "600 root:root" ]]; then
    chown root:root "$f"
    chmod 600 "$f"
    changed "права $f"
  fi
done

# Все контейнеры стека живут в этом slice. Больше STACK_MB они не займут вместе,
# что бы ни случилось: соседний проект защищён самим ядром.
put_file "/etc/systemd/system/$SLICE" 644 <<CONF
[Unit]
Description=Göyçə Mahalı: общий предел памяти всех контейнеров

[Slice]
MemoryAccounting=yes
MemoryHigh=$((STACK_MB - 64))M
MemoryMax=${STACK_MB}M
MemorySwapMax=512M
CPUWeight=80
IOWeight=80
CONF
if ((FILE_CHANGED)); then systemctl daemon-reload; fi
if ! systemctl is-active --quiet "$SLICE"; then
  systemctl start "$SLICE"
  changed "$SLICE"
fi

if [[ -d /etc/logrotate.d ]]; then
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
fi
