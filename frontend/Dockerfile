# Контекст сборки: корень репозитория, нужны design/engine и design/packs.
#   docker build -f frontend/Dockerfile .
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY design /src/design
COPY frontend ./
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=160
WORKDIR /app
# В серверной сборке остаются react и react-router; среди зависимостей нет нативных модулей
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /src/frontend/dist ./dist
COPY frontend/server.mjs ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.mjs"]
