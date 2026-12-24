# Cloudflare

Аккаунт общий с goycheashig.az. Код создаёт и меняет **только** ресурсы с именем на `goyce-mahali-`, чужие отказывается трогать, а удалять не умеет вообще.

```sh
sudo infra/server/secrets.sh staging        # ключи и адреса
sudo infra/cloudflare/cf.sh plan staging    # показать, ничего не меняя
sudo infra/cloudflare/cf.sh apply staging   # сделать
```

Повторный `apply` меняет только отличия. Токен вводится скрыто при каждом запуске и не сохраняется.

## Что создаётся

| Ресурс | Имя (`<env>` это `staging` или `prod`) |
|---|---|
| Tunnel | `goyce-mahali-<env>` |
| Access: приложение и политика для `/cms` и `/api/cms` | `goyce-mahali-<env>-cms`, `goyce-mahali-<env>-editors` |
| R2, четыре бакета приложения | `goyce-mahali-<env>-public`, `-protected`, `-masters`, `-quarantine` |
| R2, бакет бэкапов | `goyce-mahali-<env>-backups` |
| Worker для `/media/*` | `goyce-mahali-<env>-media` |
| Turnstile | `goyce-mahali-<env>` |
| DNS `SITE_HOST` → туннель | комментарий записи `goyce-mahali-<env>` |
| WAF, ограничение частоты, правила кэша | на зону, `ref` каждого правила с префиксом |
| Настройки зоны | HTTPS всегда, TLS от 1.2 |

- **CMS закрыта двумя замками.** Access спрашивает почту и код, а cloudflared отдельно проверяет пропуск. Если приложение Access случайно удалят, CMS перестанет открываться, а не откроется всем.
- **Бакеты закрыты**, адрес r2.dev выключен. Файлы отдаёт только Worker: публичные из `public`, остальные по подписанной ссылке.
- `quarantine`: сами удаляются только части загрузок (`upload/`) старше 30 дней. Файлы народного архива (`submission/`) не удаляются никогда. Недокачанные части во всех бакетах живут 7 дней.
- `backups`: дневные копии базы живут 35 дней, месячные 370, медиа всегда. Первые 30 дней копию базы не может стереть или подменить никто, даже взломанный сервер.

## Когда код откажется работать

- у ресурса нет префикса или он не был опознан как наш;
- на адресе сайта уже есть запись DNS, созданная не нами;
- маршрут `/media/*` занят чужим Worker;
- в зоне есть чужие сайты (тогда не трогает WAF, кэш и TLS);
- в настройках указана зона goycheashig.az.

## Права токена

Панель → My Profile → API Tokens → Create Custom Token. Именно **пользовательский** токен: Turnstile не работает с токенами аккаунта. Срок действия поставьте 1 день, потом токен не нужен.

| Область | Право | Зачем |
|---|---|---|
| Account | Cloudflare Tunnel: Edit | туннель и его маршруты |
| Account | Access: Apps and Policies: Edit | вход в CMS |
| Account | Access: Organizations, Identity Providers, and Groups: Read | имя команды Zero Trust |
| Account | Workers R2 Storage: Edit | бакеты и сроки хранения |
| Account | Workers Scripts: Edit | Worker |
| Account | Turnstile: Edit | виджет |
| Zone | Zone: Read | найти зону |
| Zone | DNS: Edit | запись сайта |
| Zone | Workers Routes: Edit | маршрут `/media/*` |
| Zone | Zone WAF: Edit | WAF и ограничение частоты |
| Zone | Cache Rules: Edit | правила кэша |
| Zone | Zone Settings: Edit | HTTPS и TLS |

Account Resources: только ваш аккаунт. Zone Resources: **только** `goychemahali.az`, не «All zones». Права уровня Account ограничить одним проектом Cloudflare не позволяет, поэтому префикс проверяет сам код (`lib/guard.mjs`).

Нужны ещё два ключа R2: панель → R2 → Manage API Tokens → Object Read & Write, только перечисленные бакеты. Их спросит `secrets.sh`, когда бакеты уже есть.

| Ключ | Бакеты |
|---|---|
| приложение | `-public`, `-protected`, `-masters`, `-quarantine` |
| бэкапы | `-backups`, `-protected`, `-masters`, `-quarantine` |

У приложения нет доступа к бэкапам: взлом сайта до них не дотянется.

## Проверки

`npm ci && npm test`: Worker в настоящем workerd, управление на поддельном API, где каждый запрос сверяется с официальной схемой Cloudflare. `test/ingress_test.sh`: маршруты проверяет настоящий cloudflared.
