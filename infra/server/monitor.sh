#!/usr/bin/env bash
# Once a minute, sends Google the three things it cannot see from outside the server: how full the
# disks are, how much memory is free, and how far the backup is behind. This replaces the Ops
# Agent, which would take a good part of 2 GB of memory.
#
# LORA_MONITOR_PRINT=1 prints the request instead of sending it (used by the test).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
data=${LORA_DATA_MOUNT:-/mnt/disks/lora}
compose=${LORA_COMPOSE:-$here/compose.sh}
seen_file=${LORA_MONITOR_SEEN:-/run/lora-backup-seen}
meminfo=${LORA_MEMINFO:-/proc/meminfo}
# A change this recent may simply not have been copied yet.
grace=10

disk_used_percent() { df -P "$1" | awk 'NR == 2 { sub(/%/, "", $5); print $5 }'; }

memory_available_percent() {
  awk '/^MemTotal:/ { total = $2 } /^MemAvailable:/ { free = $2 } END { printf "%.1f", free * 100 / total }' "$meminfo"
}

# Seconds by which the backup is behind the database; 0 when it is up to date.
backup_lag_seconds() {
  local database=$data/data/lora.db changed newest now age behind
  if [[ ! -f $database ]]; then
    echo 0
    return
  fi
  # SQLite writes changes to the -wal file first.
  changed=$(stat -c %Y "$database-wal" 2>/dev/null || stat -c %Y "$database")
  # Listing the backup costs a little, so it is skipped while nothing has changed.
  if [[ $changed == "$(cat "$seen_file" 2>/dev/null || true)" ]]; then
    echo 0
    return
  fi
  newest=$("$compose" exec -T litestream litestream ltx -config /etc/litestream.yml -level all /data/lora.db 2>/dev/null |
    awk '$NF ~ /Z$/ { print $NF }' | sort | tail -n 1) || newest=""
  if [[ -z $newest ]]; then
    # There is a database, but the backup cannot be listed or is empty.
    echo 3600
    return
  fi
  newest=$(date -d "$newest" +%s)
  if ((changed <= newest + grace)); then
    echo "$changed" >"$seen_file"
    echo 0
    return
  fi
  now=$(date +%s)
  age=$((now - changed))
  behind=$((changed - newest))
  echo $((age > behind ? age : behind))
}

metadata() {
  if [[ -n ${LORA_MONITOR_PRINT:-} ]]; then
    case $1 in
      project/project-id) echo test-project ;;
      instance/id) echo 1 ;;
      instance/zone) echo projects/1/zones/test-zone ;;
    esac
    return
  fi
  curl -fsS -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1"
}

project=$(metadata project/project-id)
instance=$(metadata instance/id)
zone=$(metadata instance/zone)
zone=${zone##*/}
at=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# series NAME VALUE [LABELS]
series() {
  printf '{"metric":{"type":"custom.googleapis.com/lora/%s","labels":{%s}},' "$1" "${3:-}"
  printf '"resource":{"type":"gce_instance","labels":{"project_id":"%s","instance_id":"%s","zone":"%s"}},' \
    "$project" "$instance" "$zone"
  printf '"points":[{"interval":{"endTime":"%s"},"value":{"doubleValue":%s}}]}' "$at" "$2"
}

body=$(printf '{"timeSeries":[%s,%s,%s,%s]}' \
  "$(series disk_used_percent "$(disk_used_percent "$data")" '"disk":"data"')" \
  "$(series disk_used_percent "$(disk_used_percent /)" '"disk":"system"')" \
  "$(series memory_available_percent "$(memory_available_percent)")" \
  "$(series backup_lag_seconds "$(backup_lag_seconds)")")

if [[ -n ${LORA_MONITOR_PRINT:-} ]]; then
  printf '%s\n' "$body"
  exit 0
fi

token=$(metadata instance/service-accounts/default/token | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
# The token goes to curl on its input, so it never appears in the process list.
printf 'header = "Authorization: Bearer %s"\n' "$token" |
  curl -fsS -o /dev/null --config - -H 'Content-Type: application/json' --data "$body" \
    "https://monitoring.googleapis.com/v3/projects/$project/timeSeries"
