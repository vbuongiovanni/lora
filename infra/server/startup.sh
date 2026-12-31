#!/usr/bin/env bash
# The server's startup script. Google runs it at every boot, and `google_metadata_script_runner
# startup` runs it again to apply a change from Terraform. It only changes what is not yet right.
#
# Terraform puts this script, the files it installs and the settings into the instance's metadata.
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive

home=/opt/lora
data=/mnt/disks/lora
disk=/dev/disk/by-id/google-lora-data

metadata() {
  curl -fsS --retry 5 -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1"
}
attribute() { metadata "instance/attributes/$1"; }

# A setup that fails must not go unnoticed: it is reported to Cloud Logging, where an alert looks
# for it, and tried again after 10 minutes, a few times for each boot.
tries=/run/lora-setup-failures
step=start
# report ATTEMPT STATUS
report() {
  local project instance zone name token body
  project=$(metadata project/project-id)
  instance=$(metadata instance/id)
  name=$(metadata instance/name)
  zone=$(metadata instance/zone)
  token=$(metadata instance/service-accounts/default/token | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
  body=$(printf '{"logName":"projects/%s/logs/lora-setup","resource":{"type":"gce_instance","labels":{"project_id":"%s","instance_id":"%s","zone":"%s"}},"entries":[{"severity":"ERROR","jsonPayload":{"event":"setupFailed","instance":"%s","step":"%s","exit":%d,"attempt":%d}}]}' \
    "$project" "$project" "$instance" "${zone##*/}" "$name" "$step" "$2" "$1")
  # The token goes to curl on its input, so it never appears in the process list.
  printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl -fsS --retry 5 -o /dev/null --config - -H 'Content-Type: application/json' --data "$body" \
      https://logging.googleapis.com/v2/entries:write
}
finish() {
  local status=$? attempt
  trap - EXIT ERR
  set +e
  if ((status == 0)); then
    rm -f "$tries"
    exit 0
  fi
  attempt=$(($(cat "$tries" 2>/dev/null || echo 0) + 1))
  echo "$attempt" >"$tries"
  echo "startup: FAILED at $step (exit $status, attempt $attempt since boot)"
  report "$attempt" "$status" || echo 'startup: could not report the failure to Cloud Logging'
  if ((attempt < 6)); then
    # --collect: a unit that failed does not keep its name for itself.
    systemd-run --collect --on-active=10min --unit="lora-setup-retry-$attempt" \
      "$(command -v google_metadata_script_runner || echo /usr/bin/google_metadata_script_runner)" startup
  fi
  exit "$status"
}
trap 'step="line $LINENO"' ERR
trap finish EXIT

# A retry, a reboot and a person may all start this; one at a time.
exec 9>/run/lora-startup.lock
flock -w 1800 9

# 1. The stack and its scripts. `cat >` keeps each file's identity, so that containers which have
# one mounted see the new contents.
install -d -m 0755 "$home"
temporary=$(mktemp)
# install_file NAME MODE
install_file() {
  attribute "lora-file-${1//./-}" >"$temporary"
  if ! cmp -s "$temporary" "$home/$1"; then
    if [[ $1 == Caddyfile && -f $home/$1 ]]; then
      echo 'startup: Caddyfile changed. Reload Caddy when convenient; it drops connections (see the guide).'
    fi
    cat "$temporary" >"$home/$1"
  fi
  chmod "$2" "$home/$1"
}
for name in compose.yaml compose.gcp.yaml Caddyfile litestream.yml stack.env; do install_file "$name" 0644; done
for name in restore.sh compose.sh release.sh fetch.sh start.sh stop.sh monitor.sh format-disk.sh firewall.sh \
  install-packages.sh; do
  install_file "$name" 0755
done
rm "$temporary"

# 2. Software, from Ubuntu's own packages so that security updates cover it (TR53).
"$home/install-packages.sh" docker.io docker-compose-v2 unattended-upgrades

# 3. The data disk (TR54): formatted only if blank, then mounted here at every boot.
"$home/format-disk.sh" "$disk"
install -d -m 0755 "$data"
if ! mountpoint -q "$data"; then
  uuid=$(blkid -s UUID -o value "$disk")
  # A replaced disk has a new UUID, so any older line for this folder goes.
  sed -i "\\| $data |d" /etc/fstab
  echo "UUID=$uuid $data ext4 defaults,discard,nofail 0 2" >>/etc/fstab
  mount "$data"
fi
mountpoint -q "$data"
resize2fs "$disk" >/dev/null 2>&1 || true # after the disk has been made bigger in Terraform
# These exist only on the data disk: compose refuses to start when they are missing.
install -d -m 0700 -o 1000 -g 1000 "$data/data"
install -d -m 0700 "$data/state" "$data/caddy" "$data/caddy-config"

# 4. Docker: containers keep running while Docker itself is updated, the iptables backend stays
# (firewall.sh needs its DOCKER-USER chain), and our rules are applied each time Docker starts.
install -d -m 0755 /etc/docker /etc/systemd/system/docker.service.d
dropin=$'[Service]\nExecStartPost=-'"$home/firewall.sh"
if [[ $(cat /etc/systemd/system/docker.service.d/lora.conf 2>/dev/null || true) != "$dropin" ]]; then
  echo "$dropin" >/etc/systemd/system/docker.service.d/lora.conf
  systemctl daemon-reload
fi
daemon='{ "live-restore": true, "shutdown-timeout": 60, "firewall-backend": "iptables" }'
if [[ $(cat /etc/docker/daemon.json 2>/dev/null || true) != "$daemon" ]]; then
  echo "$daemon" >/etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker

# 5. The deploy account may run the release script as root, and nothing else.
deploy_user=$(attribute lora-deploy-user)
if [[ $deploy_user =~ ^sa_[0-9]+$ ]]; then
  echo "$deploy_user ALL=(root) NOPASSWD: $home/release.sh" >/etc/sudoers.d/lora-deploy.new
  chmod 0440 /etc/sudoers.d/lora-deploy.new
  visudo -cf /etc/sudoers.d/lora-deploy.new >/dev/null
  mv /etc/sudoers.d/lora-deploy.new /etc/sudoers.d/lora-deploy
fi

# 6. Security updates install themselves, and restart the server at a quiet hour (TR53).
timedatectl set-timezone "$(attribute lora-timezone)"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
cat >/etc/apt/apt.conf.d/52lora-reboot <<EOF
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "$(attribute lora-reboot-time)";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF

# 7. Services: start at boot and stop in order (TR55), and report to monitoring.
cat >/etc/systemd/system/lora.service <<EOF
[Unit]
Description=Lora containers
After=docker.service network-online.target
Wants=docker.service network-online.target
RequiresMountsFor=$data

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStartPre=$home/firewall.sh
ExecStart=$home/start.sh
ExecStop=$home/stop.sh
TimeoutStartSec=900
TimeoutStopSec=120

[Install]
WantedBy=multi-user.target
EOF
cat >/etc/systemd/system/lora-monitor.service <<EOF
[Unit]
Description=Lora monitoring numbers
After=docker.service

[Service]
Type=oneshot
ExecStart=$home/monitor.sh
TimeoutStartSec=50
EOF
cat >/etc/systemd/system/lora-monitor.timer <<'EOF'
[Unit]
Description=Run the Lora monitoring numbers every minute

[Timer]
OnBootSec=2min
OnUnitActiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable lora.service lora-monitor.timer
systemctl start lora.service lora-monitor.timer
"$home/firewall.sh" # applies changed settings on a later run
"$home/start.sh" # applies changed settings on a later run; does nothing new otherwise
echo 'startup: done'
