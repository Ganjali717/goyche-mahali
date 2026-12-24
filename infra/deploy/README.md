# Деплой

```sh
sudo goyce-mahali status                       # что работает, сколько памяти
sudo goyce-mahali deploy staging <sha>         # вручную, обычно это делает GitHub
sudo goyce-mahali rollback staging             # вернуть предыдущую версию
sudo goyce-mahali logs staging api
sudo goyce-mahali run staging admin create     # команда приложения
sudo goyce-mahali restart staging              # применить новые секреты
```

| Событие | Что происходит |
|---|---|
| Мерж в `main` | проверки → образы amd64 и arm64 в GHCR → staging |
| Тег `vX.Y.Z` | образам этого коммита даётся имя версии → ожидание подтверждения → prod |
| Нет `STAGING_DEPLOY=on` или `PROD_DEPLOY=on` | образы публикуются, деплой пропускается с предупреждением |

Порядок внутри `deploy`: скачать образы, копия базы, миграции, переключение, проверка через Caddy. Не ответило за 90 секунд: сама возвращается прежняя версия.

Файлы на сервере: `/opt/goyce-mahali/app` (настройки), `/opt/goyce-mahali/state` (какая версия работает), `/etc/goyce-mahali` (секреты).

Проверки: `test/vm.sh` проходит весь путь на настоящей ВМ с SELinux, `test/on_server.sh` то же на готовой одноразовой машине.
