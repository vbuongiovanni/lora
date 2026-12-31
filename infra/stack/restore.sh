#!/bin/sh
# Run by the `restore` service before Litestream and Lora start.
set -eu
database=/data/lora.db
if [ ! -f "$database" ]; then
  # What is left of an older database would be applied to the restored one.
  rm -rf /data/.lora.db-litestream
  rm -f "$database-wal" "$database-shm"
  # Succeeds with nothing done when there is no backup yet; any other failure stops the start.
  litestream restore -config /etc/litestream.yml -if-replica-exists -integrity-check quick "$database"
fi
chown -R 1000:1000 /data
# Only the local test has a backup folder.
if [ -d /replica ]; then chown -R 1000:1000 /replica; fi
