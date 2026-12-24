#!/usr/bin/env bash
# Запуск инструментов проверки из образов, закреплённых по digest: у себя и в CI
# работает одно и то же. Репозиторий смонтирован в /src только для чтения.
#
#   tool.sh shellcheck|actionlint|hadolint|gitleaks|osv|grype [аргументы]
set -euo pipefail

root=$(git rev-parse --show-toplevel)
name=${1:?имя инструмента}
shift

case $name in
  shellcheck) image=koalaman/shellcheck:v0.12.0@sha256:58f379f5dc85dd049c9795f66706745f7cf9c8638f5149f4a5b87c0d42de4149 ;;
  actionlint) image=rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 ;;
  hadolint) image=hadolint/hadolint:v2.17.0@sha256:fcfb13bca1f605f3eb57d6afe57feb3451d1d4cbdfee1d3bdeeb3e7275b0f569 cmd=(hadolint) ;;
  gitleaks) image=zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f ;;
  osv) image=ghcr.io/google/osv-scanner:v2.8.1@sha256:d643fe87a1690564aad3675d994a2b602b03ac8284f54ee832b2222d0c0c2612 ;;
  grype) image=anchore/grype:v0.124.0@sha256:4a04a5aa499cf7b31034a7a64adc098d642ab35b76535db878503dfacf8e9a77 ;;
  *) echo "неизвестный инструмент: $name" >&2; exit 2 ;;
esac

opts=(--rm -v "$root:/src:ro" -w /src)
# Git внутри контейнера работает под другим пользователем.
opts+=(-e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/src)
[[ -z ${TOOL_MOUNT:-} ]] || opts+=(-v "$TOOL_MOUNT:/in:ro")
# За корпоративным прокси контейнеру нужны его адрес и корневой сертификат.
if [[ -n ${HTTPS_PROXY:-} ]]; then
  opts+=(--network host -e HTTPS_PROXY -e NO_PROXY)
  [[ -z ${SSL_CERT_FILE:-} ]] || opts+=(-v "$SSL_CERT_FILE:/ca.crt:ro" -e SSL_CERT_FILE=/ca.crt)
fi

exec docker run "${opts[@]}" "$image" ${cmd[@]+"${cmd[@]}"} "$@"
