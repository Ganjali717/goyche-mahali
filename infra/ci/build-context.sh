#!/usr/bin/env bash
# Контекст сборки образа. Если Dockerfile берёт файлы из соседних папок
# (data/, design/), контекстом служит корень, иначе папка приложения.
# Developer задаёт это строкой в Dockerfile: «# context: .»
set -euo pipefail
app=${1:?backend или frontend}
ctx=$(sed -nE 's/^#[[:space:]]*context:[[:space:]]*(\S+)[[:space:]]*$/\1/p' "$app/Dockerfile" | head -n1)
case $ctx in
  '') echo "$app" ;;
  .) echo . ;;
  *) echo "в $app/Dockerfile допустимо только «# context: .»" >&2; exit 1 ;;
esac
