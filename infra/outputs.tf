output "server_ip" {
  description = "Point the domain's A record here."
  value       = google_compute_instance.server.network_interface[0].access_config[0].nat_ip
}

output "server" {
  value = google_compute_instance.server.name
}

output "server_id" {
  description = "Changes when the server is rebuilt."
  value       = google_compute_instance.server.instance_id
}

output "repository" {
  value = local.repository
}

output "backup_bucket" {
  value = google_storage_bucket.backup.name
}

output "github_setup" {
  description = "Commands that give the GitHub workflows what they need. None of it is secret."
  value = join("", [for name, value in {
    PROJECT_ID   = var.project_id
    ZONE         = var.zone
    INSTANCE     = google_compute_instance.server.name
    REPOSITORY   = local.repository
    DEPLOY_SA    = google_service_account.deploy.email
    WIF_PROVIDER = google_iam_workload_identity_pool_provider.github.name
  } : "gh variable set ${upper(var.environment)}_${name} --repo ${var.github_repository} --body '${value}'\n"])
}
