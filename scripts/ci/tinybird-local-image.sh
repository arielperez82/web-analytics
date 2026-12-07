#!/usr/bin/env bash
# Print the Tinybird Local image CI runs, pinned by digest in the workflow, so
# local runs use the same build. `pnpm run check:tinybird-local-image` keeps
# every workflow on that one pin.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
readonly WORKFLOW="$root/.github/workflows/tinybird-local.yml"

image="$(grep -m1 -oE 'tinybirdco/tinybird-local@sha256:[a-f0-9]{64}' "$WORKFLOW" || true)"
if [ -z "$image" ]; then
  echo "no Tinybird Local image pinned by digest in $WORKFLOW" >&2
  exit 1
fi
printf '%s\n' "$image"
