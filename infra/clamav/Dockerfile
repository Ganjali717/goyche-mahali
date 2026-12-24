# Контекст сборки: корень репозитория.
#   docker build -f infra/clamav/Dockerfile .
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY infra/clamav/go.mod infra/clamav/*.go ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /ondemand .

FROM clamav/clamav-debian:stable_base@sha256:393e35d9bfa0bad89732073c2cff6d9ea73a31bb80d85207672b26fbf29c02de
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* && install -d -o clamav -g clamav /scan
COPY --from=build /ondemand /usr/local/bin/ondemand
COPY infra/clamav/clamd.conf infra/clamav/freshclam.conf /etc/goyce/
USER 1000:1000
VOLUME ["/var/lib/clamav", "/scan"]
EXPOSE 3310
HEALTHCHECK --interval=30s --timeout=5s CMD ["ondemand", "ping"]
ENTRYPOINT ["ondemand"]
