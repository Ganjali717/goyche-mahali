# Göyçə Mahalı

Портал-энциклопедия о Göyçə mahalı: районы, сёла, люди, роды, история, культура и народный архив, с админ-панелью для редакторов.

- План и контракт между агентами: [docs/PLAN.md](docs/PLAN.md)
- Состояние работ: [docs/STATUS.md](docs/STATUS.md)
- Макет и движок 3D: `design/`
- Исходные данные: `data/goyce-db.json`

Данные импортированы из открытых источников и ещё не проверены редактором. Лицензии перечислены в разделе 11 плана.

## Запуск на своём компьютере

Нужны Docker и Bash.

```sh
infra/dev/up.sh --app
docker compose -f compose.dev.yml exec api /goyce import /data/goyce-db.json
docker compose -f compose.dev.yml exec -it api /goyce admin create
```

Сайт: http://localhost:8088, админ-панель: http://localhost:8088/cms. При первом входе нужно приложение с кодами на телефоне.

Без контейнеров (Go 1.27, Node 22, PostgreSQL 18 с пользователем и паролем `goyce`, базой `goyce_dev`): `make dev`, затем в другом окне импорт:

```sh
cd backend
export APP_ENV=development DATABASE_URL='postgres://goyce:goyce@localhost:5432/goyce_dev?sslmode=disable'
go run ./cmd/goyce import
go run ./cmd/goyce admin create
```

Сайт откроется на http://localhost:3000. Остальные цели: `make help`. Руководство редактора: [docs/OWNER-GUIDE.md](docs/OWNER-GUIDE.md).

## Проверки в браузере

`make e2e` проверяет сайт и CMS в Chromium. Для Firefox и WebKit (движок Safari) сначала `cd e2e && npx playwright install firefox webkit`, затем:

```
E2E_BROWSERS=firefox,webkit npx playwright test
```

- Firefox на компьютере без видеокарты рисует 3D только с экраном: `LIBGL_ALWAYS_SOFTWARE=1 xvfb-run -a npx playwright test`.
- Вход в CMS в WebKit и Safari работает только по https, на `http://localhost` cookie входа не сохранится. Укажите адрес с https в `PUBLIC_URL` и `E2E_BASE_URL`.
