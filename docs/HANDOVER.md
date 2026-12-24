# Как всё устроено

```
посетитель → Cloudflare (WAF, кэш, Access) → Tunnel → Caddy → web (страницы)
                      │                                    └→ api → PostgreSQL
                      └ /media/* → Worker → R2                 └→ ClamAV, R2
```

Сервер общий с goycheashig.az. Наружу стек не открывает ни одного порта: туннель сам соединяется с Cloudflare.

## Где что лежит

| Что | Где |
|---|---|
| Настройки и команды | `/opt/goyce-mahali/app`, команда `goyce-mahali` |
| Какая версия работает | `/opt/goyce-mahali/state/<окружение>` |
| Секреты | `/etc/goyce-mahali`, см. [SECRETS.md](SECRETS.md) |
| База | том Docker `goyce-mahali-<окружение>_pg` |
| Медиа | R2, бакеты `goyce-mahali-<окружение>-*` |
| Бэкапы | R2, `goyce-mahali-<окружение>-backups` |
| Копии базы перед обновлением | `/var/backups/goyce-mahali/<окружение>/before-deploy`, пять последних |
| Образы | `ghcr.io/ganjali717/goyche-mahali/*` |
| Код инфраструктуры | `infra/`, решения в `docs/adr/infra-*` |

## Память

Измерено в CI на ARM64, как у сервера: 25 посетителей без пауз, 538 запросов в секунду, ни одной ошибки 5xx. Без кэша файлов. На x86-64 цифры такие же.

| Сервис | Лимит, МБ | В покое | Под нагрузкой |
|---|---|---|---|
| postgres | 256 | 58 | 66 |
| api | 384 | 26 | 41 |
| web | 224 | 22 | 61 |
| caddy | 64 | 12 | 21 |
| cloudflared | 96 | не измерено | не измерено |
| clamav | 1280 | 1 | 966 при проверке файла |
| **весь стек** | **1536** | **125** | **171, с антивирусом 1097** |

Сумма лимитов больше 1536, но вместе контейнеры за эту границу не выйдут: её держит ядро (`goyce-mahali.slice`). Антивирус живёт только во время проверки и 3 минуты после. Если на сервере свободно меньше 1200 МБ, он не запустится и загрузка файла вернёт ошибку.

## Каждый день

```sh
sudo goyce-mahali status            # версии и память
sudo goyce-mahali health staging    # всё ли в порядке
sudo goyce-mahali logs staging api
sudo goyce-mahali backups staging   # список бэкапов
```

Обновления: мерж в `main` обновляет staging, тег `vX.Y.Z` после подтверждения обновляет prod. Если деплой предупредил «Настройки сервера старее кода»:

```sh
cd /root/goyche-mahali && sudo git pull && sudo infra/deploy/install.sh
```

## Первый запуск

Каждый шаг можно повторять: готовое он не трогает. Если шаг не дал описанного результата, дальше не идите.

### 0. Что сделать самому

| Что | Как понять, что готово |
|---|---|
| Купить домен `goychemahali.az` | домен ваш |
| Cloudflare → Add a domain → `goychemahali.az`, план Free; у регистратора вписать два сервера имён, которые покажет Cloudflare | у домена в панели статус **Active** (от минут до суток) |
| В зоне удалить записи A, AAAA и CNAME, которые Cloudflare скопировал у регистратора | в DNS их нет |
| Zero Trust в панели открывается и показывает имя команды | если просит выбрать имя, выберите, план Free |
| Токен Cloudflare на 1 день, права: `infra/cloudflare/README.md` | токен скопирован, хранить его не нужно |
| Есть SSH-ключ ed25519 на вашем компьютере | `cat ~/.ssh/id_ed25519.pub` что-то показывает |
| GitHub → профиль → Packages: `backend`, `frontend`, `clamav`, `backup` → Package settings → Change visibility → **Public** | открываются без входа. Секретов в образах нет |

### 1. Посмотреть, ничего не меняя

```sh
sudo -i
git clone https://github.com/Ganjali717/goyche-mahali.git /root/goyche-mahali
cd /root/goyche-mahali
infra/bootstrap/run.sh --check
```

Удалось: последняя строка «Проверка закончена, изменений нет». В списке «чужие контейнеры» должен быть сайт ашыгов. «Не хватает памяти» или «Docker не установлен»: остановитесь.

### 2. Подготовить своё

```sh
infra/bootstrap/run.sh
infra/server/secrets.sh staging
```

Адрес сайта `staging.goychemahali.az`, домен `goychemahali.az`. На вопросы про R2, Telegram и SMTP пока Enter.
Удалось: «Готово. Изменений: …», а второй файл показал `есть` у `SESSION_KEY`, `TOTP_KEY`, `POSTGRES_PASSWORD`.

### 3. Cloudflare

```sh
infra/cloudflare/cf.sh plan staging
```

Удалось: «ничего не изменено», и в списке **только** имена на `goyce-mahali-`, правила и настройки зоны и адрес staging. Увидели чужое имя: не продолжайте. Затем:

