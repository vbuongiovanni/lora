#!/usr/bin/env bash
# format-disk.sh DEVICE
#
# Leaves an ext4 disk as it is, formats a disk that is entirely blank, and refuses anything else.
# The data disk holds the games: when in doubt, this does nothing and fails.
set -euo pipefail

device=$1
refuse() {
  echo "format-disk: $device is not ext4 and not blank ($1). Nothing was changed." >&2
  exit 1
}

[[ -r $device ]] || refuse "cannot be read"

found=0
filesystem=$(blkid -p -s TYPE -o value "$device") || found=$?
if [[ $filesystem == ext4 ]]; then exit 0; fi

# blkid exits 2 when it recognises nothing. Any other answer is not "blank".
[[ $found -eq 2 && -z $filesystem ]] || refuse "it holds a filesystem or a partition table"
signatures=$(wipefs --no-act --noheadings "$device")
[[ -z $signatures ]] || refuse "it has a known signature"
# Data without any signature is still data: the first and last 16 MB must be zeros.
for end in head tail; do
  [[ $("$end" -c 16777216 "$device" | tr -d '\0' | wc -c) -eq 0 ]] || refuse "it has data on it"
done

echo "format-disk: $device is blank, formatting it"
mkfs.ext4 -q -L lora-data "$device"
