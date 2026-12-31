#!/usr/bin/env bash
# Runs inside an Ubuntu container with the server's tools. A plain file stands in for the data disk.
set -euo pipefail
cd /tmp

disk() { rm -f "$1" && truncate -s 64M "$1"; }
format() { /infra/server/format-disk.sh "$1"; }
refused() {
  local before after
  before=$(sha256sum "$1")
  if format "$1" 2>/dev/null; then echo "formatted a disk that was not blank: $2"; exit 1; fi
  after=$(sha256sum "$1")
  [[ $before == "$after" ]] || { echo "changed a disk it refused: $2"; exit 1; }
}

# A blank disk is formatted, and left alone from then on.
disk blank
format blank
[[ $(blkid -p -s TYPE -o value blank) == ext4 ]]
first=$(sha256sum blank)
format blank
[[ $(sha256sum blank) == "$first" ]]

disk swap
mkswap -q swap
refused swap 'another filesystem'
disk start
printf 'x' | dd of=start bs=1 seek=1000000 conv=notrunc status=none
refused start 'data near the start'
disk end
printf 'x' | dd of=end bs=1 seek=$((63 * 1024 * 1024)) conv=notrunc status=none
refused end 'data near the end'
disk table
printf '\x55\xaa' | dd of=table bs=1 seek=510 conv=notrunc status=none
refused table 'a partition table'
if format missing 2>/dev/null; then exit 1; fi

# monitor.sh, with a stand-in for `compose.sh exec litestream litestream ltx`.
mkdir -p mount/data
printf 'MemTotal: 2000000 kB\nMemAvailable: 500000 kB\n' >meminfo
cat >compose <<'EOF'
#!/usr/bin/env bash
[[ -f /tmp/backup.txt ]] || exit 1
cat /tmp/backup.txt
EOF
chmod +x compose
listing() {
  printf 'level  min_txid  max_txid  size  created\n'
  printf '9  0001  0001  100  %s\n' "$(date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ)"
}
monitor() {
  printf '%s ' "$1"
  LORA_MONITOR_PRINT=1 LORA_DATA_MOUNT=/tmp/mount LORA_COMPOSE=/tmp/compose LORA_MONITOR_SEEN=/tmp/seen \
    LORA_MEMINFO=/tmp/meminfo /infra/server/monitor.sh
}

monitor noDatabase
now=$(date +%s)
touch mount/data/lora.db
touch -d "@$((now - 600))" mount/data/lora.db-wal
listing $((now - 598)) >backup.txt
monitor upToDate
# The last change is 100 s old, and nothing has reached the backup for 500 s before it.
rm -f seen
touch -d "@$((now - 100))" mount/data/lora.db-wal
listing $((now - 600)) >backup.txt
monitor behind
rm backup.txt
monitor unlistable

# install-packages.sh against apt's real locks, held by another apt-get as Ubuntu's own updater
# holds them at a first boot. The packages come from a folder, so no network is needed.
mkdir -p repo
: >repo/Packages
for name in lora-dummy lora-other; do
  mkdir -p "pkg/$name/DEBIAN"
  printf 'Package: %s\nVersion: 1\nArchitecture: all\nMaintainer: test <test@localhost>\nDescription: test\n' \
    "$name" >"pkg/$name/DEBIAN/control"
  dpkg-deb --build "pkg/$name" "repo/$name.deb" >/dev/null
  {
    cat "pkg/$name/DEBIAN/control"
    printf 'Filename: ./%s.deb\nSize: %s\nSHA256: %s\n\n' "$name" "$(stat -c %s "repo/$name.deb")" \
      "$(sha256sum "repo/$name.deb" | cut -d ' ' -f 1)"
  } >>repo/Packages
done
rm -f /etc/apt/sources.list
mv /etc/apt/sources.list.d /etc/apt/sources.list.d.ubuntu
mkdir /etc/apt/sources.list.d
echo 'deb [trusted=yes] file:/tmp/repo ./' >/etc/apt/sources.list.d/test.list
export DEBIAN_FRONTEND=noninteractive
apt-get -q update >/dev/null 2>&1

# hold STAGE SECONDS ARGUMENTS...: a real apt-get that keeps its lock for a while.
hold() {
  local stage=$1 seconds=$2
  shift 2
  rm -f held
  apt-get -q -o "$stage::Pre-Invoke::=touch /tmp/held; sleep $seconds" "$@" >holder.log 2>&1 &
  holder=$!
  until [[ -f held ]]; do sleep 0.1; done
}
installed() { [[ $(dpkg-query -W -f='${Status}' "$1" 2>/dev/null) == 'install ok installed' ]]; }
remove() { apt-get -q remove -y "$@" >/dev/null 2>&1; }
locked() {
  if "$@" >plain.log 2>&1; then echo "the lock was not held: $*"; exit 1; fi
  grep -q 'Could not get lock' plain.log
}
install_dummy() { /infra/server/install-packages.sh lora-dummy >install.log 2>&1; }

