#!/usr/bin/env bash
# Пользователь вместо root. Вход только по ключу, пароля у него нет, поэтому
# sudo не спрашивает пароль: доступ к ключу и есть доступ к серверу.
# Ключ берётся из authorized_keys пользователя root (туда его кладёт Hetzner).
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

ensure_packages sudo
if ! id "$ADMIN_USER" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "$ADMIN_USER"
  changed "пользователь $ADMIN_USER"
fi
if [[ $(passwd --status "$ADMIN_USER" | awk '{print $2}') != L* ]]; then
  passwd --lock "$ADMIN_USER" >/dev/null
  changed "вход по паролю для $ADMIN_USER закрыт"
fi

home=$(getent passwd "$ADMIN_USER" | cut -d: -f6)
ensure_dir "$home/.ssh" 700 "$ADMIN_USER:$ADMIN_USER"
keys=$home/.ssh/authorized_keys
if [[ ! -s $keys ]]; then
  [[ -s /root/.ssh/authorized_keys ]] || die "нет ключа: положите публичный ключ в $keys или /root/.ssh/authorized_keys"
  # Строки с ограничениями (command=...) не переносим: это не ключ человека.
  human=$(grep -E '^(ssh-(ed25519|rsa)|ecdsa-sha2-|sk-)' /root/.ssh/authorized_keys) || die "в /root/.ssh/authorized_keys нет обычного ключа"
  put_file "$keys" 600 "$ADMIN_USER:$ADMIN_USER" <<<"$human"
fi
ssh-keygen -l -f "$keys" >/dev/null 2>&1 || die "в $keys нет ни одного годного ключа"

echo "$ADMIN_USER ALL=(ALL) NOPASSWD: ALL" | put_file /etc/sudoers.d/10-goyce-admin 440
visudo -cqf /etc/sudoers.d/10-goyce-admin
