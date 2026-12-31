#!/usr/bin/env bash
# Stops the containers in order, at shutdown: Lora first, so that it saves the clocks, then
# Litestream, which makes its last copy.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
if [[ -f ${LORA_STATE:-/mnt/disks/lora/state}/image.env ]]; then "$here/compose.sh" stop; fi
