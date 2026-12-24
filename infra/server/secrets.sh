#!/usr/bin/env bash
# Секреты окружения в /etc/goyce-mahali/<окружение>.env (0600, только root).
# Случайные ключи создаёт сам, остальное спрашивает; что уже есть, не трогает.
#
#   secrets.sh staging              создать недостающее и спросить недостающее
#   secrets.sh staging --status     что заполнено, без значений
#   secrets.sh staging --replace R2_SECRET_ACCESS_KEY    ввести одно значение заново
set -euo pipefail
# shellcheck source=infra/server/lib.sh
source "$(dirname "$0")/lib.sh"
need_env "${1:-}"
umask 077
[[ -d $ETC ]] || die "нет $ETC, сначала infra/bootstrap/run.sh"
[[ -w $ETC ]] || die "нужен root"
check_file "$ENV_FILE"

readonly REQUIRED=(SITE_HOST CF_ACCOUNT_ID CF_ZONE EDITORS SESSION_KEY TOTP_KEY MEDIA_SIGNING_KEY POSTGRES_PASSWORD
  R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY TUNNEL_TOKEN TURNSTILE_SITE_KEY TURNSTILE_SECRET_KEY)
readonly OPTIONAL=(SMTP_URL BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID)
# Потерять эти ключи нельзя: сессии, коды входа и ссылки перестанут работать.
readonly KEEP=(TOTP_KEY POSTGRES_PASSWORD)

status() {
  local k missing=0
  for k in "${REQUIRED[@]}"; do
    if [[ -n $(env_get "$ENV_FILE" "$k") ]]; then echo "  есть  $k"; else echo "  НЕТ   $k"; missing=1; fi
  done
  for k in "${OPTIONAL[@]}"; do
    if [[ -n $(env_get "$ENV_FILE" "$k") ]]; then echo "  есть  $k"; else echo "  нет   $k (сайт работает и без него)"; fi
  done
  return "$missing"
}

case ${2:-} in
  --status) status; exit ;;
  --replace)
    replaced=${3:?какой секрет}
    [[ " ${REQUIRED[*]} ${OPTIONAL[*]} " == *" $replaced "* ]] || die "нет такого секрета: $replaced"
    [[ " ${KEEP[*]} " != *" $replaced "* ]] || die "$replaced так менять нельзя: данные в базе с ним связаны. См. docs/SECRETS.md"
    # Передумали вводить или нажали Ctrl+C: старое значение вернётся.
    old=$(env_get "$ENV_FILE" "$replaced")
    # shellcheck disable=SC2329 # вызывается через trap
    restore() { [[ -n $(env_get "$ENV_FILE" "$replaced") ]] || env_set "$ENV_FILE" "$replaced" <<<"$old"; }
    trap restore EXIT
    env_set "$ENV_FILE" "$replaced" <<<''
    ;;
  '') ;;
  *) die "неизвестный ключ ${2}" ;;
esac

[[ -f $ENV_FILE ]] || install -m 600 /dev/null "$ENV_FILE"
for k in SESSION_KEY TOTP_KEY MEDIA_SIGNING_KEY; do generate "$k" openssl rand -base64 32; done
generate POSTGRES_PASSWORD openssl rand -hex 24

host='^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'
ask SITE_HOST "Адрес сайта без https:// (например staging.goychemahali.az)" "$host"
ask CF_ZONE "Домен в Cloudflare (например goychemahali.az)" "$host"
ask CF_ACCOUNT_ID "Cloudflare Account ID (32 символа)" '^[0-9a-f]{32}$'
ask EDITORS "Почта редакторов через запятую, без пробелов" '^[^@ ,]+@[^@ ,]+\.[^@ ,]+(,[^@ ,]+@[^@ ,]+\.[^@ ,]+)*$'
ask R2_ACCESS_KEY_ID "R2 Access Key ID (Enter, если бакетов ещё нет)" '^[0-9a-f]{32}$' hidden optional
ask R2_SECRET_ACCESS_KEY "R2 Secret Access Key (Enter, если бакетов ещё нет)" '^[0-9a-f]{64}$' hidden optional
ask BACKUP_R2_ACCESS_KEY_ID "Бэкапы, R2 Access Key ID (Enter, если бакетов ещё нет)" '^[0-9a-f]{32}$' hidden optional
ask BACKUP_R2_SECRET_ACCESS_KEY "Бэкапы, R2 Secret Access Key (Enter, если бакетов ещё нет)" '^[0-9a-f]{64}$' hidden optional
ask TELEGRAM_BOT_TOKEN "Тревоги: токен бота Telegram (Enter, чтобы пропустить)" '^[0-9]+:[A-Za-z0-9_-]{30,}$' hidden optional
ask TELEGRAM_CHAT_ID "Тревоги: номер чата Telegram (Enter, чтобы пропустить)" '^-?[0-9]+$' optional
ask SMTP_URL "SMTP, smtp://user:pass@host:587 (Enter, чтобы пропустить)" '^smtps?://.+@.+:[0-9]+$' hidden optional

echo "$ENV_FILE:"
status || echo "Недостающее появится после infra/cloudflare/cf.sh apply $ENV_NAME или при повторном запуске."
