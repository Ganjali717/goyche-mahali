# Контекст сборки: корень репозитория.
#   docker build -f infra/backup/Dockerfile .
# В основе образ PostgreSQL: pg_dump нужной версии и чистая база для проверки.
FROM postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
# Версии apk не закрепляем: Alpine удаляет старые из репозитория, и сборка бы ломалась.
# hadolint ignore=DL3018
RUN apk upgrade --no-cache && apk add --no-cache age rclone \
  && rm -f /usr/local/bin/gosu \
  && install -d -o postgres -g postgres -m 700 /work
COPY infra/backup/backup.sh /usr/local/bin/backup
USER 70:70
WORKDIR /work
VOLUME ["/work"]
ENTRYPOINT ["backup"]
