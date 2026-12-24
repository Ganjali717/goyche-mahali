#!/usr/bin/env bash
# Docker из официального репозитория. Порты контейнеров по умолчанию слушают
# только 127.0.0.1: Docker обходит firewalld, и случайный «ports:» открыл бы их миру.
set -euo pipefail
# shellcheck source=infra/bootstrap/lib.sh
source "$(dirname "$0")/../lib.sh"

# Публичный отпечаток с docs.docker.com, группами, как его печатают в документации.
readonly SIGNER="060A 61C5 1B55 8A7F 742B 77AA C52F EB6B 621E 9F35"
key=/etc/pki/rpm-gpg/RPM-GPG-KEY-docker
ensure_packages gnupg2
if [[ ! -s $key ]]; then
  tmp=$(mktemp)
  curl -fsSL --proto '=https' -o "$tmp" https://download.docker.com/linux/centos/gpg
  fpr=$(gpg --batch --show-keys --with-colons "$tmp" 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')
  [[ $fpr == "${SIGNER// /}" ]] || die "ключ Docker не тот: $fpr"
  put_file "$key" 644 <"$tmp"
  rm -f "$tmp"
fi
put_file /etc/yum.repos.d/docker-ce.repo 644 <<CONF
[docker-ce-stable]
name=Docker CE Stable
baseurl=https://download.docker.com/linux/centos/\$releasever_major/\$basearch/stable
enabled=1
gpgcheck=1
gpgkey=file://$key
CONF

put_file /etc/docker/daemon.json 644 <<'CONF'
{
  "ip": "127.0.0.1",
  "live-restore": true,
  "userland-proxy": false,
  "no-new-privileges": true,
  "selinux-enabled": true,
  "log-driver": "local",
  "log-opts": { "max-size": "20m", "max-file": "5" }
}
CONF
restart=$FILE_CHANGED

# Docker нужен модуль ядра xt_addrtype, в RHEL 10 он в kernel-modules-extra.
# Сам пакет Docker подтянул бы его для нового ядра, а работает ещё старое.
if ! in_container && ! modprobe --dry-run --quiet xt_addrtype; then
  if dnf -y -q install "kernel-modules-extra-$(uname -r)" >/dev/null 2>&1; then
    changed "модули ядра $(uname -r) для Docker"
  else
    ensure_packages kernel-modules-extra
    die "установлено новое ядро. Перезагрузите сервер (systemctl reboot) и запустите run.sh ещё раз"
  fi
fi
ensure_packages docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
dockerd --validate --config-file /etc/docker/daemon.json >/dev/null 2>&1 || die "daemon.json не принят"
was_active=0
if systemctl is-active --quiet docker.service; then was_active=1; fi
ensure_service docker.service
if ((restart && was_active)); then systemctl restart docker.service; fi

# Группа docker равна root, поэтому в неё никого не добавляем: docker через sudo.
members=$(getent group docker | cut -d: -f4)
[[ -z $members ]] || warn "в группе docker есть $members: это права root без sudo"
