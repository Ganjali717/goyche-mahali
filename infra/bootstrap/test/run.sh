#!/usr/bin/env bash
# shellcheck disable=SC2016 # команды в одинарных кавычках выполняет оболочка внутри контейнера
# Прогон bootstrap --dedicated на чистом Rocky Linux 10 с systemd в контейнере.
# Общий сервер проверяет test/shared.sh.
# Главное: второй запуск ничего не меняет и каждый модуль возвращает 0.
# Не проверяется здесь: SELinux enforcing и перезагрузка, для них нужно своё ядро.
set -euo pipefail
cd "$(dirname "$0")/../../.."

image=rockylinux/rockylinux:10-ubi-init@sha256:d147ad07055568086fea6192164aa7eadc2763c544c9b9b3bf3b6467ed96cb64
box=goyce-bootstrap-test
tmp=$(mktemp -d)
opts=()
if [[ -n ${TEST_PROXY:-} ]]; then # за прокси: адрес, видимый из контейнера, и его сертификат
  opts+=(-e "HTTPS_PROXY=$TEST_PROXY" -v "$SSL_CERT_FILE:/etc/pki/ca-trust/source/anchors/proxy.crt:ro")
fi

cleanup() {
  docker exec "$box" sh -c 'systemctl stop docker docker.socket; swapoff /srv/swap/file' >/dev/null 2>&1 || true
  docker rm -fv "$box" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
cleanup
mkdir -p "$tmp"
inside() { docker exec "$box" "$@"; }
sh_in() { inside bash -euo pipefail -c "$1"; }
die() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }

docker run -d --name "$box" --privileged --cgroupns=private --tmpfs /run --tmpfs /tmp \
  -v /var/lib/docker -v /srv/swap -v "$PWD/infra:/repo/infra:ro" ${opts[@]+"${opts[@]}"} "$image" >/dev/null
for _ in $(seq 60); do
  state=$(inside systemctl is-system-running 2>/dev/null || true)
  [[ $state == running || $state == degraded ]] && break
  sleep 1
done
if [[ -n ${TEST_PROXY:-} ]]; then sh_in 'update-ca-trust; echo "proxy=$HTTPS_PROXY" >>/etc/dnf/dnf.conf'; fi

# Как у Hetzner: ключ у root, cloud-init разрешил пароли, открыт лишний порт.
ssh-keygen -q -t ed25519 -N '' -f "$tmp/key"
docker cp -q "$tmp/key.pub" "$box:/root/key.pub"
sh_in 'install -d -m 700 /root/.ssh /etc/goyce-mahali
  cat /root/key.pub >/root/.ssh/authorized_keys
  dnf -y -q install openssh-server firewalld >/tmp/dnf.log 2>&1 || { tail -5 /tmp/dnf.log; exit 1; }
  echo "PasswordAuthentication yes" >/etc/ssh/sshd_config.d/50-cloud-init.conf
  systemctl enable -q --now firewalld
  firewall-cmd -q --permanent --add-port=8080/tcp
  firewall-cmd -q --permanent --add-service=http
  firewall-cmd -q --reload
  printf "SWAP_MB=64\nDISK_MB=1024\nexport SWAP_FILE=/srv/swap/file\n" >/etc/goyce-mahali/bootstrap.conf'

# Без ключа сервер не должен запереть сам себя.
sh_in 'mv /root/.ssh/authorized_keys /root/ak'
if inside /repo/infra/bootstrap/run.sh --dedicated user ssh >"$tmp/nokey" 2>&1; then die "прошёл без ключа"; fi
grep -q 'нет ключа' "$tmp/nokey" || die "нет объяснения про ключ: $(cat "$tmp/nokey")"
sh_in 'test ! -e /etc/ssh/sshd_config.d/00-goyce.conf; mv /root/ak /root/.ssh/authorized_keys'
ok "без ключа SSH не тронут"

echo "--- первый запуск"
inside /repo/infra/bootstrap/run.sh --dedicated | tee "$tmp/first" || die "первый запуск"

