#!/usr/bin/env bash
# Bootstrap --dedicated на настоящей ВМ: SELinux enforcing, два запуска, перезагрузка.
# Дополняет run.sh, который быстрее, но без своего ядра.
#   VM_KEEP=1 оставить ВМ работать после проверки
set -euo pipefail
cd "$(dirname "$0")/../../.."
vm=infra/test/vm.sh
die() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }
[[ -n ${VM_KEEP:-} ]] || trap '"$vm" down' EXIT

"$vm" down
"$vm" up
if [[ -n ${VM_PROXY:-} ]]; then # за прокси
  "$vm" put "$SSL_CERT_FILE" /etc/pki/ca-trust/source/anchors/proxy.crt
  "$vm" ssh "update-ca-trust; echo proxy=$VM_PROXY >>/etc/dnf/dnf.conf; echo HTTPS_PROXY=$VM_PROXY >>/etc/environment"
fi
[[ $("$vm" ssh getenforce) == Enforcing ]] || die "в образе выключен SELinux"
tar cz infra | "$vm" ssh 'mkdir -p /root/repo && tar xz -C /root/repo'

as_root() { VM_USER=goyce "$vm" ssh "sudo bash -euo pipefail -c $(printf '%q' "$1")"; }
if ! "$vm" ssh /root/repo/infra/bootstrap/run.sh --dedicated; then
  # Допустима одна просьба: перезагрузиться в новое ядро и запустить снова.
  as_root 'rpm -q kernel-modules-extra && ! modprobe -nq xt_addrtype' || {
    as_root 'systemctl --failed --no-legend; journalctl -b -p warning --no-pager | tail -40' >&2 || true
    die "первый запуск"
  }
  echo "--- перезагрузка в новое ядро по просьбе модуля docker"
  as_root 'systemctl reboot' || true
  sleep 10
  VM_USER=goyce "$vm" wait
  as_root '/root/repo/infra/bootstrap/run.sh --dedicated' || die "запуск после смены ядра"
fi
as_root 'docker run --rm hello-world >/dev/null' || die "контейнер не запускается"
second=$(as_root '/root/repo/infra/bootstrap/run.sh --dedicated') || die "второй запуск вернул не 0"
grep -qx 'Готово. Изменений: 0' <<<"$second" || die "второй запуск что-то менял: $second"
ok "второй запуск: 0 изменений"
if "$vm" ssh true 2>/dev/null; then die "root входит по SSH"; fi
ok "root по SSH не входит"

boot=$(as_root 'cat /proc/sys/kernel/random/boot_id')
as_root 'systemctl reboot' || true
sleep 10
VM_USER=goyce "$vm" wait
[[ $(as_root 'cat /proc/sys/kernel/random/boot_id') != "$boot" ]] || die "ВМ не перезагрузилась"
as_root 'systemctl is-active -q docker firewalld sshd chronyd dnf-automatic.timer logrotate.timer' || die "после перезагрузки поднялось не всё"
[[ $(as_root getenforce) == Enforcing ]] || die "SELinux после перезагрузки"
as_root 'swapon --show=NAME --noheadings | grep -qx /swapfile' || die "подкачка после перезагрузки"
third=$(as_root '/root/repo/infra/bootstrap/run.sh --dedicated')
grep -qx 'Готово. Изменений: 0' <<<"$third" || die "после перезагрузки есть отклонения: $third"
denials=$(as_root 'ausearch -m avc -ts boot 2>/dev/null | grep -c denied || true')
((denials == 0)) || { as_root 'ausearch -m avc -ts boot | grep denied | head'; die "отказы SELinux: $denials"; }
ok "после перезагрузки: службы, подкачка, SELinux enforcing, 0 изменений, 0 отказов SELinux"
# Сосед появился позже: --dedicated обязан отказаться, хотя раньше работал.
as_root 'docker run -d --name neighbour hello-world >/dev/null'
if as_root '/root/repo/infra/bootstrap/run.sh --dedicated' 2>/dev/null; then die "--dedicated не заметил чужой контейнер"; fi
ok "--dedicated отказывается, когда есть чужой контейнер"
echo "Bootstrap на ВМ исправен."
