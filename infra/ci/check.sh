#!/usr/bin/env bash
# Проверки инфраструктуры. Без аргументов запускает всё, иначе перечисленное:
#   check.sh shell actions dockerfiles secrets deps selftest
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tool=infra/ci/tool.sh

shell() {
  local files=()
  mapfile -t files < <(git ls-files -co --exclude-standard | while read -r f; do
    [[ -f $f ]] || continue
    first=''
    IFS= read -r -n 64 first <"$f" 2>/dev/null || true
    if [[ $f == *.sh || $first =~ ^\#!.*[/\ ](ba)?sh([[:space:]]|$) ]]; then echo "$f"; fi
  done)
  "$tool" shellcheck -x "${files[@]}"
  echo "shellcheck: файлов ${#files[@]}"
}

actions() {
  "$tool" actionlint -color
  # Сторонние actions только по полному SHA с версией в комментарии.
  if grep -rnE '^[[:space:]-]*uses:' .github | grep -vE 'uses: (\./|[^@[:space:]]+@[0-9a-f]{40} # v[0-9])'; then
    echo "выше: action не закреплён по полному SHA" >&2
    return 1
  fi
  if grep -rnE '^[[:space:]]*(pull_request_target|workflow_run):' .github/workflows; then
    echo "выше: событие отдаёт секреты коду из форка" >&2
    return 1
  fi
}

dockerfiles() {
  local files=()
  mapfile -t files < <(git ls-files -co --exclude-standard | grep -E '(^|/)Dockerfile(\.[^/]+)?$')
  ((${#files[@]})) || { echo "Dockerfile пока нет"; return 0; }
  "$tool" hadolint --failure-threshold warning "${files[@]}"
  echo "hadolint: файлов ${#files[@]}"
}

secrets() {
  # Вся история, а не только последний коммит.
  "$tool" gitleaks git --no-banner --redact --verbose /src
  # Файлы с атрибутом -diff (данные) в истории видны как двоичные, поэтому ещё и
  # сами файлы. Только те, что попадут в git: личный .env не утечка.
  local copy rc=0
  copy=$(mktemp -d)
  git ls-files -z -co --exclude-standard | tar -c --null --ignore-failed-read -T - 2>/dev/null | tar -x -C "$copy"
  chmod 755 "$copy"
  TOOL_MOUNT=$copy "$tool" gitleaks dir --no-banner --redact --verbose /in || rc=$?
  rm -rf "$copy"
  return "$rc"
}

deps() {
  local rc=0
  "$tool" osv scan source --recursive /src || rc=$?
  if ((rc == 128)); then
    echo "::warning::Файлов зависимостей ещё нет: проверка зависимостей ПРОПУЩЕНА"
    return 0
  fi
  return "$rc"
}

selftest() {
  local t
  for t in infra/ci/test/*.sh infra/server/test/*.sh infra/monitor/test/*.sh; do
    echo "== $t"
    bash "$t"
  done
}

(($#)) || set -- shell actions dockerfiles secrets deps selftest
for c in "$@"; do
  case $c in
    shell | actions | dockerfiles | secrets | deps | selftest) echo "### $c"; "$c" ;;
    *) echo "неизвестная проверка: $c" >&2; exit 2 ;;
  esac
done
