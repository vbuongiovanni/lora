#!/usr/bin/env bash
# Releases one image of the Lora server, chosen by digest, and puts the one before it back if the
# new one is not healthy in time (TR45, TR50, TR51). Only the Lora container is replaced, and the
# old one has stopped before the new one starts (TR42).
#
#   release.sh REPOSITORY@sha256:DIGEST
#   release.sh --previous                  # go back one version
#
# Exit codes: 0 released; 1 the new version failed and the one before is running again;
# 2 nothing was changed; 3 neither version is healthy, someone has to look.
#
# This is the only thing the GitHub deploy account may run as root, so it accepts nothing but a
# digest from our own repository.
set -euo pipefail
# A dropped SSH connection must not stop a release half way.
trap '' HUP PIPE

here=$(cd "$(dirname "$0")" && pwd)
home=${LORA_HOME:-$here}
state=${LORA_STATE:-/mnt/disks/lora/state}
settings=${LORA_SETTINGS:-$home/stack.env}
timeout=${LORA_HEALTH_TIMEOUT:-30}

say() { echo "release: $*" 2>/dev/null || true; }
die() {
  say "$*" >&2
  exit 2
}
# setting NAME FILE: empty when the file does not exist yet.
setting() { if [[ -f $2 ]]; then sed -n "s/^$1=//p" "$2" | tail -n 1; fi; }
compose() { "$here/compose.sh" "$@"; }

[[ $# -eq 1 ]] || die "usage: release.sh REPOSITORY@sha256:DIGEST | --previous"
repository=$(setting LORA_REPOSITORY "$settings")
[[ -n $repository ]] || die "LORA_REPOSITORY is missing from $settings"

lockdir=""
clean_up() {
  if [[ -n $lockdir ]]; then rmdir "$lockdir"; fi
}
trap clean_up EXIT

# One release or start at a time. macOS, where the local test runs, has no flock.
if command -v flock >/dev/null; then
  exec 8>"$state/release.lock"
  flock -n 8 || die "another release or start is running"
else
  mkdir "$state/release.lockdir" 2>/dev/null || die "another release is running"
  lockdir=$state/release.lockdir
fi

current=$(setting LORA_IMAGE "$state/image.env")
previous=$(setting LORA_PREVIOUS_IMAGE "$state/image.env")

if [[ $1 == --previous ]]; then
  [[ -n $previous ]] || die "there is no earlier release to go back to"
  target=$previous
else
  target=$1
fi
digest=${target#"$repository@sha256:"}
[[ $target == "$repository@sha256:"* && $digest =~ ^[0-9a-f]{64}$ ]] ||
  die "expected $repository@sha256:<64 hex digits>"

# Fetch before anything is stopped, so that the pause players see is short.
"$here/fetch.sh" "$target" || die "could not fetch $target"

healthy_within_timeout() {
  local deadline=$((SECONDS + timeout))
  while ((SECONDS < deadline)); do
    if LORA_IMAGE=$1 compose exec -T lora /app/healthcheck.sh >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}

# Replaces the Lora container only. The first release also starts Caddy and Litestream.
deploy() {
  if [[ -z $current ]]; then
    LORA_IMAGE=$1 compose up -d || return 1
  else
    LORA_IMAGE=$1 compose up -d --no-deps lora || return 1
  fi
  healthy_within_timeout "$1"
}

say "releasing $target"
if ! deploy "$target"; then
  say "not healthy within ${timeout}s; its last log lines:"
  LORA_IMAGE=$target compose logs --no-log-prefix --tail 20 lora || true
  if [[ -z $current ]]; then
    LORA_IMAGE=$target compose stop lora || true
    say "there is no earlier version, so Lora is stopped"
    exit 1
  fi
  say "putting back $current"
  if deploy "$current"; then
    say "the previous version is running again"
    exit 1
  fi
  say "the previous version is not healthy either"
  exit 3
fi

if [[ $target != "$current" ]]; then previous=$current; fi
printf 'LORA_IMAGE=%s\nLORA_PREVIOUS_IMAGE=%s\n' "$target" "$previous" >"$state/image.env.new"
mv "$state/image.env.new" "$state/image.env"
# Starts anything that had been stopped, without replacing it.
compose up -d --no-recreate >/dev/null 2>&1 || say "warning: check 'compose.sh ps'"

# Keep this version and the one before; older ones would fill the small disk.
docker images --digests --format '{{.Repository}}@{{.Digest}}' "$repository" |
  while read -r image; do
    if [[ $image != "$target" && $image != "$previous" && $image != *'<none>' ]]; then
      docker rmi "$image" >/dev/null 2>&1 || true
    fi
  done
say "healthy"
