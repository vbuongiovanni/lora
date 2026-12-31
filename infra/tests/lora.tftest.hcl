# Checks the plan with no Google Cloud at all:  terraform init -backend=false && terraform test

mock_provider "google" {
  mock_resource "google_service_account" {
    defaults = {
      name      = "projects/test-project/serviceAccounts/x@test-project.iam.gserviceaccount.com"
      member    = "serviceAccount:x@test-project.iam.gserviceaccount.com"
      email     = "x@test-project.iam.gserviceaccount.com"
      unique_id = "123456789"
    }
  }
}

mock_provider "google" {
  alias = "billing"
}

variables {
  project_id                 = "test-project"
  environment                = "staging"
  domain                     = "staging.lora.example"
  alert_email                = "alerts@example.org"
  github_repository          = "owner/lora"
  github_repository_id       = "123456789"
  github_repository_owner_id = "4567"
}

run "one_small_server_and_two_open_ports" {
  command = plan

  assert {
    condition     = google_compute_instance.server.machine_type == "e2-small" && google_compute_instance.server.zone == "europe-west1-b"
    error_message = "The server is an e2-small in Belgium."
  }
  assert {
    condition = (google_compute_firewall.web.source_ranges == toset(["0.0.0.0/0"]) &&
    toset(one(google_compute_firewall.web.allow).ports) == toset(["80", "443"]))
    error_message = "Only 80 and 443 are open to the internet."
  }
  assert {
    condition = (google_compute_firewall.ssh_through_iap.source_ranges == toset(["35.235.240.0/20"]) &&
    toset(one(google_compute_firewall.ssh_through_iap.allow).ports) == toset(["22"]))
    error_message = "SSH comes only through IAP."
  }
  assert {
    condition     = google_compute_subnetwork.lora.stack_type == "IPV4_ONLY" && google_compute_instance.server.network_interface[0].stack_type == "IPV4_ONLY"
    error_message = "IPv4 only: an IPv6 address would open another way to guess join codes."
  }
  assert {
    condition     = google_compute_instance.server.metadata["enable-oslogin"] == "TRUE" && google_compute_instance.server.metadata["block-project-ssh-keys"] == "TRUE"
    error_message = "SSH keys come from OS Login only."
  }
  assert {
    condition     = google_compute_disk.data.size == 10 && google_compute_disk.data.type == "pd-balanced" && one(google_compute_instance.server.boot_disk).initialize_params[0].size == 10
    error_message = "Small standard disks."
  }
  assert {
    condition     = google_compute_resource_policy.daily.snapshot_schedule_policy[0].retention_policy[0].max_retention_days == 7
    error_message = "Snapshots are kept 7 days."
  }
  assert {
    condition     = !google_storage_bucket.backup.force_destroy && google_storage_bucket.backup.public_access_prevention == "enforced"
    error_message = "The backup is private and is not emptied to delete it."
  }
}

run "github_may_deploy_only_from_this_repository_branch_and_environment" {
  command = plan

  assert {
    condition     = google_iam_workload_identity_pool_provider.github.attribute_condition == "assertion.repository == 'owner/lora' && assertion.repository_id == '123456789' && assertion.repository_owner_id == '4567' && assertion.ref == 'refs/heads/main' && assertion.environment == 'staging'"
    error_message = "The identity condition must name the repository by name and numbers, the branch and the environment."
  }
  assert {
    condition     = google_project_iam_custom_role.deploy.permissions == toset(["compute.instances.get", "compute.projects.get"])
    error_message = "The deploy account gets no project-wide power beyond reading."
  }
  assert {
    condition     = google_compute_instance_iam_member.deploy.role == "roles/compute.osLogin"
    error_message = "The deploy account has no administrator login."
  }
}

run "the_server_receives_every_file_the_startup_script_installs" {
  command = plan

  assert {
    condition = alltrue([for name in concat(local.stack_files, local.server_files, ["stack.env"]) :
      contains(keys(google_compute_instance.server.metadata), "lora-file-${replace(name, ".", "-")}")
    && strcontains(file("${path.module}/server/startup.sh"), name)])
    error_message = "A file is missing from the metadata or from startup.sh."
  }
  assert {
    condition     = length(google_monitoring_alert_policy.metric) == 4 && length(google_monitoring_alert_policy.log) == 3 && length(google_monitoring_alert_policy.down) == 1 && length(google_monitoring_alert_policy.silent) == 1
    error_message = "All alerts exist."
  }
  assert {
    condition     = google_monitoring_alert_policy.metric["cpu"].conditions[0].condition_threshold[0].threshold_value == 0.35
    error_message = "70% of an e2-small's sustained half processor."
  }
  assert {
    condition     = length(google_billing_budget.monthly) == 0
    error_message = "No budget without a billing account."
  }
}

run "a_stopped_staging_has_no_uptime_check_to_fail" {
  command = plan
  variables {
    running   = false
    static_ip = false
  }

  assert {
    condition     = google_compute_instance.server.desired_status == "TERMINATED"
    error_message = "The server is stopped."
  }
  assert {
    condition     = length(google_compute_address.server) == 0 && length(google_monitoring_uptime_check_config.healthz) == 0 && length(google_monitoring_alert_policy.metric) == 0
    error_message = "Nothing that costs money or raises alarms while stopped."
  }
}

run "a_billing_account_adds_the_budget" {
  command = plan
  variables {
    billing_account = "000000-000000-000000"
  }

  assert {
    condition     = length(google_billing_budget.monthly) == 1
    error_message = "The budget alert exists."
  }
}

run "the_connection_limit_stays_above_the_servers_own" {
  command = plan
  variables {
    connections_per_address = 40
  }
  expect_failures = [var.connections_per_address]
}

run "the_domain_must_be_a_bare_host_name" {
  command = plan
  variables {
    domain = "https://lora.example/"
  }
  expect_failures = [var.domain]
}

# These two apply to the stand-in provider, one after the other: giving up the fixed address has to
# rebuild the server, or it would keep the old one.
run "with_a_fixed_address" {
  command = apply
}

run "giving_up_the_address_rebuilds_the_server" {
  command = apply
  variables {
    static_ip = false
  }

  assert {
    condition     = output.server_id != run.with_a_fixed_address.server_id
    error_message = "The server was not rebuilt."
  }
  assert {
    condition     = output.server_ip != run.with_a_fixed_address.server_ip
    error_message = "The server kept its old address."
  }
}
