# Локальный стек

```sh
infra/dev/up.sh            # PostgreSQL 18, хранилище S3, Caddy
infra/dev/up.sh --app      # и приложение в контейнерах
infra/dev/up.sh --scan     # и ClamAV
infra/dev/smoke.sh         # самопроверка на отдельных портах и томах
docker compose -f compose.dev.yml --profile app --profile scan down      # остановить
docker compose -f compose.dev.yml --profile app --profile scan down -v   # и стереть данные
```

| Что | Адрес |
|---|---|
| Сайт через Caddy | http://localhost:8088 |
| PostgreSQL | `localhost:5432`, пользователь `goyce`, база `goyce_dev`, без пароля |
| S3 | http://localhost:7070, ключи в `.env` |
| ClamAV | `localhost:3310` |

Порты меняются переменными `DEV_HTTP_PORT`, `DEV_PG_PORT`, `DEV_S3_PORT`, `DEV_CLAMAV_PORT`.
Без `--app` Caddy ждёт приложение на вашей машине: api на 8080, web на 3000. Слушать нужно `0.0.0.0`, на Linux из контейнера `127.0.0.1` не виден.