# dpkg's lock: apt waits for it.
hold DPkg 6 install -y lora-other
locked apt-get -q install -y lora-dummy
APT_ATTEMPTS=1 APT_LOCK_SECONDS=60 install_dummy
installed lora-dummy
wait "$holder"
remove lora-dummy lora-other

# The same, with a wait shorter than the lock: it tries again.
hold DPkg 6 install -y lora-other
APT_ATTEMPTS=30 APT_LOCK_SECONDS=1 APT_RETRY_SECONDS=1 install_dummy
grep -q 'attempt 1 of 30 failed' install.log
installed lora-dummy
wait "$holder"
remove lora-dummy lora-other

# The lock on the package lists: apt does not wait for that one at all, so only retries help.
hold APT::Update 5 update
locked apt-get -q -o DPkg::Lock::Timeout=60 update
APT_ATTEMPTS=30 APT_RETRY_SECONDS=1 install_dummy
grep -q 'attempt 1 of 30 failed' install.log
installed lora-dummy
wait "$holder"
remove lora-dummy

# A lock that is never let go: it gives up, and says so.
hold DPkg 60 install -y lora-other
if APT_ATTEMPTS=2 APT_LOCK_SECONDS=1 APT_RETRY_SECONDS=1 install_dummy; then exit 1; fi
grep -q 'attempt 2 of 2 failed' install.log
kill "$holder"
wait "$holder" || true
# Nothing missing, nothing to do, lock or no lock.
/infra/server/install-packages.sh apt dpkg

