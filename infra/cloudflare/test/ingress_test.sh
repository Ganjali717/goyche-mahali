#!/usr/bin/env bash
# Маршруты туннеля проверяет сам cloudflared: какой адрес под каким правилом.
set -euo pipefail
cd "$(dirname "$0")/.."
image=cloudflare/cloudflared:2026.12.2@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
chmod 755 "$tmp"
node test/print-ingress.mjs >"$tmp/config.yml" # JSON это тоже YAML
cf() { docker run --rm -v "$tmp:/c:ro" "$image" tunnel --config /c/config.yml ingress "$@" 2>&1; }
out=$(cf validate) || { echo "FAIL: cloudflared не принял правила: $out"; exit 1; }
rule() { # адрес, номер правила с нуля
  local out
  out=$(cf rule "$1")
  grep -qE "Matched rule #$2\b" <<<"$out" || { echo "FAIL: $1 должен попасть в правило $2: $out"; exit 1; }
}
h=https://staging.goychemahali.az
for p in /cms /cms/ /cms/people /api/cms /api/cms/v1/people /api/%63ms/v1/people /%63ms; do rule "$h$p" 0; done
for p in / /cmsx /kend/basarkecer /api/v1/villages; do rule "$h$p" 1; done
rule https://other.example.com/cms 2
echo "OK: CMS под проверкой Access, остальное открыто"
