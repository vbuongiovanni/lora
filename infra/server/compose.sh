#!/usr/bin/env bash
# `docker compose` for the Lora stack, with its files and settings. On the server:
#
#   sudo /opt/lora/compose.sh ps
#   sudo /opt/lora/compose.sh logs --tail 100 lora
#
# The LORA_HOME, LORA_STATE, LORA_SETTINGS and LORA_OVERRIDE variables point a local test elsewhere.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
home=${LORA_HOME:-$here}
state=${LORA_STATE:-/mnt/disks/lora/state}
settings=${LORA_SETTINGS:-$home/stack.env}
override=${LORA_OVERRIDE:-$home/compose.gcp.yaml}

arguments=(--env-file "$settings")
# Written by release.sh; on the data disk, so a rebuilt server knows what it was running.
if [[ -f $state/image.env ]]; then arguments+=(--env-file "$state/image.env"); fi
arguments+=(-f "$home/compose.yaml" -f "$override")

# Compose does not notice that a mounted file's contents have changed. With its checksum in a label,
# `up` replaces the container that reads it. (Caddy is left alone: see the guide.)
LITESTREAM_CONFIG_CHECKSUM=$(cksum <"$home/litestream.yml" | tr ' ' '-')
export LITESTREAM_CONFIG_CHECKSUM

exec docker compose "${arguments[@]}" "$@"
