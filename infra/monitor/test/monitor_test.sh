#!/usr/bin/env bash
# Наблюдение на подставных docker, df и curl: что считается проблемой и когда о ней пишут.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../../.."
base=$(mktemp -d)
trap 'rm -rf -- "${base:?}"' EXIT
die() { echo "FAIL: $*" >&2; exit 1; }
n=0
t=''

# Каждый случай получает новый пустой каталог, поэтому ничего не нужно стирать.
good() {
  n=$((n + 1))
  t=$base/$n
  export GOYCE_ETC=$t/etc GOYCE_OPT=$t/opt MEMINFO=$t/meminfo SLICE_DIR=$t/slice FAKE=$t/fake TELEGRAM_API=https://telegram.invalid
  mkdir -p "$t"/{etc,opt/app,opt/state/staging/monitor,slice,fake}
  cp infra/server/lib.sh "$t/opt/app/lib.sh"
  printf 'SITE_HOST=staging.example.az\nTUNNEL_TOKEN=x\nTELEGRAM_BOT_TOKEN=111:secret\nTELEGRAM_CHAT_ID=42\n' >"$t/etc/staging.env"
  chmod 600 "$t/etc/staging.env"
  echo 'Up 2 hours' >"$FAKE/api"
  echo '20000 50%' >"$FAKE/df"
  printf 200 >"$FAKE/public"
  echo '{"status":200,"request":{"uri":"/"}}' >"$FAKE/log"
  : >"$FAKE/sent"
  echo 'MemAvailable: 1500000 kB' >"$MEMINFO"
  printf 'anon 209715200\nfile 1400000000\nkernel 1048576\nshmem 0\n' >"$SLICE_DIR/memory.stat"
  echo 1610612736 >"$SLICE_DIR/memory.max"
  echo 'oom_kill 0' >"$SLICE_DIR/memory.events"
  date +%s | tee "$t/opt/state/staging/backup-ok" >"$t/opt/state/staging/media-ok"
}

mkdir "$base/bin"
cat >"$base/bin/docker" <<'S'
#!/usr/bin/env bash
case "$*" in
  info*) echo / ;;
  ps*service=api*) cat "$FAKE/api" ;;
  ps*) echo 'Up 2 hours (healthy)' ;;
  exec*readyz) [[ ! -f $FAKE/nodb ]] ;;
  exec*) [[ ! -f $FAKE/down ]] ;;
  logs*) cat "$FAKE/log" ;;
