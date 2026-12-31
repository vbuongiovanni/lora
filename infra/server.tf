# The server, its disks and address, and what it is allowed to do.

resource "google_service_account" "server" {
  account_id   = "lora-server-${var.environment}"
  display_name = "Lora ${var.environment} server"
  depends_on   = [google_project_service.enabled]
}

resource "google_project_iam_member" "server" {
  for_each = toset(["roles/logging.logWriter", "roles/monitoring.metricWriter"])
  project  = var.project_id
  role     = each.value
  member   = google_service_account.server.member
}

resource "google_compute_address" "server" {
  count      = var.static_ip ? 1 : 0
  name       = local.name
  region     = var.region
  depends_on = [google_project_service.enabled]
}

# Releasing or taking a fixed address rebuilds the server. Without this the server would keep its old
# address: a `nat_ip` left out means "whatever it has now" to the provider.
resource "terraform_data" "address_kind" {
  input = var.static_ip
}

# TR54: the database is on its own disk, so the server can be rebuilt without touching it.
resource "google_compute_disk" "data" {
  name       = "${local.name}-data"
  type       = var.data_disk_type
  size       = var.data_disk_size_gb
  zone       = var.zone
  depends_on = [google_project_service.enabled]

  lifecycle {
    prevent_destroy = true # TR58
  }
}

# TR47: a snapshot every day, kept 7 days.
resource "google_compute_resource_policy" "daily" {
  name       = "${local.name}-daily"
  region     = var.region
  depends_on = [google_project_service.enabled]

  snapshot_schedule_policy {
    schedule {
      daily_schedule {
        days_in_cycle = 1
        start_time    = "01:00"
      }
    }
    retention_policy {
      max_retention_days    = 7
      on_source_disk_delete = "KEEP_AUTO_SNAPSHOTS"
    }
    snapshot_properties {
      storage_locations = [var.region]
    }
  }
}

resource "google_compute_disk_resource_policy_attachment" "data" {
  name = google_compute_resource_policy.daily.name
  disk = google_compute_disk.data.name
  zone = var.zone
}

locals {
  stack_files  = ["compose.yaml", "compose.gcp.yaml", "Caddyfile", "litestream.yml", "restore.sh"]
  server_files = ["compose.sh", "release.sh", "fetch.sh", "start.sh", "stop.sh", "monitor.sh", "format-disk.sh", "firewall.sh", "install-packages.sh"]

  # Settings the server's compose stack reads. Nothing here is secret.
  stack_env = join("", [for name, value in {
    PUBLIC_BASE_URL          = "https://${var.domain}"
    LORA_DOMAIN              = var.domain
    LITESTREAM_REPLICA_URL   = "gs://${google_storage_bucket.backup.name}/lora"
    LITESTREAM_SYNC_INTERVAL = var.backup_sync_interval
    LORA_REPOSITORY          = local.repository
    LORA_REGISTRY_LOGIN      = "gcp"
    MIN_APP_VERSION          = var.min_app_version
    APP_STORE_URL            = var.app_store_url
    PLAY_STORE_URL           = var.play_store_url
    # Read by firewall.sh.
    LORA_BLOCK_METADATA_FOR_USERS = var.block_metadata_for_users
    LORA_CONNECTIONS_PER_ADDRESS  = var.connections_per_address
  } : "${name}=${value}\n"])
}

resource "google_compute_instance" "server" {
  name                      = local.name
  machine_type              = var.machine_type
  zone                      = var.zone
  allow_stopping_for_update = true
  desired_status            = var.running ? "RUNNING" : "TERMINATED"

  boot_disk {
    initialize_params {
      image = var.image
      size  = var.boot_disk_size_gb
      type  = var.boot_disk_type
    }
  }

  attached_disk {
    source      = google_compute_disk.data.id
    device_name = "lora-data" # format-disk.sh finds it by this name
  }

  network_interface {
    subnetwork = google_compute_subnetwork.lora.id
    stack_type = "IPV4_ONLY"
    access_config {
      nat_ip = one(google_compute_address.server[*].address)
    }
  }

  service_account {
    email  = google_service_account.server.email
    scopes = ["cloud-platform"] # what it may do is set by its roles
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  scheduling {
    automatic_restart   = true
    on_host_maintenance = "MIGRATE"
  }

  # Changing these updates the server in place. `google_metadata_script_runner startup`, or a
  # reboot, then applies them (see the guide).
  metadata = merge(
    {
      enable-oslogin         = "TRUE"
      block-project-ssh-keys = "TRUE"
      startup-script         = file("${path.module}/server/startup.sh")
      lora-deploy-user       = "sa_${google_service_account.deploy.unique_id}"
      lora-timezone          = var.timezone
      lora-reboot-time       = var.reboot_time
      lora-file-stack-env    = local.stack_env
    },
    { for name in local.stack_files : "lora-file-${replace(name, ".", "-")}" => file("${path.module}/stack/${name}") },
    { for name in local.server_files : "lora-file-${replace(name, ".", "-")}" => file("${path.module}/server/${name}") },
  )

  lifecycle {
    # A newer image in the family does not rebuild a running server; it takes its own updates.
    ignore_changes       = [boot_disk[0].initialize_params[0].image]
    replace_triggered_by = [terraform_data.address_kind]
  }

  depends_on = [
    google_artifact_registry_repository_iam_member.server,
    google_project_iam_member.server,
    google_storage_bucket_iam_member.server,
    # So that a failing first start is already watched for.
    google_monitoring_alert_policy.setup_failed,
  ]
}