snapshot() {
  sh_in 'find /etc /opt/goyce-mahali /home /usr/lib/sysctl.d -xdev -type f -not -path "/etc/firewalld/*.old" -not -name "*.xml.old" -print0 | sort -z | xargs -0 sha256sum
    find /etc /home /opt /var/lib/goyce-mahali /var/log/goyce-mahali -xdev -printf "%p %m %U %G\n" | grep -v "\.old " | sort
    rpm -qa | sort; systemctl list-unit-files --state=enabled --no-legend; firewall-cmd --list-all; swapon --show=NAME,SIZE'
}
snapshot >"$tmp/s1"
echo "--- второй запуск"
inside /repo/infra/bootstrap/run.sh --dedicated | tee "$tmp/second" || die "второй запуск вернул не 0"
grep -qx 'Готово. Изменений: 0' "$tmp/second" || die "второй запуск что-то менял"
snapshot >"$tmp/s2"
diff "$tmp/s1" "$tmp/s2" || die "состояние после второго запуска другое"
ok "второй запуск: 0 изменений, состояние то же"

for m in infra/bootstrap/dedicated/*.sh; do
  n=$(basename "$m" .sh)
  inside /repo/infra/bootstrap/run.sh --dedicated "${n#*-}" >/dev/null || die "модуль $n вернул не 0, когда менять нечего"
done
ok "каждый модуль отдельно возвращает 0"

# Что получилось на самом деле.
sh_in 'sshd -T | grep -qx "passwordauthentication no" && sshd -T | grep -qx "permitrootlogin no"' || die "настройки SSH"
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$box")
ssh_try() { ssh -F /dev/null -i "$tmp/key" -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "$1@$ip" "$2"; }
[[ $(ssh_try goyce 'sudo -n id -u') == 0 ]] || die "goyce не входит по ключу"
if ssh_try root true 2>/dev/null; then die "root входит по SSH"; fi
methods=$(ssh -F /dev/null -o BatchMode=yes -o PreferredAuthentications=none -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null "goyce@$ip" true 2>&1 || true)
if grep -q password <<<"$methods"; then die "сервер предлагает вход по паролю: $methods"; fi
ok "SSH: goyce по ключу с sudo, root и пароли закрыты"

sh_in 'python3 -m http.server 8080 --bind 0.0.0.0 >/dev/null 2>&1 & sleep 1; curl -fsS -o /dev/null http://127.0.0.1:8080/'
if curl -sS --noproxy '*' -m 4 -o /dev/null "http://$ip:8080/" 2>/dev/null; then die "порт 8080 открыт снаружи"; fi
ok "firewall: порт приложения снаружи закрыт"

sh_in 'docker info --format "{{.LoggingDriver}} {{.LiveRestoreEnabled}}" | grep -qx "local true"
  systemctl is-active -q dnf-automatic.timer docker chronyd
  systemctl list-timers dnf-automatic.timer --no-legend | grep -q 23:' || die "Docker или обновления"
sh_in 'swapon --show=NAME --noheadings | grep -qx /srv/swap/file && [ "$(stat -c %a /srv/swap/file)" = 600 ]' || die "подкачка"
sh_in '[ "$(stat -c "%a %U" /etc/goyce-mahali)" = "700 root" ]' || die "права /etc/goyce-mahali"
sh_in 'echo X=1 >/etc/goyce-mahali/app.env; chmod 644 /etc/goyce-mahali/app.env; /repo/infra/bootstrap/run.sh --dedicated >/dev/null; [ "$(stat -c %a /etc/goyce-mahali/app.env)" = 600 ]' || die "права секретов не чинятся"
ok "Docker, обновления, подкачка, каталоги"

# Испорченную настройку повторный запуск возвращает на место.
sh_in 'echo "PasswordAuthentication yes" >/etc/ssh/sshd_config.d/00-goyce.conf; firewall-cmd -q --permanent --add-port=9999/tcp; firewall-cmd -q --reload'
inside /repo/infra/bootstrap/run.sh --dedicated ssh firewall >/dev/null
sh_in 'sshd -T | grep -qx "passwordauthentication no"; [ -z "$(firewall-cmd --list-ports)" ]' || die "отклонение не исправлено"
ok "отклонения исправляются"
echo "Bootstrap исправен."
