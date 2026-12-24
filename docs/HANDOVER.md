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

Измерено в CI на ВМ x86-64 с 25 посетителями без пауз (364 запроса в секунду, ни одной ошибки 5xx). Без кэша файлов.

| Сервис | Лимит, МБ | В покое | Под нагрузкой |
|---|---|---|---|
| postgres | 256 | 38 | 46 |
| api | 384 | 34 | 47 |
| web | 224 | 23 | 58 |
| caddy | 64 | 13 | 29 |
| cloudflared | 96 | не измерено | не измерено |
| clamav | 1280 | 2 | 968 при проверке файла |
| **весь стек** | **1536** | **113** | **157, с антивирусом 1088** |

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

На сервере. Каждый шаг можно повторять.

```sh
sudo git clone https://github.com/Ganjali717/goyche-mahali.git /root/goyche-mahali
sudo -i
cd /root/goyche-mahali
infra/bootstrap/run.sh --check          # только смотрит
infra/bootstrap/run.sh
infra/server/secrets.sh staging         # про R2 пока Enter
infra/cloudflare/cf.sh plan staging     # только смотрит
infra/cloudflare/cf.sh apply staging
# в панели Cloudflare создайте два ключа R2 (infra/cloudflare/README.md)
infra/server/secrets.sh staging         # теперь ключи R2
nano /etc/goyce-mahali/backup-recipients.txt    # ваш публичный ключ ssh-ed25519
infra/deploy/install.sh
goyce-mahali deploy staging "$(git rev-parse origin/main)"
goyce-mahali run staging import
goyce-mahali run staging admin create
goyce-mahali backup staging             # после него включается ежедневный бэкап
goyce-mahali health staging
```

Образы появляются после первой успешной сборки `main`. Сервер скачивает их без пароля, поэтому каждый пакет один раз сделайте открытым: GitHub → профиль → Packages → пакет → Package settings → Change visibility → Public. Секретов в образах нет.

Чтобы дальше обновлял GitHub, на своём компьютере:

```sh
ssh-keygen -t ed25519 -N '' -C github-staging -f goyce-ci-staging
```

`goyce-ci-staging.pub` перенесите на сервер и там:

```sh
infra/deploy/install.sh --ci-key staging goyce-ci-staging.pub
echo "<SERVER_IP> $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"    # это DEPLOY_KNOWN_HOSTS
```

Секреты и переменные GitHub: [SECRETS.md](SECRETS.md). Если `bootstrap --check` сказал, что SSH пускает только избранных, добавьте туда `goyce-mahali`.

Prod: всё то же со словом `prod`, а версия вида `v1.0.0`.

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
