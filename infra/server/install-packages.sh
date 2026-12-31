#!/usr/bin/env bash
# install-packages.sh PACKAGE...
#
# Installs what is missing. At a first boot Ubuntu's own updater often holds apt's locks, so this
# waits for them, and tries again a limited number of times.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

attempts=${APT_ATTEMPTS:-10}
lock_wait=${APT_LOCK_SECONDS:-120}
pause=${APT_RETRY_SECONDS:-30}

missing=()
for package in "$@"; do
  # shellcheck disable=SC2016 # ${Status} is dpkg-query's own placeholder
  [[ $(dpkg-query -W -f='${Status}' "$package" 2>/dev/null) == 'install ok installed' ]] || missing+=("$package")
done
((${#missing[@]})) || exit 0

# apt waits this long for dpkg's lock, but not for the lock on the package lists: hence the retries.
apt=(apt-get -q -o "DPkg::Lock::Timeout=$lock_wait")
for ((attempt = 1; attempt <= attempts; attempt++)); do
  if "${apt[@]}" update && "${apt[@]}" install -y --no-install-recommends "${missing[@]}"; then exit 0; fi
  echo "install-packages: attempt $attempt of $attempts failed" >&2
  if ((attempt < attempts)); then sleep "$pause"; fi
done
exit 1
