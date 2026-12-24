#!/usr/bin/env bash
# Файл подкачки: запас на случай пика (проверка файлов антивирусом, сборка мусора).
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

file=${SWAP_FILE:-/swapfile}
put_file /etc/sysctl.d/90-goyce.conf 644 <<'CONF'
# infra/bootstrap: подкачка только при настоящей нехватке памяти
vm.swappiness = 10
CONF
if ((FILE_CHANGED)); then sysctl -q -p /etc/sysctl.d/90-goyce.conf; fi

if ((SWAP_MB == 0)); then echo "  подкачка отключена настройкой SWAP_MB=0"; exit 0; fi
if ! grep -qxF -- "$file" <<<"$(swapon --show=NAME --noheadings)"; then
  if [[ ! -f $file ]] || [[ $(blkid -p -s TYPE -o value "$file" 2>/dev/null) != swap ]]; then
    free_mb=$(df -m --output=avail "$(dirname "$file")" | tail -n1)
    ((free_mb > SWAP_MB + 2048)) || die "мало места для подкачки: свободно ${free_mb} МБ"
    rm -f "$file"
    (umask 077 && dd if=/dev/zero of="$file" bs=1M count="$SWAP_MB" status=none)
    mkswap "$file" >/dev/null
    if [[ $(getenforce) != Disabled ]]; then
      semanage fcontext -a -t swapfile_t "$file" 2>/dev/null || semanage fcontext -m -t swapfile_t "$file"
      restorecon "$file"
    fi
    changed "создан $file, ${SWAP_MB} МБ"
  fi
  swapon "$file"
  changed "подкачка включена"
fi
touch /etc/fstab
if ! grep -qE "^${file}[[:space:]]" /etc/fstab; then
  echo "$file none swap sw 0 0" >>/etc/fstab
  changed "подкачка в /etc/fstab"
fi
