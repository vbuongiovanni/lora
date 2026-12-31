terraform {
  required_version = ">= 1.11"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }

  # TR57: state in a private, versioned bucket, with locking. Which bucket is given by
  # environments/<name>.tfbackend; tf.sh passes it.
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone
}

# The budget API insists on knowing which project's quota a request uses.
provider "google" {
  alias                 = "billing"
  project               = var.project_id
  user_project_override = true
  billing_project       = var.project_id
}
