#!/usr/bin/env bash
# Start Tinybird Local (`tb local start`) on the build CI runs. tb always runs
# tinybirdco/tinybird-local:latest, --skip-new-version keeps the local copy of
# that tag, and tb restarts an existing container on whatever image it was made
# from. So the pinned build is pulled and tagged as latest, and a tinybird-local
# container on another build is removed first (tb keeps no data in it unless
# started with --volumes-path).
#
#   pnpm run tinybird:local:start
set -euo pipefail

readonly TAG="tinybirdco/tinybird-local:latest"
readonly CONTAINER="tinybird-local"
image="$("$(dirname "$0")/ci/tinybird-local-image.sh")"

docker pull --quiet "$image" >/dev/null
docker tag "$image" "$TAG"

pinned_id="$(docker image inspect --format '{{.Id}}' "$TAG")"
current_id="$(docker container inspect --format '{{.Image}}' "$CONTAINER" 2>/dev/null || true)"
if [ -n "$current_id" ] && [ "$current_id" != "$pinned_id" ]; then
  echo "replacing $CONTAINER, which runs another Tinybird Local build" >&2
  docker rm -f "$CONTAINER" >/dev/null
fi

exec tb local start --skip-new-version "$@"
