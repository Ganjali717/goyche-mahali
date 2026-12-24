#!/usr/bin/env bash
# Проверка сайтов снаружи, запускает GitHub Actions. Падение: один открытый issue,
# сайт ожил: комментарий и закрытие.
set -euo pipefail
: "${SITE_URLS:?}" "${GITHUB_REPOSITORY:?}"
title='Сайт не открывается'
api=repos/$GITHUB_REPOSITORY/issues
retry=${RETRY_SLEEP:-20}

probe() { # адрес -> пусто, если всё хорошо
  local code page
  for _ in 1 2 3; do
    page=$(curl -sS -m 25 -w '\n%{http_code}' "$1/" 2>/dev/null || true)
    code=${page##*$'\n'}
    if [[ $code == 200 && ${page,,} == *'<html'* && $(curl -s -m 25 -o /dev/null -w '%{http_code}' "$1/healthz" || true) == 200 ]]; then
      return 0
    fi
    sleep "$retry"
  done
  echo "- $1: код ${code:-нет ответа}"
}

report=''
for url in $SITE_URLS; do
  [[ $url =~ ^https://[a-z0-9.-]+$ ]] || { echo "::error::SITE_URLS: $url, нужен вид https://домен"; exit 1; }
  line=$(probe "$url")
  [[ -z $line ]] || report+=$line$'\n'
done
open=$(gh api "$api?state=open&labels=uptime" --jq '.[0].number // empty')

if [[ -n $report ]]; then
  echo "$report"
  if [[ -z $open ]]; then
    gh api "$api" -f title="$title" -f 'labels[]=uptime' -f 'labels[]=for:infra' \
      -f body="$report"$'\n'"Три попытки подряд, $(date -u +'%Y-%m-%d %H:%M') UTC. Что делать: docs/HANDOVER.md, раздел «Сайт лежит»." --jq .html_url
  fi
  echo "::error::Сайт не открывается"
  exit 1
fi
if [[ -n $open ]]; then
  gh api "$api/$open/comments" -f body="Сайт снова открывается, $(date -u +'%Y-%m-%d %H:%M') UTC." --jq .html_url
  gh api -X PATCH "$api/$open" -f state=closed --jq .state
fi
echo "Все адреса открываются."
