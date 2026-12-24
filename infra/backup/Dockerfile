# Контекст сборки: корень репозитория.
#   docker build -f infra/backup/Dockerfile .
# В основе образ PostgreSQL: pg_dump нужной версии и чистая база для проверки.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS tools
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY infra/backup/tools/go.mod infra/backup/tools/go.sum ./
RUN go mod download
COPY infra/backup/tools/main.go ./
RUN export CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
  && go build -trimpath -ldflags="-s -w" -o /out/rclone . \
  && go build -trimpath -ldflags="-s -w" -o /out/ filippo.io/age/cmd/age filippo.io/age/cmd/age-keygen

FROM postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
RUN apk upgrade --no-cache && rm -f /usr/local/bin/gosu \
  && install -d -o postgres -g postgres -m 700 /work
COPY --from=tools /out/ /usr/local/bin/
COPY infra/backup/backup.sh /usr/local/bin/backup
USER 70:70
WORKDIR /work
VOLUME ["/work"]
ENTRYPOINT ["backup"]