esac
S
cat >"$base/bin/df" <<'S'
#!/usr/bin/env bash
printf 'h\n/dev/sda1 40000 1 %s /\n' "$(cat "$FAKE/df")"
S
cat >"$base/bin/curl" <<'S'
#!/usr/bin/env bash
if [[ "$*" == *https://staging.example.az/healthz* ]]; then cat "$FAKE/public"; exit; fi
[[ "$*" != *secret* ]] || echo TOKEN-IN-ARGS >>"$FAKE/sent"
[[ ! -f $FAKE/tgdown ]] || exit 7
while (($#)); do
  if [[ $1 == -K ]]; then grep -q 'telegram.invalid/bot111:secret/sendMessage' "$2" || echo BAD-URL >>"$FAKE/sent"; fi
  if [[ $1 == text=* ]]; then echo "${1#text=}" | head -n1 >>"$FAKE/sent"; fi
  shift
done
S
chmod +x "$base"/bin/*
export PATH=$base/bin:$PATH
run() { infra/monitor/monitor staging; }
sent() { cat "$FAKE/sent"; }
count() { wc -l <"$FAKE/sent"; }

good
run >/dev/null || die "здоровый стек признан больным: $(run)"
[[ -z $(sent) ]] || die "лишнее сообщение: $(sent)"

check() { # описание, ожидаемый текст, как сломать, сколько тревог
  local out
  good
  eval "$3"
  if out=$(run); then die "$1: не замечено"; fi
  [[ $out == *"$2"* ]] || die "$1: $out"
  [[ $(grep -c '^ПЛОХО' <<<"$out") == "${4:-1}" ]] || die "$1: лишние тревоги: $out"
  [[ -z $(sent) ]] || die "$1: сообщение после первой же проверки"
  run >/dev/null || true
  [[ $(grep -c "$2" "$FAKE/sent") -ge 1 ]] || die "$1: после второй проверки: $(sent)"
  [[ $(count) == "${4:-1}" ]] || die "$1: сообщений $(count)"
}
check 'api перезапускается' 'контейнер api: Restarting' 'echo "Restarting (1) 5 seconds ago" >"$FAKE/api"'
check 'нет контейнера' 'контейнер api не запущен' ': >"$FAKE/api"'
check 'сайт лежит' 'сайт не отвечает внутри' 'touch "$FAKE/down"' 2
check 'нет базы' 'не видит базу' 'touch "$FAKE/nodb"'
check 'снаружи закрыт' 'из интернета, код 530' 'printf 530 >"$FAKE/public"'
check 'диск по процентам' 'заполнен на 91%' 'echo "9000 91%" >"$FAKE/df"'
check 'диск по месту' 'свободно 1000 МБ' 'echo "1000 60%" >"$FAKE/df"'
check 'память сервера' 'осталось 97 МБ' 'echo "MemAvailable: 100000 kB" >"$MEMINFO"'
check 'память стека' 'занял 1430 МБ из 1536' 'printf "anon 1500000000\n" >"$SLICE_DIR/memory.stat"'
check 'старый бэкап' 'был 30 ч назад' 'echo $(($(date +%s) - 108000)) >"$t/opt/state/staging/backup-ok"'
check 'бэкапа не было' 'ещё не было' ': >"$t/opt/state/staging/media-ok"'
check 'ошибки 5xx' '5xx за 5 минут: 6 из 7' 'for _ in 1 2 3 4 5 6; do echo "{\"status\":502,\"request\":{\"uri\":\"/\"}}" >>"$FAKE/log"; done; echo "не json" >>"$FAKE/log"'

# Не чаще раза в 6 часов, затем напоминание, затем «прошло».
check 'повторы' 'не видит базу' 'touch "$FAKE/nodb"'
for _ in 1 2 3; do run >/dev/null || true; done
[[ $(count) == 1 ]] || die "сообщение повторяется каждые 2 минуты"
echo "$(($(date +%s) - 30000)) $(($(date +%s) - 22000))" >"$t/opt/state/staging/monitor/ready.bad"
run >/dev/null || true
[[ $(count) == 2 ]] || die "нет напоминания через 6 часов"
rm -- "$t/fake/nodb"
run >/dev/null || die "после починки всё ещё плохо"
[[ $(tail -n1 "$FAKE/sent") == *'прошло: ready, длилось 500 мин'* ]] || die "нет сообщения о починке: $(sent)"
run >/dev/null
[[ $(count) == 3 ]] || die "о починке сказано дважды"

# Telegram лежит: сообщение не теряется, а уходит при следующей проверке, один раз.
good
touch "$FAKE/nodb" "$FAKE/tgdown"
for _ in 1 2 3; do run >/dev/null || true; done
[[ $(count) == 0 ]] || die "подставной Telegram не лежал"
rm -- "$t/fake/tgdown"
for _ in 1 2; do run >/dev/null || true; done
[[ $(count) == 1 ]] || die "сообщение потерялось или повторилось: $(sent)"

# Убийство процесса ядром: событие, о нём сразу и один раз.
good
run >/dev/null
echo 'oom_kill 2' >"$SLICE_DIR/memory.events"
run >/dev/null
run >/dev/null
[[ $(sent) == *'раз: 2'* && $(count) == 1 ]] || die "oom: $(sent)"

if grep -rqs 'TOKEN-IN-ARGS\|BAD-URL' "$base"/*/fake/sent; then die "токен попал в аргументы или адрес неверен"; fi
echo OK
