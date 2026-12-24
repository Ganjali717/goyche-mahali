# Секреты

Здесь только имена. Значения не пишем ни сюда, ни в чат, ни в issue.

## На сервере

Файл `/etc/goyce-mahali/<окружение>.env`, права 0600, читает только root. Заполняет `sudo infra/server/secrets.sh staging`: ввод скрытый, что уже есть, не трогает.

```sh
sudo infra/server/secrets.sh staging --status                      # чего не хватает, без значений
sudo infra/server/secrets.sh staging --replace R2_SECRET_ACCESS_KEY   # ввести одно заново
sudo goyce-mahali restart staging                                  # применить
```

| Имя | Откуда | Если потерять |
|---|---|---|
| `SITE_HOST`, `CF_ZONE`, `CF_ACCOUNT_ID`, `EDITORS` | вводите вы; это не секреты, но в репозитории им не место | введите снова |
| `SESSION_KEY` | создаётся сам | все выйдут из CMS |
| `TOTP_KEY` | создаётся сам | **никто не войдёт в CMS**: коды придётся подключать заново |
| `MEDIA_SIGNING_KEY` | создаётся сам; тот же ключ получает Worker | после замены нужен `cf.sh apply` |
| `POSTGRES_PASSWORD` | создаётся сам, записан и в самой базе | сменить можно только вместе с базой |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | панель Cloudflare → R2 → Manage API Tokens, 4 бакета приложения | создайте новый |
| `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` | там же, отдельный ключ: `-backups`, `-masters`, `-protected`, `-quarantine` | создайте новый |
| `BACKUP_IDENTITY` | создаётся при первом бэкапе | бэкапы открывает ключ владельца |
| `TUNNEL_TOKEN`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `R2_BUCKET_*` | записывает `cf.sh apply` | запустите его снова |
| `SMTP_URL` | почтовый сервис; необязательно | письма не уходят |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | бот от @BotFather; необязательно | тревоги только в журнале |

В значениях нельзя `$`, кавычки, пробел, `#`, `\`. В `SMTP_URL` их кодируют: `$` это `%24`, `#` это `%23`, `@` в пароле это `%40`.

**Ключ владельца для бэкапов.** Файл `/etc/goyce-mahali/backup-recipients.txt`: публичный ключ, один в строке. Подходит обычный SSH-ключ (`ssh-ed25519 …`) или ключ `age1…`, созданный командой `age-keygen -pq=false`. Приватная половина хранится **не на сервере**. Если пропадут и сервер, и она, бэкапы не откроет никто. Советую два ключа: на компьютере и в менеджере паролей.

## Токен Cloudflare

Вводится при запуске `cf.sh`, нигде не хранится. Права: `infra/cloudflare/README.md`. Срок ставьте 1 день.

## В GitHub

Settings → Environments. Отдельно для `staging` и `production`:

| Имя | Значение |
|---|---|
| secret `DEPLOY_HOST` | адрес сервера |
| secret `DEPLOY_SSH_KEY` | приватный ключ только для деплоя; на каждое окружение свой |
| secret `DEPLOY_KNOWN_HOSTS` | строка с ключом сервера, команда в HANDOVER |

У `production` обязательно включите **Required reviewers**: без этого правила workflow откажется обновлять prod.

Settings → Secrets and variables → Actions → Variables (не секретные):

| Имя | Значение |
|---|---|
| `STAGING_DEPLOY`, `PROD_DEPLOY` | `on`, чтобы включить деплой |
| `SITE_URLS` | адреса для проверки снаружи через пробел, с `https://` |
| `DEPLOY_PORT` | порт SSH, если не 22 |

Ключ деплоя умеет одно: попросить сервер обновить своё окружение до указанной версии.

## Утекло

1. Отзовите там, где создали: панель Cloudflare, BotFather, GitHub.
2. `secrets.sh <окружение> --replace <имя>`, затем `goyce-mahali restart <окружение>`.
3. Ключ деплоя: создайте новую пару, `infra/deploy/install.sh --ci-key <окружение> <файл.pub>` заменит старый.
4. Из истории git секрет не исчезает. Сначала отзыв, потом чистка.
