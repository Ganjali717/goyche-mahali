#!/usr/bin/env bash
# secrets.sh: права, скрытый ввод, повторный запуск, отказ от опасных значений.
set -euo pipefail
cd "$(dirname "$0")/../../.."
GOYCE_ETC=$(mktemp -d)
export GOYCE_ETC
trap 'rm -rf "$GOYCE_ETC"' EXIT
die() { echo "FAIL: $*" >&2; exit 1; }
s=infra/server/secrets.sh
f=$GOYCE_ETC/staging.env
acc=$(printf 'a%.0s' {1..32})
r2id=$(openssl rand -hex 16)
r2key=$(openssl rand -hex 32)

out=$(printf '%s\n' https://bad staging.example.az example.az "$acc" a@example.com,b@example.com '' '' '' '' '' '' '' | "$s" staging 2>&1) || die "$out"
[[ $(stat -c %a "$f") == 600 ]] || die "права $(stat -c %a "$f")"
for k in SESSION_KEY TOTP_KEY MEDIA_SIGNING_KEY; do
  v=$(sed -n "s/^$k=//p" "$f")
  [[ $(base64 -d <<<"$v" | wc -c) == 32 ]] || die "$k не 32 байта"
  if grep -qF "$v" <<<"$out"; then die "$k показан на экране"; fi
done
grep -q 'НЕТ   R2_SECRET_ACCESS_KEY' <<<"$out" || die "не сказано, чего не хватает"

before=$(sha256sum "$f")
printf '\n\n\n\n\n\n\n' | "$s" staging >/dev/null 2>&1
[[ $(sha256sum "$f") == "$before" ]] || die "повторный запуск что-то изменил"

out=$(printf '%s\n' "$r2id" "$r2key" '' '' '' '' '' | "$s" staging 2>&1)
grep -qx "R2_SECRET_ACCESS_KEY=$r2key" "$f" || die "ключ R2 не записан"
if grep -qF "$r2key" <<<"$out"; then die "ключ R2 показан на экране"; fi

# shellcheck disable=SC2016
if printf '\n\n\n\nsmtp://u:pa$$w@h:587\n' | "$s" staging >/dev/null 2>&1; then die "принят знак доллара"; fi
if "$s" staging --replace TOTP_KEY </dev/null >/dev/null 2>&1; then die "TOTP_KEY заменён"; fi
new=$(openssl rand -hex 32)
printf '%s\n' "$new" '' '' '' '' '' | "$s" staging --replace R2_SECRET_ACCESS_KEY >/dev/null 2>&1
grep -qx "R2_SECRET_ACCESS_KEY=$new" "$f" || die "замена не сработала"
[[ $(grep -c '^R2_SECRET_ACCESS_KEY=' "$f") == 1 ]] || die "две строки одного ключа"

"$s" staging --replace R2_SECRET_ACCESS_KEY </dev/null >/dev/null 2>&1 || true
grep -qx "R2_SECRET_ACCESS_KEY=$new" "$f" || die "прерванная замена стёрла старый ключ"

chmod 644 "$f"
if "$s" staging --status >/dev/null 2>&1; then die "открытый всем файл принят"; fi
chmod 600 "$f"
if "$s" dev </dev/null >/dev/null 2>&1; then die "принято чужое окружение"; fi
echo OK
