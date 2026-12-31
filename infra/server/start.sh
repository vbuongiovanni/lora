#!/usr/bin/env bash
# Brings up whatever was last released. Run at every boot, and after a configuration change.
# A server that has never had a release has nothing to start.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
state=${LORA_STATE:-/mnt/disks/lora/state}

if [[ ! -f $state/image.env ]]; then
  echo 'start: nothing has been released to this server yet'
  exit 0
fi

# The same lock as release.sh, so that a boot never runs into a release.
exec 8>"$state/release.lock"
flock -w 600 8

"$here/fetch.sh" "$(sed -n 's/^LORA_IMAGE=//p' "$state/image.env")"
"$here/compose.sh" up -d --remove-orphans
