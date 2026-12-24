#!/usr/bin/env bash
# Общий сервер на настоящей ВМ. Сосед: пользователь SSH с паролем, открытый порт,
# свой daemon.json, работающий контейнер. После двух запусков у него не должно
# измениться ничего, а наш стек не должен выйти за свой предел памяти.
# shellcheck disable=SC2016 # команды в одинарных кавычках выполняет ВМ
set -euo pipefail
cd "$(dirname "$0")/../../.."
vm=infra/test/vm.sh
die() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }
root() { "$vm" ssh "bash -eo pipefail -c $(printf '%q' "$1")"; }
[[ -n ${VM_KEEP:-} ]] || trap '"$vm" down' EXIT
b=/root/repo/infra/bootstrap/run.sh

"$vm" down
"$vm" up
tar cz infra | root 'mkdir -p /root/repo && tar xz -C /root/repo'

# --- сосед
root "$b --dedicated docker >/dev/null"
root 'printf "{\"log-driver\": \"json-file\", \"log-opts\": {\"max-size\": \"7m\"}, \"registry-mirrors\": [\"https://mirror.gcr.io\"]}\n" >/etc/docker/daemon.json
  systemctl restart docker
  dnf -y -q install firewalld >/dev/null 2>&1; systemctl enable -q --now firewalld
  firewall-cmd -q --permanent --add-port=8443/tcp; firewall-cmd -q --permanent --add-service=http; firewall-cmd -q --reload
  systemctl restart docker
  useradd webmaster; echo "webmaster:$(openssl rand -hex 12)" | chpasswd
  printf "PasswordAuthentication yes\nAllowUsers root webmaster\n" >/etc/ssh/sshd_config.d/01-neighbour.conf; systemctl reload sshd
  timedatectl set-timezone Asia/Baku
  mkdir -p /srv/neighbour
  printf "name: neighbour\nservices:\n  web:\n    image: caddy:2.11.9-alpine\n    restart: unless-stopped\n    ports: [\"80:80\"]\n" >/srv/neighbour/compose.yml
  docker compose -f /srv/neighbour/compose.yml up -d --quiet-pull 2>&1 | tail -1'

neighbour() {
  root 'docker inspect neighbour-web-1 --format "{{.Id}} {{.State.StartedAt}} {{.RestartCount}} {{.State.Running}}"
    systemctl show docker sshd firewalld --property=ActiveEnterTimestamp,MainPID
    sshd -T | sort; firewall-cmd --list-all; firewall-cmd --permanent --list-all
    sha256sum /etc/docker/daemon.json /etc/ssh/sshd_config /etc/ssh/sshd_config.d/* /etc/fstab 2>/dev/null || true
    grep -v "^goyce-mahali:" /etc/passwd; grep -v "^goyce-mahali:" /etc/shadow; grep -v "^goyce-mahali:" /etc/group; ls /etc/sudoers.d /etc/sysctl.d /etc/systemd/journald.conf.d 2>/dev/null || true
    getenforce; readlink /etc/localtime; sysctl vm.swappiness; swapon --show
    systemctl list-unit-files --state=enabled --no-legend; systemctl list-timers --all --no-legend | awk "{print \$NF}" | sort; rpm -qa | sort
    find /etc /usr /srv /home /opt -xdev -newer /root/mark -not -path "/etc/goyce-mahali*" -not -path "/opt/goyce-mahali*"'
}

# --- отказы ничего не меняют
root 'touch /root/mark; sleep 1'
neighbour >/tmp/goyce-n0
if root "STACK_MB=999999 $b" 2>/tmp/goyce-e; then die "прошёл без памяти"; fi
grep -q 'не хватает памяти' /tmp/goyce-e || die "нет объяснения про память: $(cat /tmp/goyce-e)"
if root "DISK_MB=99999999 $b" 2>/tmp/goyce-e; then die "прошёл без места"; fi
for args in '--dedicated' '--dedicated ssh' 'ssh' '--dedicated docker'; do
  if root "$b $args" >/dev/null 2>&1; then die "run.sh $args сработал при живом соседе"; fi
done
root "$b --check"
neighbour >/tmp/goyce-n1
diff /tmp/goyce-n0 /tmp/goyce-n1 || die "отказ что-то изменил"
root 'test ! -e /etc/goyce-mahali && ! id goyce-mahali 2>/dev/null' || die "отказ что-то создал"
ok "нет памяти, нет места, --dedicated при соседе: отказ без изменений"

# --- установка дважды
first=$(root "$b") || die "первый запуск"
echo "$first"
grep -q 'neighbour-web-1 (проект neighbour)' <<<"$first" || die "сосед не показан"
grep -q 'SSH пускает по паролю' <<<"$first" || die "отличия не показаны"
second=$(root "$b") || die "второй запуск вернул не 0"
grep -qx 'Готово. Изменений: 0' <<<"$second" || die "второй запуск что-то менял: $second"
# Новые записи в общих файлах (passwd, каталоги) допустимы только наши.
ours='goyce-mahali|^/etc$|^/etc/(passwd|shadow|group|gshadow|subuid|subgid)-?$|^/etc/(systemd/system|logrotate\.d)$|^/opt$'
neighbour | grep -vE "$ours" >/tmp/goyce-n2
grep -vE "$ours" /tmp/goyce-n1 | diff - /tmp/goyce-n2 || die "у соседа что-то изменилось"
ok "второй запуск: 0 изменений; у соседа всё как было, контейнер не перезапускался"

# --- предел памяти настоящий
started=$(root 'docker inspect neighbour-web-1 --format "{{.State.StartedAt}}"')
root 'docker pull -q python:3.13-alpine >/dev/null
  rc=0; docker run --rm --cgroup-parent goyce-mahali.slice python:3.13-alpine python3 -c "b=bytearray(2600*1024*1024)" || rc=$?
  [ "$rc" = 137 ]' || die "стек смог занять больше своего предела"
[[ $(root 'docker inspect neighbour-web-1 --format "{{.State.StartedAt}}"') == "$started" ]] || die "сосед пострадал от нехватки памяти"
root 'curl -fsS -o /dev/null http://127.0.0.1/' || die "сайт соседа не отвечает"
ok "попытка занять 2,6 ГБ убита ядром внутри нашего slice, сосед работает"
echo "Режим общего сервера исправен."
