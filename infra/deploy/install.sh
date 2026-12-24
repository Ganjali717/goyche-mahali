#!/usr/bin/env bash
# Кладёт на сервер настройки и команды деплоя. Запускает человек от root после
# bootstrap и каждый раз, когда деплой предупредит, что настройки устарели.
#
#   install.sh                               обновить настройки
#   install.sh --ci-key staging <файл.pub>   разрешить этому ключу обновлять staging
#
# GitHub меняет только версии образов. Файлы compose, от которых зависит весь
# сервер, без человека не обновляются: docs/adr/infra-005.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=infra/server/lib.sh
source infra/server/lib.sh
# shellcheck source=infra/deploy/files.sh
source infra/deploy/files.sh
((EUID == 0)) || die "нужен root"
opt=${GOYCE_OPT:-/opt/goyce-mahali}
sbin=${GOYCE_SBIN:-/usr/local/sbin}
sudoers=${GOYCE_SUDOERS:-/etc/sudoers.d/goyce-mahali}
user=goyce-mahali
[[ -d $opt && -d $ETC ]] || die "сначала infra/bootstrap/run.sh"
id "$user" >/dev/null 2>&1 || die "нет пользователя $user, сначала infra/bootstrap/run.sh"

if [[ ${1:-} == --ci-key ]]; then
  need_env "${2:-}"
  file=${3:?файл с публичным ключом}
  key=$(<"$file")
  [[ $key =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [^$'\n']*)?$ ]] || die "нужен один публичный ключ ssh-ed25519"
  home=$(getent passwd "$user" | cut -d: -f6)
  install -d -m 700 -o "$user" -g "$user" "$home/.ssh"
  auth=$home/.ssh/authorized_keys
  tmp=$(mktemp "$home/.ssh/.new.XXXXXX")
  { grep -v "ci-gate $ENV_NAME\"" "$auth" 2>/dev/null || true; } >"$tmp"
  read -r type body _ <<<"$key"
  echo "command=\"$sbin/goyce-mahali-ci-gate $ENV_NAME\",restrict $type $body github-$ENV_NAME" >>"$tmp"
  chown "$user:$user" "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$auth"
  if command -v restorecon >/dev/null; then restorecon -R "$home/.ssh" || true; fi
  echo "Ключ для $ENV_NAME записан. Он может только обновлять $ENV_NAME."
  exit 0
fi
[[ $# -eq 0 ]] || die "неизвестный ключ $1"

new=$(mktemp -d "$opt/.app.XXXXXX")
trap 'rm -rf "$new"' EXIT
chmod 755 "$new"
for f in "${FILES[@]}"; do
  mode=644
  [[ -x $f ]] && mode=755
  install -m "$mode" "$f" "$new/$(basename "$f")"
done
infra/deploy/config-hash.sh >"$new/CONFIG"
if [[ -f $opt/app/CONFIG ]] && cmp -s "$new/CONFIG" "$opt/app/CONFIG" && [[ -x $sbin/goyce-mahali ]]; then
  echo "Настройки не изменились."
  exit 0
fi
# Файл Caddyfile подключён к контейнеру, поэтому меняем содержимое, а не каталог.
install -d -m 755 "$opt/app"
for f in "$new"/*; do install -m "$(stat -c %a "$f")" "$f" "$opt/app/$(basename "$f")"; done
if command -v restorecon >/dev/null; then restorecon -R "$opt/app" || true; fi

install -m 755 infra/deploy/ci-gate "$sbin/goyce-mahali-ci-gate"
ln -sfn "$opt/app/goyce-mahali" "$sbin/goyce-mahali"
if [[ -d /run/systemd/system ]]; then
  for f in "$opt/app"/goyce-mahali*.service "$opt/app"/goyce-mahali*.timer; do install -m 644 "$f" /etc/systemd/system/; done
  systemctl daemon-reload
fi
tmp=$(mktemp)
echo "$user ALL=(root) NOPASSWD: $sbin/goyce-mahali-ci-gate \"\"" >"$tmp"
visudo -cqf "$tmp" || die "правило sudo не принято"
install -m 440 "$tmp" "$sudoers"
rm -f "$tmp"
echo "Настройки установлены: $(<"$opt/app/CONFIG")"
echo "Работающие контейнеры не тронуты. Применить: goyce-mahali restart <окружение> или следующий деплой."
