# Everything Lora uses in Google Cloud (TR56). One server; no load balancer, database service or NAT.

locals {
  name = "lora-${var.environment}"

  # https://cloud.google.com/compute/docs/general-purpose-machines#e2-shared-core (TR46)
  sustained_vcpus = {
    "e2-micro"      = 0.25
    "e2-small"      = 0.5
    "e2-medium"     = 1
    "e2-standard-2" = 2
  }

  services = [
    "artifactregistry.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "compute.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "iap.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "oslogin.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ]

  # The full path of the server image, without a digest.
  repository = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}/lora"
}

resource "google_project_service" "enabled" {
  for_each           = toset(local.services)
  service            = each.value
  disable_on_destroy = false
}

# ---- Network: ports 80 and 443 from anywhere, SSH only through IAP (TR52). IPv4 only. -----------

resource "google_compute_network" "lora" {
  name                    = local.name
  auto_create_subnetworks = false
  depends_on              = [google_project_service.enabled]
}

resource "google_compute_subnetwork" "lora" {
  name          = local.name
  network       = google_compute_network.lora.id
  ip_cidr_range = "10.10.0.0/24"
  stack_type    = "IPV4_ONLY"
}

resource "google_compute_firewall" "web" {
  name                    = "${local.name}-web"
  network                 = google_compute_network.lora.name
  direction               = "INGRESS"
  source_ranges           = ["0.0.0.0/0"]
  target_service_accounts = [google_service_account.server.email]
  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
}

resource "google_compute_firewall" "ssh_through_iap" {
  name      = "${local.name}-ssh-iap"
  network   = google_compute_network.lora.name
  direction = "INGRESS"
  # The addresses Identity-Aware Proxy connects from. Nothing else reaches SSH.
  source_ranges           = ["35.235.240.0/20"]
  target_service_accounts = [google_service_account.server.email]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