# startup.sh, run as at a first boot and then again. Only what needs a real server or Google is
# replaced: the metadata and logging servers, the package manager, systemd and mounting. The
# firewall rules and the sudoers check are real.
mkdir -p stubs metadata /dev/disk/by-id /etc/sudoers.d /etc/systemd/system
truncate -s 64M /dev/disk/by-id/google-lora-data
iptables -N DOCKER-USER # Docker makes this one
iptables -A FORWARD -j DOCKER-USER
stub() {
  printf '#!/usr/bin/env bash\n%s\n' "$2" >"stubs/$1"
  chmod +x "stubs/$1"
}
# The single-quoted bodies are the stubs' own code, expanded when they run.
# shellcheck disable=SC2016
stub curl 'last=${!#}
if [[ $last == https://logging.googleapis.com/* ]]; then
  cat >>/tmp/log-headers
  while (($#)); do if [[ $1 == --data ]]; then echo "$2" >>/tmp/reports; fi; shift; done
else
  cat "/tmp/metadata/${last##*/}"
fi'
# shellcheck disable=SC2016
stub apt-get 'echo "apt-get $*" >>/tmp/calls
[[ ! -f /tmp/apt-broken ]]'
# shellcheck disable=SC2016
stub systemctl 'echo "systemctl $*" >>/tmp/calls'
# shellcheck disable=SC2016
stub systemd-run 'echo "systemd-run $*" >>/tmp/calls'
# shellcheck disable=SC2016
stub timedatectl 'echo "timedatectl $*" >>/tmp/calls'
stub resize2fs 'exit 0'
stub mount 'touch /tmp/mounted'
stub mountpoint '[[ -f /tmp/mounted ]]'

for name in compose.yaml compose.gcp.yaml Caddyfile litestream.yml restore.sh; do
  cp "/infra/stack/$name" "metadata/lora-file-${name//./-}"
done
for name in compose.sh release.sh fetch.sh start.sh stop.sh monitor.sh format-disk.sh firewall.sh \
  install-packages.sh; do
  cp "/infra/server/$name" "metadata/lora-file-${name//./-}"
done
printf 'LORA_EDGE_SUBNET=10.9.0.0/24\n' >metadata/lora-file-stack-env
deploy=sa_123456789012345678901
echo "$deploy" >metadata/lora-deploy-user
echo Europe/Belgrade >metadata/lora-timezone
echo 03:00 >metadata/lora-reboot-time
echo lora-test-project >metadata/project-id
echo 1234567890 >metadata/id
echo lora-test >metadata/name
echo projects/42/zones/europe-west1-b >metadata/zone
echo '{"access_token":"test-token","expires_in":3599,"token_type":"Bearer"}' >metadata/token

startup() { PATH=/tmp/stubs:$PATH bash /infra/server/startup.sh >boot.log 2>&1; }
boot() { startup || { cat boot.log; exit 1; }; }
boot
[[ $(blkid -p -s TYPE -o value /dev/disk/by-id/google-lora-data) == ext4 ]]
[[ $(stat -c %a /opt/lora/release.sh) == 755 && $(stat -c %a /opt/lora/compose.yaml) == 644 ]]
cmp /opt/lora/release.sh /infra/server/release.sh
[[ $(cat /etc/sudoers.d/lora-deploy) == "$deploy ALL=(root) NOPASSWD: /opt/lora/release.sh" ]]
[[ $(stat -c '%u %a' /mnt/disks/lora/data) == '1000 700' ]]
grep -q 'Automatic-Reboot-Time "03:00"' /etc/apt/apt.conf.d/52lora-reboot
grep -q 'apt-get .*install .*docker.io docker-compose-v2 unattended-upgrades' calls
grep -q '"firewall-backend": "iptables"' /etc/docker/daemon.json
grep -qx 'ExecStartPost=-/opt/lora/firewall.sh' /etc/systemd/system/docker.service.d/lora.conf
grep -qx 'ExecStartPre=/opt/lora/firewall.sh' /etc/systemd/system/lora.service
iptables -S >rules
grep -q -- '-A LORA-FORWARD -s 10.9.0.0/24 -d 169.254.169.254/32 -p tcp -j DROP' rules
grep -q -- '-A LORA-FORWARD .*--connlimit-above 100 .*-j REJECT' rules
grep -q -- '-A LORA-OUTPUT .*! --uid-owner 0 -j REJECT' rules
uuid=$(blkid -s UUID -o value /dev/disk/by-id/google-lora-data)
[[ $(grep -c ' /mnt/disks/lora ' /etc/fstab) == 1 ]]
grep -q "^UUID=$uuid /mnt/disks/lora ext4 " /etc/fstab

state() {
  sha256sum /dev/disk/by-id/google-lora-data /etc/fstab /etc/docker/daemon.json /etc/sudoers.d/lora-deploy
  iptables -S
  grep -c 'systemctl restart docker' calls
}
before=$(state)
boot
[[ $(state) == "$before" ]]
if grep -q 'Caddyfile changed' boot.log; then exit 1; fi
echo '# new' >>metadata/lora-file-Caddyfile
boot
grep -q 'Caddyfile changed' boot.log
grep -q '^# new' /opt/lora/Caddyfile

# A setup that fails is reported and tried again, a limited number of times.
touch apt-broken
failing() {
  if APT_ATTEMPTS=2 APT_RETRY_SECONDS=0 startup; then echo 'startup succeeded without its packages'; exit 1; fi
}
failing
grep -q '^startup: FAILED at line [0-9]* (exit 1, attempt 1 since boot)' boot.log
grep -q '^systemd-run --collect --on-active=10min --unit=lora-setup-retry-1 /usr/bin/google_metadata_script_runner startup' calls
grep -q 'Authorization: Bearer test-token' log-headers
echo "report $(head -n 1 reports)"
for _ in 2 3 4 5 6 7; do failing; done
[[ $(grep -c '^systemd-run ' calls) == 5 ]]
[[ $(wc -l <reports) == 7 ]]
rm apt-broken
boot
[[ ! -e /run/lora-setup-failures ]]

# The sudoers line, with the sudo Ubuntu 26.04 uses (sudo-rs): the deploy account may run the
# release script as root, and nothing else.
[[ $(readlink -f "$(command -v sudo)") == */cargo/bin/sudo ]]
useradd --no-create-home "$deploy"
as_deploy() { setpriv --reuid="$deploy" --regid="$deploy" --init-groups sudo -n "$@"; }
status=0
as_deploy /opt/lora/release.sh registry.example/other >sudo.log 2>&1 || status=$?
[[ $status == 2 ]]
grep -q '^release: LORA_REPOSITORY is missing' sudo.log
for command in '/opt/lora/compose.sh ps' '/usr/bin/id' '/usr/bin/bash /opt/lora/release.sh'; do
  # shellcheck disable=SC2086 # split into the command and its argument
  if as_deploy $command >sudo.log 2>&1; then echo "sudo allowed: $command"; exit 1; fi
  if grep -q '^release:' sudo.log; then echo "sudo allowed: $command"; exit 1; fi
done
echo startup-ok
