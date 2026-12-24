#!/usr/bin/env bash
# Настоящая ВМ Rocky Linux 10 для проверок, которым нужны своё ядро, SELinux
# enforcing и перезагрузка. Требует qemu и genisoimage; с /dev/kvm минуты,
# без него в несколько раз дольше.
#
#   vm.sh up             скачать образ (по контрольной сумме), запустить, дождаться SSH
#   vm.sh ssh <команда>  выполнить в ВМ от root (или VM_USER)
#   vm.sh put <файл> <путь>
#   vm.sh wait           дождаться SSH после перезагрузки
#   vm.sh down           остановить и стереть диск
set -euo pipefail

work=${VM_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/goyce-vm}
port=${VM_SSH_PORT:-2222}
name=Rocky-10-GenericCloud-Base-10.3-20261112.0.x86_64.qcow2
sum=68eae06d402c8b19e7dca06e85bdc43a3476089afa3ee20d93d0d43cf9871e9e
mirrors=(https://dl.rockylinux.org/pub/rocky/10/images/x86_64 https://dl.rockylinux.org/vault/rocky/10.3/images/x86_64)
sshopts=(-F /dev/null -i "$work/key" -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ServerAliveInterval=15)

run() { ssh "${sshopts[@]}" -p "$port" "${VM_USER:-root}@127.0.0.1" "$@"; }

wait_ssh() {
  local i
  for i in $(seq "${VM_WAIT:-300}"); do
    if run true 2>/dev/null; then echo "ВМ отвечает (попытка $i)"; return 0; fi
    sleep 2
  done
  echo "ВМ не ответила, конец её консоли:" >&2
  tail -n 40 "$work/console.log" >&2
  return 1
}

case ${1:-} in
  up)
    mkdir -p "$work"
    if ! echo "$sum  $work/$name" | sha256sum -c --quiet 2>/dev/null; then
      for m in "${mirrors[@]}"; do
        if curl -fsSL --retry 3 -o "$work/$name" "$m/$name"; then break; fi
      done
      echo "$sum  $work/$name" | sha256sum -c --quiet
    fi
    [[ -f $work/key ]] || ssh-keygen -q -t ed25519 -N '' -f "$work/key"
    qemu-img create -q -f qcow2 -F qcow2 -b "$work/$name" "$work/disk.qcow2" 20G
    printf 'instance-id: goyce-%s\nlocal-hostname: goyce-test\n' "$(date +%s)" >"$work/meta-data"
    # Как Hetzner: ключ сразу у root.
    cat >"$work/user-data" <<EOF
#cloud-config
disable_root: false
ssh_pwauth: true
users:
  - name: root
    ssh_authorized_keys: ["$(<"$work/key.pub")"]
EOF
    genisoimage -quiet -o "$work/seed.iso" -V cidata -J -r "$work/user-data" "$work/meta-data"
    accel=(-accel "tcg,thread=multi" -cpu max)
    if [[ -w /dev/kvm ]]; then accel=(-accel kvm -cpu host); fi
    qemu-system-x86_64 "${accel[@]}" -smp "${VM_CPUS:-2}" -m "${VM_MEM:-4096}" \
      -drive "file=$work/disk.qcow2,if=virtio,discard=unmap" -drive "file=$work/seed.iso,if=virtio,format=raw,readonly=on" \
      -netdev "user,id=n,hostfwd=tcp:127.0.0.1:$port-:22" -device virtio-net-pci,netdev=n \
      -device virtio-rng-pci -display none -serial "file:$work/console.log" -daemonize -pidfile "$work/pid"
    wait_ssh
    ;;
  ssh) shift; run "$@" ;;
  put) scp -q "${sshopts[@]}" -P "$port" -r "$2" "${VM_USER:-root}@127.0.0.1:$3" ;;
  wait) wait_ssh ;;
  down)
    if [[ -f $work/pid ]]; then kill "$(<"$work/pid")" 2>/dev/null || true; fi
    rm -f "$work/pid" "$work/disk.qcow2" "$work/seed.iso"
    ;;
  *) sed -n '2,12s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
