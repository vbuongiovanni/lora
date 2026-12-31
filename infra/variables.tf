# Values differ between staging and production by the files in environments/ (TR57).

# ---- Yours: put these in environments/<name>.private.tfvars, which Git ignores ------------------

variable "project_id" {
  description = "Google Cloud project ID."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "A project ID is 6 to 30 lower-case letters, digits and hyphens."
  }
}

variable "domain" {
  description = "Host name players use, such as lora.example.org. No default: it has to be chosen (Q4)."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,}$", var.domain))
    error_message = "Give a bare host name, without https:// or a path."
  }
}

variable "alert_email" {
  description = "Where alerts and budget warnings go."
  type        = string
  validation {
    condition     = can(regex("^[^@ ]+@[^@ ]+\\.[^@ ]+$", var.alert_email))
    error_message = "Give an email address."
  }
}

variable "github_repository" {
  description = "The only repository allowed to deploy, as owner/name."
  type        = string
  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "Give owner/name."
  }
}

variable "github_repository_id" {
  description = "The repository's number: gh api repos/OWNER/REPO --jq .id"
  type        = string
  validation {
    condition     = can(regex("^[1-9][0-9]*$", var.github_repository_id))
    error_message = "Give the number, as text."
  }
}

variable "github_repository_owner_id" {
  description = "The owner's number: gh api repos/OWNER/REPO --jq .owner.id"
  type        = string
  validation {
    condition     = can(regex("^[1-9][0-9]*$", var.github_repository_owner_id))
    error_message = "Give the number, as text."
  }
}

variable "billing_account" {
  description = "Billing account ID (XXXXXX-XXXXXX-XXXXXX) for the budget alert. null leaves the budget out."
  type        = string
  default     = null
}

# ---- Settings of each environment ---------------------------------------------------------------

variable "environment" {
  description = "staging or production. Give each its own Google Cloud project; it costs nothing extra."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment is staging or production."
  }
}

variable "region" {
  type    = string
  default = "europe-west1" # TR44
}

variable "zone" {
  type    = string
  default = "europe-west1-b"
}

variable "machine_type" {
  type    = string
  default = "e2-small"
  validation {
    condition     = contains(["e2-micro", "e2-small", "e2-medium", "e2-standard-2"], var.machine_type)
    error_message = "Add the machine type and its sustained processor share to local.sustained_vcpus."
  }
}

variable "image" {
  description = "Boot image family: an Ubuntu long-term-support release (TR53)."
  type        = string
  default     = "ubuntu-os-cloud/ubuntu-2604-lts-amd64"
}

variable "boot_disk_size_gb" {
  type    = number
  default = 10
}

variable "data_disk_size_gb" {
  type    = number
  default = 10
}

variable "boot_disk_type" {
  type    = string
  default = "pd-standard"
}

variable "data_disk_type" {
  description = <<-TEXT
    Every move is a write to disk. pd-balanced has a baseline of 3,000 writes a second. pd-standard
    costs about $0.60 a month less, but a 10 GB one sustains only about 15.
    Decide before the first apply: changing it later means copying the disk.
  TEXT
  type        = string
  default     = "pd-balanced"
}

variable "running" {
  description = "false stops the server and removes the uptime check, to save money on staging."
  type        = bool
  default     = true
}

variable "static_ip" {
  description = <<-TEXT
    A fixed public address (TR49). It costs the same, about $3.65 a month, while the server is
    stopped; false takes a new, temporary address at each start, and you point DNS at it again.
  TEXT
  type        = bool
  default     = true
}

variable "block_metadata_for_users" {
  description = <<-TEXT
    Only root on the server may reach the metadata server, so that the deploy account cannot take the
    server's identity. It is not proven against OS Login on a real server yet: false turns it off.
  TEXT
  type        = bool
  default     = true
}

variable "connections_per_address" {
  description = "Open connections one address may have to ports 80 and 443; 0 removes the limit."
  type        = number
  default     = 100
  validation {
    # The server allows 40 sockets per address; phones of one network share an address.
    condition     = var.connections_per_address == 0 || var.connections_per_address > 40
    error_message = "Use 0, or more than the server's 40 sockets per address."
  }
}

variable "monthly_budget" {
  description = "Budget alert amount, in the billing account's currency."
  type        = number
  default     = 30
}

variable "slow_moves_per_5_minutes" {
  description = "Alert when more moves than this took 100 ms or longer within 5 minutes (TR60)."
  type        = number
  default     = 10
}

variable "github_ref" {
  description = "The only branch allowed to deploy."
  type        = string
  default     = "refs/heads/main"
}

variable "admin_members" {
  description = "Extra administrators, such as user:name@example.com. A project owner needs no entry."
  type        = list(string)
  default     = []
}

variable "reboot_time" {
  description = "When the server restarts after security updates, if it must (TR53)."
  type        = string
  default     = "03:00"
}

variable "timezone" {
  type    = string
  default = "Europe/Belgrade"
}

variable "backup_sync_interval" {
  description = "How often changes are copied to the backup (TR47). Longer means fewer, cheaper uploads."
  type        = string
  default     = "1s"
}

variable "min_app_version" {
  type    = string
  default = "0.0.0"
}

variable "app_store_url" {
  type    = string
  default = ""
}

variable "play_store_url" {
  type    = string
  default = ""
}
