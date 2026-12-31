# Running the Lora server

This takes you from an empty Google Cloud project to a running server, and covers everything after
that: changes, releases, going back, backups, saving money and rebuilding.

Nothing here has yet run against Google Cloud. The containers, scripts and Terraform have been
tested on a laptop, so work through [Check the first deployment](#check-the-first-deployment) once.

## What you get

One small server (`e2-small`, Belgium) running three containers: **Caddy** (HTTPS), **Lora** (the
game server) and **Litestream** (copies the database to Cloud Storage about every second). The
database is on its own disk. There is no load balancer, managed database or Cloud NAT.

Staging and production are two copies, each in its own Google Cloud project, from the same files.

```
Players ── 443 ──> Caddy ──> Lora ──> /mnt/disks/lora/data ──> Litestream ──> Cloud Storage
You ── Identity-Aware Proxy ──> SSH
GitHub Actions ── build ──> Artifact Registry ──> release.sh on the server
```

| In this folder | What it is |
| --- | --- |
| `*.tf`, `environments/`, `tf.sh`, `tests/` | Terraform: everything in Google Cloud |
| `stack/` | Docker Compose, Caddy and Litestream settings, on the server in `/opt/lora` |
| `server/` | Scripts on the server: startup, release, start and stop, monitoring |
| `image/` | Start-up and health check inside the Lora image (`../Dockerfile`) |

## What it costs

US dollars a month, before tax. **Check these in
[Google's calculator](https://cloud.google.com/products/calculator) before relying on them.**

| Item, per environment | A month | How sure |
| --- | --- | --- |
| `e2-small` server, running all month | 13.45 | From a third-party price list, not Google |
| Public IPv4 address (also while the server is stopped) | 3.65 | Google's page, Iowa rate shown |
| Two 10 GB disks: system (standard) and data (balanced) | about 1.40 | Iowa rate; Belgium **not checked** |
| Daily snapshots, 7 kept | about 0.10 | Iowa rate; Belgium **not checked** |
| Backup uploads (depends on how much people play) | 0.50 to 3; 13 if busy day and night | Estimate from Iowa rates |
| Backup storage, image registry, outgoing traffic | under 0.50 | Estimate |
| Logs, uptime checks, monitoring numbers | 0 at this size | Within Google's free amounts |
| **One environment, running** | **about 20 to 22** | |
| **Staging, stopped** | **about 5** (about 1.50 without a fixed address) | |

So production with staging mostly stopped is about **$26 a month**; with both running, about $42.
Also: a domain name (yearly), and GitHub Actions minutes beyond the free ones on a private
repository (the monthly dependency update runs the tests too). Each Deploy run keeps the built image,
about 90 MB, for 3 days (30 with required reviewers); a private repository on Free includes 500 MB, so
more than about five merges within 3 days can exceed it. Google has announced a charge for metric alerts, no sooner than September 2027: about
$0.35 per alert condition a month, so about $2 per environment.

## Decide before you start

1. **The domain.** Players' invitation links use it, for example `lora.example.org`, with
   `staging.lora.example.org` for staging. You must be able to edit its DNS records.
2. **The data disk type.** The default is `pd-balanced`, because every move is a write to disk and a
   10 GB `pd-standard` disk sustains only about 15 writes a second. The cheaper disk saves about
   $0.60 a month. To use it, for a staging server say, add `data_disk_type = "pd-standard"` to
   `environments/<name>.tfvars`. Do it now: changing it later means copying the disk.

## Before you start

- A Google account with a [billing account](https://console.cloud.google.com/billing). Creating one
  needs a payment card and costs nothing by itself.
- On your computer: [`gcloud`](https://cloud.google.com/sdk/docs/install),
  [Terraform](https://developer.hashicorp.com/terraform/install) 1.11 or newer,
  [`gh`](https://cli.github.com/), and Docker if you want to run the tests.
- This repository on GitHub.

Sign in once:

```bash
gcloud auth login
gcloud auth application-default login   # Terraform uses this
gh auth login
```

## Set up an environment

Do this for `staging` first, then again for `production`. All commands run from the repository root
unless they start with `cd`.

### 1. Create the project (free)

Pick a project ID that nobody else in the world has, such as `lora-staging-4821`.

```bash
PROJECT=lora-staging-4821
gcloud projects create "$PROJECT"
gcloud billing accounts list
gcloud billing projects link "$PROJECT" --billing-account=XXXXXX-XXXXXX-XXXXXX
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com \
  storage.googleapis.com --project="$PROJECT"
gcloud auth application-default set-quota-project "$PROJECT"
```

### 2. Create the bucket for Terraform's state (costs a few cents a month)

Terraform records what it has created. That record lives in a private bucket that keeps old
versions, so a mistake can be undone.

```bash
gcloud storage buckets create "gs://$PROJECT-tfstate" --project="$PROJECT" \
  --location=europe-west1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update "gs://$PROJECT-tfstate" --versioning
```

### 3. Fill in your settings

```bash
cd infra/environments
cp private.tfvars.example staging.private.tfvars
cp backend.tfbackend.example staging.tfbackend
```

Edit both. In `staging.private.tfvars`: the project ID, domain, your email address for alerts, the
repository as `owner/name` with its two ID numbers
(`gh api repos/OWNER/REPO --jq '.id, .owner.id'` prints the repository's, then the owner's; Google
checks them, so that a new repository that later takes this name gets nothing), and (recommended)
the billing account for a budget warning. In
`staging.tfbackend`: the bucket from step 2, with `prefix = "lora/staging"`. Git ignores both files.
For production use `production.` and `lora/production`.

The budget defaults to 30 in your billing account's currency (`monthly_budget`). It warns; it does
not stop anything.

### 4. Create everything (**costs start here**)

```bash
cd infra
./tf.sh staging plan    # shows what would be created; changes nothing
./tf.sh staging apply   # shows it again and asks; answer yes
```

If it fails saying an API has not been enabled, or a metric cannot be found, wait five minutes and
run `apply` again. Google takes a while to notice new things.

### 5. Point the domain at the server

```bash
./tf.sh staging output -raw server_ip
```

At your DNS provider, add an **A** record for the domain with that address and a TTL of 300.
**Do not add an AAAA record.** The server has IPv4 only, on purpose: with IPv6 one person holds a
huge range of addresses, which would make guessing join codes easier.

Then watch the server set itself up (a few minutes on the first start):

```bash
gcloud compute ssh lora-staging --project="$PROJECT" --zone=europe-west1-b --tunnel-through-iap \
  --command 'sudo journalctl -u google-startup-scripts.service --no-pager | tail -30'
```

It ends with `startup: done` and, because nothing has been released, the server runs no containers
yet. A setup that fails says `startup: FAILED at ...`, emails you, and tries again after 10 minutes,
up to 6 attempts for each boot; at the first start Ubuntu's own updates can make it wait. If `gcloud` says you lack permission, add yourself with
`admin_members = ["user:you@example.org"]` in your private file and apply again.

### 6. Connect GitHub

This gives the workflows the names they need. None of it is secret, and no key is stored in GitHub.

```bash
gh api -X PUT repos/OWNER/REPO/environments/staging
./tf.sh staging output -raw github_setup | bash
```

For production, create the `production` environment the same way. To approve production releases:

- **Public repository, or GitHub Enterprise:** in Settings → Environments → production, add yourself
  as a required reviewer, then run `gh variable set PRODUCTION_APPROVAL --body reviewers`.
  Only set that variable after adding the reviewer, or production releases itself.
- **Private repository on Free, Pro or Team:** GitHub has no required reviewers there. Leave the
  variable unset; you release production by running the workflow yourself (see below).

Also in Settings → Environments, limit both environments to the `main` branch if your plan offers it.
Google only accepts sign-in from `main` either way.

### Protect `main` (before production)

Whatever reaches `main` is released. On a **public repository, or a private one on GitHub Pro, Team
or Enterprise**, require a pull request and passing tests, and forbid direct and force pushes:

```bash
gh api -X PUT repos/OWNER/REPO/branches/main/protection --input - <<'EOF'
{
  "required_status_checks": { "strict": true, "contexts": ["test", "containers", "infrastructure"] },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 0 },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
EOF
```

**A private repository on GitHub Free cannot protect a branch.** There, write access to the
repository is access to production: keep it to yourself.

The rule above prevents mistakes, not a determined collaborator: anyone with write access can merge
their own pull request and run Deploy. Unless production has a required reviewer (above), write
access is access to production on every plan.

### 7. First release

Merge something into `main`, or run:

```bash
gh workflow run Deploy
gh run watch
```

Then open `https://your-staging-domain/healthz`. It shows `{"ok":true}`. The first visit may take a
minute while Caddy gets its certificate.

### Check the first deployment

These are the parts that only real Google Cloud can prove.

```bash
# On the server (gcloud compute ssh ... as above):
sudo /opt/lora/compose.sh ps                 # caddy, litestream and lora are up
sudo journalctl -u lora-monitor --since '-10 min' | grep -i -E 'error|fail'   # nothing
sudo iptables -L LORA-FORWARD -n             # a DROP for 169.254.169.254 and a connlimit REJECT
sudo iptables -L LORA-OUTPUT -n              # a REJECT for every user but root
sudo systemctl restart docker && sudo iptables -L LORA-FORWARD -n   # both rules are still there
# On your computer:
gcloud storage ls -r "gs://$PROJECT-lora-staging-backup/lora/" | head      # backup files
gcloud logging read "logName=\"projects/$PROJECT/logs/gcplogs-docker-driver\"" \
  --project="$PROJECT" --limit=2 --format=json
```

In the last output, `jsonPayload` must have `instance.name`, `container.name` and `message`: the
error alerts search those. Then, in the Cloud Console under Monitoring → Alerting, check that the
policies show no errors, and test one: run `sudo /opt/lora/compose.sh stop lora`, wait for the
"not reachable" email (about 5 minutes), and run `sudo /opt/lora/compose.sh start lora`.

**The metadata server.** Only root may reach it, so that the deploy account cannot take the server's
identity. This is the one setting that could not be tried without Google Cloud, because signing in
(OS Login) asks the same address. Keep that SSH session open, open a **second** one, and check:

```bash
id            # your user name and groups, with no "cannot find name"
url=http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token
curl -s -o /dev/null -w '%{http_code}\n' -H 'Metadata-Flavor: Google' "$url"        # 000: refused
sudo curl -s -o /dev/null -w '%{http_code}\n' -H 'Metadata-Flavor: Google' "$url"   # 200
```

The second sign-in, `sudo`, and the first release (the deploy account signs in and uses `sudo`) must
all work. If one does not, set `block_metadata_for_users = false` in your private file, `apply`, and
restart the server with `gcloud compute instances reset`.

**The setup alert.** This should bring an email within a few minutes:

```bash
gcloud logging write lora-setup '{"event":"setupFailed","instance":"lora-staging"}' \
  --payload-type=json --severity=ERROR --project="$PROJECT"
```

Before launch, do [the restore practice](#practise-every-6-months), and run the load test on a server
of this size (`npm run load` measures the server it starts itself, so copy the repository to a
temporary `e2-small` to do it).

## Changing the infrastructure

Edit the files, then look before you apply:

```bash
cd infra
./tf.sh staging plan
./tf.sh staging apply
```

Read the plan. `replace` means something is destroyed and made again. Terraform refuses to destroy
the data disk and the backup bucket.

Changes to anything in `stack/` or `server/`, or to the domain or other settings the server reads,
reach the server's metadata at `apply`. To put them into effect:

```bash
gcloud compute ssh lora-staging --project="$PROJECT" --zone=europe-west1-b --tunnel-through-iap \
  --command 'sudo google_metadata_script_runner startup'
```

(A reboot does the same.) This restarts only the containers whose settings changed: a changed
`litestream.yml` restarts Litestream alone, and players notice nothing. Scripts and firewall settings
apply at once.

**A changed Caddyfile needs one more step**, which disconnects every player for a moment (they
reconnect by themselves). So pick a quiet time:

```bash
sudo /opt/lora/compose.sh exec caddy caddy reload --config /etc/caddy/Caddyfile
```

A normal release never does this, and never runs Terraform.

Do production after you have seen the change work on staging.

## Releasing

A merge to `main` runs the tests, builds the image and releases it to **staging**.

**Production:**

- with required reviewers: open the run and press *Review deployments*;
- otherwise: `gh workflow run Deploy -f production=true` (this builds the current `main`, releases it
  to staging, runs the computer player benchmarks, then releases to production).

Production only gets an image that staging has just run. If staging is stopped, nothing is released
to production and the run says so. To release without that check, on purpose:

```bash
gh workflow run Deploy -f production=true -f staging_stopped=true
```

What happens on the server: the new image is fetched while the old one still runs; then only the
Lora container is replaced. Players see "Reconnecting" for a few seconds and the same game. If the
new version does not answer `/healthz` within 30 seconds, the previous one is put back and the
workflow fails.

A database change must work with the previous version too, or going back will not work (TR51).

Releases restart Lora, so a busy evening is a poor time.

## Going back a version

On the server:

```bash
sudo /opt/lora/release.sh --previous
```

To go back further, pick an image (the registry keeps at least the 10 newest):

```bash
gcloud artifacts docker images list "europe-west1-docker.pkg.dev/$PROJECT/lora-staging/lora" \
  --include-tags
# then, on the server:
sudo /opt/lora/release.sh europe-west1-docker.pkg.dev/PROJECT/lora-staging/lora@sha256:...
```

The next merge releases the newest code again, so revert the faulty change too.

## Restoring from backup

There are two backups: Litestream's copy in the bucket (seconds old, 7 days of history) and a daily
snapshot of the data disk (up to a day old, 7 kept). Use the bucket unless it is the thing that broke.

### Practise every 6 months

On the server. This restores into temporary memory, beside the running database, and touches nothing:

```bash
sudo /opt/lora/compose.sh run --rm --no-deps --entrypoint litestream restore \
  restore -config /etc/litestream.yml -o /tmp/check.db -integrity-check full /data/lora.db
```

It succeeds or says why not. Once before launch, also rehearse "The disk is lost" on staging.

### The database is damaged: restore the newest copy

On the server:

```bash
sudo /opt/lora/stop.sh
sudo sh -c 'cd /mnt/disks/lora/data && for f in lora.db lora.db-wal lora.db-shm; do
  if [ -f $f ]; then mv $f $f.damaged; fi; done'
sudo /opt/lora/start.sh      # finds no database, and restores it before starting Lora
```

### Go back to an earlier moment

For example, after a bug spoiled data. Games played since then are lost. Times are UTC.

```bash
sudo /opt/lora/stop.sh
sudo sh -c 'cd /mnt/disks/lora/data && rm -rf .lora.db-litestream &&
  for f in lora.db lora.db-wal lora.db-shm; do if [ -f $f ]; then mv $f $f.old; fi; done'
sudo /opt/lora/compose.sh run --rm --no-deps --entrypoint litestream restore \
  restore -config /etc/litestream.yml -timestamp 2027-01-05T14:00:00Z /data/lora.db
```

Before starting again, **on your computer**, set the old history aside so the new one starts clean
(replace the project, environment and date):

```bash
gcloud storage mv "gs://PROJECT-lora-production-backup/lora" \
  "gs://PROJECT-lora-production-backup/lora-before-2027-01-05"
```

Then on the server: `sudo /opt/lora/start.sh`. When all is well, delete the `.old` or `.damaged`
files and, after a week, the set-aside folder in the bucket.

### The disk is lost

1. Check the backup is there: `gcloud storage ls -r "gs://$PROJECT-lora-production-backup/lora/"`.
2. Run `./tf.sh production apply -replace=google_compute_instance.server`. If the disk no longer
   exists, Terraform makes an empty one, and the new server formats it.
3. Release the image you were running (from the last successful Deploy run's summary, or the
   registry list above): `sudo /opt/lora/release.sh ...@sha256:...`. With no database and a backup
   present, the database is restored before Lora starts.

If the disk still exists but cannot be read, take a snapshot of it first, then delete the server and
that disk by hand (`gcloud compute instances delete`, `gcloud compute disks delete`): Terraform will
not destroy the disk for you, on purpose. Then steps 2 and 3.

### Use a daily snapshot instead

For when the bucket is what broke. You lose what happened since the snapshot. Do not make the data
disk itself from a snapshot: Terraform would plan to replace that disk. Copy the database off a
temporary disk instead. If the data disk is gone too, first do step 2 above to get a new server.

On your computer:

```bash
gcloud compute snapshots list --project="$PROJECT"
gcloud compute disks create lora-restore --source-snapshot=NAME --type=pd-standard \
  --project="$PROJECT" --zone=europe-west1-b
gcloud compute instances attach-disk lora-production --disk=lora-restore \
  --device-name=lora-restore --project="$PROJECT" --zone=europe-west1-b
```

On the server (do not restart it or run Terraform while the temporary disk is attached):

```bash
sudo /opt/lora/stop.sh
sudo bash <<'EOF'
set -e
mkdir -p /mnt/restore
mount /dev/disk/by-id/google-lora-restore /mnt/restore
cd /mnt/disks/lora/data
for f in lora.db lora.db-wal lora.db-shm; do if [ -f $f ]; then mv $f $f.damaged; fi; done
cp -p /mnt/restore/data/lora.db .
if [ -f /mnt/restore/data/lora.db-wal ]; then cp -p /mnt/restore/data/lora.db-wal .; fi
rm -rf .lora.db-litestream      # Litestream's notes about the database that was here
umount /mnt/restore
EOF
```

On your computer: set the bucket's newer history aside (the `gcloud storage mv` command above), then
remove the temporary disk:

```bash
gcloud compute instances detach-disk lora-production --disk=lora-restore \
  --project="$PROJECT" --zone=europe-west1-b
gcloud compute disks delete lora-restore --project="$PROJECT" --zone=europe-west1-b
```

Then on the server: `sudo /opt/lora/start.sh`. On a new server, release the image instead (step 3
above).

## Stopping staging to save money

Set `running = false` in `environments/staging.tfvars`, then:

```bash
cd infra && ./tf.sh staging apply
```

The server stops and its uptime check and alerts are removed. You still pay for the disks and the
fixed address. To drop the address charge too, first set `static_ip = false` and apply while the
server is **running**, then stop it; after each start, `./tf.sh staging output -raw server_ip` gives
the new address for the DNS record. Changing `static_ip`, either way, rebuilds the server (a few
minutes without it; the games are on the data disk), because otherwise it would keep the old address.

Start it again with `running = true` and `apply`. The last release comes up by itself. While it was
stopped, merges put images in the registry without releasing them (the workflow warns); run
`gh workflow run Deploy` to release the newest.

## Rebuilding the server

Safe for the games: the data disk and the reserved address stay.

```bash
cd infra && ./tf.sh staging apply -replace=google_compute_instance.server
```

The new server installs itself and starts the last release, restoring nothing because the database
is still on its disk. Players are away for the few minutes this takes.

## Day to day

```bash
# On the server:
sudo /opt/lora/compose.sh ps
sudo /opt/lora/compose.sh logs --tail 100 lora       # also caddy, litestream
df -h /mnt/disks/lora /
```

Logs are also in Cloud Logging for 30 days. They never hold hands, tokens or join codes.

Security updates install by themselves; if one needs a restart, it happens at 03:00
(`reboot_time`, `timezone`). One address may have 100 connections open to ports 80 and 443 at a time
(`connections_per_address`; Lora itself allows 40 sockets). People behind one shared address count
together.

Images, actions, providers and packages are pinned. Once a month Dependabot
(`../.github/dependabot.yml`) opens one pull request with their updates; read it, let the tests run,
and merge. A newer Node, the image in `../Dockerfile`, reaches staging by itself. Newer Caddy or
Litestream images, in `stack/compose.yaml`, also need an `apply` and the startup script, as under
"Changing the infrastructure".

| Alert | First thing to look at |
| --- | --- |
| Not reachable from outside | `compose.sh ps`, then `logs lora` and `logs caddy`; the DNS record |
| Server errors, save rejected, rules invariant | `logs lora` around that time |
| Slow moves, processor | Too many games for this disk or machine: see `data_disk_type`, `machine_type` |
| Disk full | `df -h`; old `.damaged` files; `sudo docker image ls` |
| Memory | `sudo docker stats --no-stream` |
| Backup behind | `logs litestream` |
| Server stopped reporting | Is it running? `journalctl -u lora-monitor` |
| Server setup failed | `journalctl -u google-startup-scripts -u 'lora-setup-retry-*'`; then run the startup script again |

## Testing this folder

No Google Cloud needed.

```bash
npm run test:containers              # the real containers, behind Caddy, with Litestream
npm run test:containers -- --memory  # also memory use with 25 games
terraform -chdir=infra init -backend=false && terraform -chdir=infra test
```

The first needs Docker. It also runs the server's scripts, firewall rules and `sudo` line in Ubuntu
containers. It names everything `lora-test-*`, listens on `127.0.0.1` only and removes
what it made. (After `init -backend=false`, `./tf.sh` still works: it keeps its own folders.)
