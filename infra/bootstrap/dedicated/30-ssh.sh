#!/usr/bin/env bash
# SSH только по ключу, root не входит. Перед применением проверяется, что у
# пользователя есть ключ и что настройка действует: иначе сервер останется без входа.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

ensure_packages openssh-server
conf=/etc/ssh/sshd_config.d/00-goyce.conf
keys=$(getent passwd "$ADMIN_USER" | cut -d: -f6)/.ssh/authorized_keys
ssh-keygen -l -f "$keys" >/dev/null 2>&1 || die "у $ADMIN_USER нет ключа, SSH не трогаю"

backup=$(mktemp)
had=0
if [[ -f $conf ]]; then cp -p "$conf" "$backup"; had=1; fi
put_file "$conf" 600 <<CONF
# infra/bootstrap. sshd берёт первое найденное значение, поэтому имя с 00.
PermitRootLogin no
AuthenticationMethods publickey
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
AllowGroups goyce-ssh
MaxAuthTries 4
LoginGraceTime 30
X11Forwarding no
AllowAgentForwarding no
ClientAliveInterval 60
ClientAliveCountMax 5
CONF
ssh_changed=$FILE_CHANGED

if ! getent group goyce-ssh >/dev/null; then
  groupadd --system goyce-ssh
  changed "группа goyce-ssh"
fi
if [[ " $(id -nG "$ADMIN_USER") " != *" goyce-ssh "* ]]; then
  gpasswd -a "$ADMIN_USER" goyce-ssh >/dev/null
  changed "$ADMIN_USER в группе goyce-ssh"
fi

ssh-keygen -A >/dev/null
effective=$(sshd -T 2>&1) || effective="ошибка: $effective"
for want in 'permitrootlogin no' 'passwordauthentication no' 'kbdinteractiveauthentication no' 'authenticationmethods publickey' 'allowgroups goyce-ssh'; do
  if ! grep -qx "$want" <<<"$effective"; then
    if ((had)); then cp -p "$backup" "$conf"; else rm -f "$conf"; fi
    rm -f "$backup"
    die "настройка не действует ($want), вернул прежнюю. ${effective:0:300}"
  fi
done
rm -f "$backup"

ensure_service sshd.service
if ((ssh_changed)); then systemctl reload-or-restart sshd.service; fi
