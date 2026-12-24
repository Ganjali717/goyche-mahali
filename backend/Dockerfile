# Контекст сборки: корень репозитория, нужен data/goyce-db.json.
#   docker build -f backend/Dockerfile .
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /goyce ./cmd/goyce && mkdir -p /empty-media

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /goyce /goyce
COPY data/goyce-db.json /data/goyce-db.json
COPY --from=build --chown=nonroot:nonroot /empty-media /var/media
ENV STORAGE_DIR=/var/media
EXPOSE 8080
ENTRYPOINT ["/goyce"]
CMD ["serve"]
