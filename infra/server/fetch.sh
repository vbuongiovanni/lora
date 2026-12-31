#!/usr/bin/env bash
# Makes sure an image is on this machine:  fetch.sh REPOSITORY@sha256:DIGEST
# On Google Cloud it signs in to the registry with the server's own short-lived token, and keeps
# nothing afterwards.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
home=${LORA_HOME:-$here}
settings=${LORA_SETTINGS:-$home/stack.env}
image=$1

if docker image inspect "$image" >/dev/null 2>&1; then exit 0; fi

if [[ $(sed -n 's/^LORA_REGISTRY_LOGIN=//p' "$settings" | tail -n 1) != gcp ]]; then
  exec docker pull --quiet "$image"
fi

config=$(mktemp -d "${TMPDIR:-/tmp}/lora-registry.XXXXXX")
trap 'rm -r "$config"' EXIT
curl -fsS -H 'Metadata-Flavor: Google' \
  http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token |
  sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p' |
  docker --config "$config" login --username oauth2accesstoken --password-stdin "https://${image%%/*}" >/dev/null
docker --config "$config" pull --quiet "$image"
