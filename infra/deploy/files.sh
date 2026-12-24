# shellcheck shell=bash
# shellcheck disable=SC2034 # читают install.sh и config-hash.sh
# Что попадает на сервер в /opt/goyce-mahali/app.
FILES=(
  compose.prod.yml
  compose.shared.yml
  infra/caddy/Caddyfile
  infra/server/lib.sh
  infra/deploy/goyce-mahali
  infra/deploy/ci-gate
  infra/monitor/monitor
  infra/deploy/systemd/goyce-mahali-monitor@.service
  infra/deploy/systemd/goyce-mahali-monitor@.timer
  infra/deploy/systemd/goyce-mahali-backup@.service
  infra/deploy/systemd/goyce-mahali-backup@.timer
)
