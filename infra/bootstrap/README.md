# Подготовка сервера

Rocky Linux 10, ARM64 или x86-64. Запуск от root, повторять можно сколько угодно: где менять нечего, модуль ничего не делает и возвращает 0.

```sh
infra/bootstrap/run.sh             # всё
infra/bootstrap/run.sh ssh docker  # только эти модули
```

| Модуль | Что делает |
|---|---|
| `base` | пакеты, точное время, UTC, SELinux enforcing |
| `user` | `goyce` с sudo; ключ копируется из `/root/.ssh/authorized_keys` |
| `ssh` | вход только по ключу, root не входит |
| `firewall` | снаружи открыт только SSH и ICMP |
| `updates` | обновления безопасности в 23:30 UTC, перезагрузка только если нужна |
| `swap` | файл подкачки 2 ГБ |
| `docker` | Docker CE, порты контейнеров по умолчанию только на 127.0.0.1 |
| `logs` | пределы для journald, ротация `/var/log/goyce-mahali` |
| `dirs` | каталоги, права 0600 на `/etc/goyce-mahali/*.env` |

Настройки, если значения по умолчанию не подходят, в `/etc/goyce-mahali/bootstrap.conf`: `ADMIN_USER=goyce`, `SWAP_MB=2048`.

**Не закрывайте сессию root**, пока не вошли во втором окне: `ssh goyce@<SERVER_IP>`, затем `sudo -v`. Без ключа модуль `ssh` откажется работать, запереть сервер он не может.

Сам Docker автоматически не обновляется: в его репозитории нет пометок безопасности. Раз в месяц: `sudo dnf upgrade 'docker*' containerd.io`.

Проверка: `infra/bootstrap/test/run.sh` поднимает чистый Rocky Linux 10 в контейнере, запускает всё дважды и сравнивает состояние. В CI это идёт на ARM64.
