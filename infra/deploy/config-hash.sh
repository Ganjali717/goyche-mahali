#!/usr/bin/env bash
# Отпечаток всего, что install.sh кладёт на сервер. Одинаков в CI и на сервере.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=infra/deploy/files.sh
source infra/deploy/files.sh
for f in "${FILES[@]}"; do sha256sum <"$f"; done | sha256sum | cut -d' ' -f1
