SHELL := /bin/bash
.DEFAULT_GOAL := help
DEV_DB := postgres://goyce:goyce@localhost:5432/goyce_dev?sslmode=disable

.PHONY: help deps lint format generate test build e2e migrate dev

help: ## список целей
	@grep -hE '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | sed 's/:.*## /\t/' | expand -t 14

frontend/node_modules: frontend/package-lock.json
	cd frontend && npm ci
	@touch $@

deps: frontend/node_modules ## зависимости фронтенда

lint: deps ## golangci-lint, tsc, eslint, prettier
	cd backend && golangci-lint run ./...
	cd frontend && npm run lint

format: deps ## привести код к формату
	cd backend && golangci-lint fmt ./...
	cd frontend && npm run format

generate: deps ## запросы sqlc, openapi.yaml из кода Go и типы TypeScript из него
	cd backend && $$(go env GOPATH)/bin/sqlc generate
	cd backend && go run ./cmd/apispec > api/openapi.yaml.tmp && mv api/openapi.yaml.tmp api/openapi.yaml
	cd frontend && npx openapi-typescript ../backend/api/openapi.yaml -o src/shared/api.gen.ts

test: deps ## unit и интеграционные тесты, DATABASE_URL из окружения
	@test -n "$$DATABASE_URL" || { echo "DATABASE_URL не задан: интеграционным тестам нужна база"; exit 1; }
	cd backend && go test -count=1 ./...
	cd frontend && npm test

build: deps ## бинарник goyce и фронтенд
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/goyce ./cmd/goyce
	cd frontend && npm run build

e2e: ## Playwright и axe против поднятого стека, адрес в E2E_BASE_URL (http://localhost:3000)
	e2e/setup.sh
	cd e2e && npm ci
	@test -n "$$E2E_CHROMIUM" || (cd e2e && npx playwright install chromium)
	cd e2e && npx playwright test

migrate: ## goyce migrate up
	cd backend && go run ./cmd/goyce migrate up

dev: export DATABASE_URL ?= $(DEV_DB)
dev: export APP_ENV = development
dev: deps migrate ## API на :8080 и сайт на :3000
	@trap 'kill 0' EXIT; (cd backend && go run ./cmd/goyce serve) & (cd frontend && npm run dev) & wait