```sh
infra/cloudflare/cf.sh apply staging
```

Удалось: «Готово», повторный `plan` показывает «Изменений будет: 0».

### 4. Ключи R2 и ключ для бэкапов

В панели R2 создайте два ключа, бакеты для каждого перечислены в `infra/cloudflare/README.md`.

```sh
infra/server/secrets.sh staging
nano /etc/goyce-mahali/backup-recipients.txt
infra/server/secrets.sh staging --status
```

В файл вставьте строку из `~/.ssh/id_ed25519.pub` **со своего компьютера**. Удалось: `НЕТ` в списке нет ни у кого.

### 5. Запустить

```sh
infra/deploy/install.sh
goyce-mahali deploy staging "$(git rev-parse origin/main)"
goyce-mahali run staging import
goyce-mahali run staging admin create
```

Удалось: «готово: staging …», `import` создал 104 села, `https://staging.goychemahali.az` открывается, а `/cms` сначала спрашивает почту и код.
«Образа … нет»: сборка `main` ещё идёт (вкладка Actions) или пакеты не открыты, шаг 0.

### 6. Бэкап и проверка

```sh
goyce-mahali backup staging
goyce-mahali health staging
goyce-mahali status
```

Удалось: «восстановлено в чистую базу … всё сошлось», «staging: всё в порядке». Соседний сайт по-прежнему открывается. С этого момента бэкап идёт сам каждую ночь.

### 7. Чтобы дальше обновлял GitHub

На своём компьютере, в новой папке:

```sh
ssh-keygen -t ed25519 -N '' -C github-staging -f goyce-ci-staging
cat goyce-ci-staging.pub
```

На сервере:

```sh
nano /root/ci.pub      # вставьте строку из goyce-ci-staging.pub
infra/deploy/install.sh --ci-key staging /root/ci.pub
echo "<SERVER_IP> $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
```

В GitHub создайте окружение `staging` и заполните его по таблице в [SECRETS.md](SECRETS.md). Переменную `STAGING_DEPLOY=on` включайте последней. Файл `goyce-ci-staging` потом сотрите.
Удалось: следующий мерж обновил staging, задание Staging зелёное. Если `--check` говорил, что SSH пускает только избранных, сначала добавьте туда `goyce-mahali`.

**Prod**: те же шаги со словом `prod`, адрес `goychemahali.az`, версия `v1.0.0` вместо sha. Перед ним проверьте память: `goyce-mahali status`.

## Сервер погиб: восстановление с нуля

Нужны: новый сервер, доступ к Cloudflare, приватная половина ключа владельца. Займёт около часа.

1. В панели Cloudflare скачайте из бакета бэкапов последний файл `secrets/….env.age`.
2. На своём компьютере: `age -d -i ~/.ssh/id_ed25519 ГГГГ-ММ-ДД.env.age > staging.env`.
3. Новый сервер целиком наш: `infra/bootstrap/run.sh --dedicated`. Общий, где Docker уже есть: без флага.
4. Перенесите `staging.env` в `/etc/goyce-mahali/staging.env`, права 0600 (`run.sh` поправит их сам), со своего компьютера сотрите. Верните и `backup-recipients.txt`.
5. `infra/deploy/install.sh`, затем `goyce-mahali deploy staging <sha>`.
6. `goyce-mahali restore staging latest`. Команда проверит бэкап, покажет, что делает, и попросит подтверждение.
7. Cloudflare настраивать не нужно: туннель с тем же токеном сам найдёт новый сервер.
8. `goyce-mahali health staging`, вход в CMS, `goyce-mahali backup staging`.

Пропали файлы в R2: `goyce-mahali restore-media staging` вернёт из копии недостающее.

## Что-то случилось

**Сайт лежит.** `goyce-mahali health staging` скажет, что именно.
- Контейнер не запущен: `logs staging <сервис>`, затем `restart staging`.
- Началось после обновления: `rollback staging`.
- Внутри отвечает, из интернета нет: `logs staging cloudflared`, затем состояние туннеля в Zero Trust → Networks.

**CMS не открывается, а сайт работает.** Так и задумано, если нет пропуска Access: проверьте, что почта есть в `EDITORS`. После изменения: `cf.sh apply staging`.

**Редактор испортил данные.** Сначала история версий в самой CMS. Если не помогло: `backups staging`, `restore staging db/daily/…`. Прежняя база остаётся рядом под именем `goyce_old_…`.

**Файлы не загружаются, «проверка не состоялась».** `docker logs goyce-mahali-shared-clamav-1`. Обычно мало свободной памяти или ещё не скачаны базы: в первый раз это несколько минут.

**Кончается место.** `docker system df`. Не запускайте `docker system prune`: он заденет соседний проект. Свои старые образы деплой убирает сам.

## Чего нет

- Вторая площадка для бэкапов: копии в том же аккаунте Cloudflare.
- Графики и история показателей.
- Автообновление Docker и образов PostgreSQL, Caddy, cloudflared, ClamAV: их версии закреплены по digest в файлах compose, меняются через PR.
