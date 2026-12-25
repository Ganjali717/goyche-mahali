#!/usr/bin/env bash
# Итог CI. На входе JSON контекста needs в переменной NEEDS.
# Пропуск допустим только там, где задание detect само сказало «цели нет».
set -euo pipefail

: "${NEEDS:?нужен JSON контекста needs}"

bad=$(jq -r '
  (.detect.outputs // {}) as $o
  | to_entries[]
  | .key as $job | .value.result as $r
  | if $r == "success" then empty
    elif $r == "skipped" and (
        (["lint","test","build","e2e"] | index($job) != null) and $o[$job] == "false"
        or ($job == "images" and $o.images == "[]")
        or (($job == "deploy" or $job == "deploy-arm") and ($o.images | (contains("backend") and contains("frontend")) | not))
      ) then empty
    else "\($job): \($r)" end' <<<"$NEEDS")

skipped=$(jq -r '[to_entries[] | select(.value.result == "skipped") | .key] | join(", ")' <<<"$NEEDS")
if [[ -n $skipped ]]; then
  msg="ПРОПУЩЕНО, не проверено: $skipped"
  echo "::warning::$msg"
  [[ -z ${GITHUB_STEP_SUMMARY:-} ]] || echo "⚠️ $msg" >>"$GITHUB_STEP_SUMMARY"
fi

if [[ -n $bad ]]; then
  echo "::error::Не прошло: ${bad//$'\n'/; }"
  exit 1
fi
echo "Все запущенные проверки прошли."
