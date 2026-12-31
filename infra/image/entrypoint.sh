#!/bin/sh
# TR42: two Lora processes must never use one database. The kernel lock is shared by every
# container that mounts the folder, and is released when the process holding it ends.
set -eu
exec 9>"${DATA_DIR:?}/.lora.lock"
if ! flock -n 9; then
  echo '{"level":"error","event":"startFailed","error":"another Lora process is using the data folder"}'
  exit 75
fi
# `exec` keeps descriptor 9 open, so the lock lasts as long as the server does.
exec "$@"
