# The backup bucket and the image registry.

resource "google_storage_bucket" "backup" {
  name                        = "${var.project_id}-${local.name}-backup"
  location                    = var.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  depends_on                  = [google_project_service.enabled]

  # A deleted object, including one deleted by a broken or broken-into server, can still be got
  # back for 7 days. Litestream deletes what is older than its own 7 days of history (TR47).
  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  lifecycle {
    prevent_destroy = true # TR58
  }
}

resource "google_storage_bucket_iam_member" "server" {
  bucket = google_storage_bucket.backup.name
  role   = "roles/storage.objectAdmin" # list, read, write and delete objects in this bucket only
  member = google_service_account.server.member
}

resource "google_artifact_registry_repository" "images" {
  repository_id = local.name
  location      = var.region
  format        = "DOCKER"
  depends_on    = [google_project_service.enabled]

  # Keep the 10 newest, and delete others after 30 days: storage is billed.
  cleanup_policy_dry_run = false
  cleanup_policies {
    id     = "keep-newest"
    action = "KEEP"
    most_recent_versions {
      keep_count = 10
    }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      older_than = "2592000s"
    }
  }
}

resource "google_artifact_registry_repository_iam_member" "server" {
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = "roles/artifactregistry.reader"
  member     = google_service_account.server.member
}
