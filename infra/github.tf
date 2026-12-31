# GitHub Actions signs in with short-lived credentials, no stored key (TR45). Only this repository,
# only the deploy branch, and only a job in the GitHub environment of the same name.

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "${local.name}-github"
  display_name              = "GitHub ${var.environment}"
  depends_on                = [google_project_service.enabled]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
  }
  attribute_condition = join(" && ", [
    "assertion.repository == '${var.github_repository}'",
    # A name can be taken over after a rename or deletion; these numbers cannot.
    "assertion.repository_id == '${var.github_repository_id}'",
    "assertion.repository_owner_id == '${var.github_repository_owner_id}'",
    "assertion.ref == '${var.github_ref}'",
    "assertion.environment == '${var.environment}'",
  ])

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "deploy" {
  account_id   = "lora-deploy-${var.environment}"
  display_name = "Lora ${var.environment} deploys from GitHub"
  depends_on   = [google_project_service.enabled]
}

resource "google_service_account_iam_member" "github" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${var.github_repository_id}"
}

# What it may do: push images, and SSH to this one server as a user without sudo, except for the
# release script (startup.sh).
resource "google_artifact_registry_repository_iam_member" "deploy" {
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.deploy.member
}

# `gcloud compute ssh` reads the instance and the project's settings before it connects.
resource "google_project_iam_custom_role" "deploy" {
  role_id     = "loraDeploy_${var.environment}"
  title       = "Lora ${var.environment} deploy"
  permissions = ["compute.instances.get", "compute.projects.get"]
  depends_on  = [google_project_service.enabled]
}

resource "google_project_iam_member" "deploy" {
  project = var.project_id
  role    = google_project_iam_custom_role.deploy.name
  member  = google_service_account.deploy.member
}

resource "google_compute_instance_iam_member" "deploy" {
  instance_name = google_compute_instance.server.name
  zone          = var.zone
  role          = "roles/compute.osLogin"
  member        = google_service_account.deploy.member

  # A rebuilt server has the same name and none of these rights.
  lifecycle {
    replace_triggered_by = [google_compute_instance.server.instance_id]
  }
}

resource "google_iap_tunnel_instance_iam_member" "deploy" {
  instance = google_compute_instance.server.name
  zone     = var.zone
  role     = "roles/iap.tunnelResourceAccessor"
  member   = google_service_account.deploy.member

  # A rebuilt server has the same name and none of these rights.
  lifecycle {
    replace_triggered_by = [google_compute_instance.server.instance_id]
  }
}

# OS Login to a server that has a service account also needs the right to act as it.
resource "google_service_account_iam_member" "deploy_uses_server" {
  service_account_id = google_service_account.server.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deploy.member
}

# ---- Extra administrators -----------------------------------------------------------------------

resource "google_compute_instance_iam_member" "admin" {
  for_each      = toset(var.admin_members)
  instance_name = google_compute_instance.server.name
  zone          = var.zone
  role          = "roles/compute.osAdminLogin"
  member        = each.value

  # A rebuilt server has the same name and none of these rights.
  lifecycle {
    replace_triggered_by = [google_compute_instance.server.instance_id]
  }
}

resource "google_iap_tunnel_instance_iam_member" "admin" {
  for_each = toset(var.admin_members)
  instance = google_compute_instance.server.name
  zone     = var.zone
  role     = "roles/iap.tunnelResourceAccessor"
  member   = each.value

  # A rebuilt server has the same name and none of these rights.
  lifecycle {
    replace_triggered_by = [google_compute_instance.server.instance_id]
  }
}

resource "google_service_account_iam_member" "admin_uses_server" {
  for_each           = toset(var.admin_members)
  service_account_id = google_service_account.server.name
  role               = "roles/iam.serviceAccountUser"
  member             = each.value
}
