# The alerts of the Monitoring section and TR46, by email.
#
# Without the Ops Agent: server/monitor.sh sends disk, memory and backup numbers, and Docker sends
# the containers' log lines to Cloud Logging by itself.

resource "google_monitoring_notification_channel" "email" {
  display_name = "${local.name} email"
  type         = "email"
  labels = {
    email_address = var.alert_email
  }
  depends_on = [google_project_service.enabled]
}

locals {
  instance_filter = "resource.type=\"gce_instance\" AND resource.labels.instance_id=\"${google_compute_instance.server.instance_id}\""

  # Lines written by the Lora container. Caddy's are left out: it logs an error for each request
  # that arrives while a release is swapping containers.
  lora_log = join(" AND ", [
    "logName=\"projects/${var.project_id}/logs/gcplogs-docker-driver\"",
    "jsonPayload.instance.name=\"${local.name}\"",
    "jsonPayload.container.name:\"-lora-\"",
  ])

  log_alerts = {
    errors = {
      title  = "server errors"
      filter = "jsonPayload.message:${jsonencode("\"level\":\"error\"")} AND NOT jsonPayload.message:${jsonencode("\"event\":\"saveFailed\"")} AND NOT jsonPayload.message:${jsonencode("\"event\":\"rulesInvariant\"")}"
    }
    save_failed = {
      title  = "a save was rejected"
      filter = "jsonPayload.message:${jsonencode("\"event\":\"saveFailed\"")}"
    }
    all_passed = {
      title  = "rules invariant broken (X6, all four passed)"
      filter = "jsonPayload.message:${jsonencode("\"event\":\"rulesInvariant\"")}"
    }
  }

  metric_alerts = {
    cpu = {
      title     = "processor above 70% of its sustained share for 15 minutes (TR46)"
      metric    = "compute.googleapis.com/instance/cpu/usage_time"
      aligner   = "ALIGN_RATE" # processor seconds per second, so the threshold is in processors
      above     = true
      threshold = 0.7 * local.sustained_vcpus[var.machine_type]
      seconds   = 900
    }
    disk = {
      title     = "a disk is more than 80% full"
      metric    = "custom.googleapis.com/lora/disk_used_percent"
      aligner   = "ALIGN_MAX"
      above     = true
      threshold = 80
      seconds   = 300
    }
    memory = {
      title     = "less than 10% of memory is available"
      metric    = "custom.googleapis.com/lora/memory_available_percent"
      aligner   = "ALIGN_MIN"
      above     = false
      threshold = 10
      seconds   = 300
    }
    backup = {
      title     = "the backup is more than 1 minute behind"
      metric    = "custom.googleapis.com/lora/backup_lag_seconds"
      aligner   = "ALIGN_MAX"
      above     = true
      threshold = 60
      seconds   = 120 # one late sample is not a problem
    }
  }

  custom_metrics = {
    disk_used_percent        = ["disk"]
    memory_available_percent = []
    backup_lag_seconds       = []
  }
}

# Declared here so that the alerts can be created before the server has sent its first number.
resource "google_monitoring_metric_descriptor" "lora" {
  # One per project, which is one reason staging and production have a project each.
  for_each     = local.custom_metrics
  type         = "custom.googleapis.com/lora/${each.key}"
  display_name = "Lora ${replace(each.key, "_", " ")}"
  description  = "Sent every minute by the server."
  metric_kind  = "GAUGE"
  value_type   = "DOUBLE"
  dynamic "labels" {
    for_each = each.value
    content {
      key        = labels.value
      value_type = "STRING"
    }
  }
  depends_on = [google_project_service.enabled]
}

resource "google_monitoring_alert_policy" "metric" {
  for_each              = var.running ? local.metric_alerts : {}
  display_name          = "${local.name}: ${each.value.title}"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email.id]

  conditions {
    display_name = each.value.title
    condition_threshold {
      filter          = "metric.type=\"${each.value.metric}\" AND ${local.instance_filter}"
      comparison      = each.value.above ? "COMPARISON_GT" : "COMPARISON_LT"
      threshold_value = each.value.threshold
      duration        = "${each.value.seconds}s"
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = each.value.aligner
      }
    }
  }
  depends_on = [google_monitoring_metric_descriptor.lora]
}

# If the numbers stop arriving, the three alerts above are blind.
resource "google_monitoring_alert_policy" "silent" {
  count                 = var.running ? 1 : 0
  display_name          = "${local.name}: the server has stopped reporting"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email.id]

  conditions {
    display_name = "no memory number for 10 minutes"
    condition_absent {
      filter   = "metric.type=\"custom.googleapis.com/lora/memory_available_percent\" AND ${local.instance_filter}"
      duration = "600s"
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_MIN"
      }
    }
  }
  depends_on = [google_monitoring_metric_descriptor.lora]
}

resource "google_monitoring_alert_policy" "log" {
  for_each              = local.log_alerts
  display_name          = "${local.name}: ${each.value.title}"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email.id]

  conditions {
    display_name = each.value.title
    condition_matched_log {
      filter = "${local.lora_log} AND ${each.value.filter}"
    }
  }
  alert_strategy {
    auto_close = "1800s"
    notification_rate_limit {
      period = "3600s" # at most one email an hour
    }
  }
  depends_on = [google_project_service.enabled]
}

# The server's startup script writes this entry itself when setting up fails. Nothing else would
# show it: the other alerts need a server that once worked.
resource "google_monitoring_alert_policy" "setup_failed" {
  display_name          = "${local.name}: server setup failed"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email.id]

  conditions {
    display_name = "server setup failed"
    condition_matched_log {
      filter = "logName=\"projects/${var.project_id}/logs/lora-setup\" AND jsonPayload.event=\"setupFailed\" AND jsonPayload.instance=\"${local.name}\""
    }
  }
  alert_strategy {
    auto_close = "1800s"
    notification_rate_limit {
      period = "3600s"
    }
  }
  depends_on = [google_project_service.enabled]
}

# TR60: moves that took 100 ms or longer.
resource "google_logging_metric" "slow_moves" {
  name   = "${local.name}-slow-moves"
  filter = "${local.lora_log} AND jsonPayload.message=~${jsonencode("\"event\":\"move\",.*\"ms\":[1-9][0-9]{2}")}"
  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
  }
  depends_on = [google_project_service.enabled]
}

resource "google_monitoring_alert_policy" "slow_moves" {
  display_name          = "${local.name}: slow moves"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email.id]

  conditions {
    display_name = "many moves took 100 ms or longer"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.slow_moves.name}\" AND resource.type=\"gce_instance\""
      comparison      = "COMPARISON_GT"
      threshold_value = var.slow_moves_per_5_minutes
      duration        = "0s"
      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }
}

# From outside, every minute.
resource "google_monitoring_uptime_check_config" "healthz" {
  count            = var.running ? 1 : 0
  display_name     = "${local.name} healthz"
  period           = "60s"
  timeout          = "10s"
  selected_regions = ["EUROPE", "USA", "ASIA_PACIFIC"]

  http_check {
    path         = "/healthz"
    port         = 443
    use_ssl      = true
    validate_ssl = true
  }
  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.domain
    }
  }
  depends_on = [google_project_service.enabled]
}

resource "google_monitoring_alert_policy" "down" {
  count                 = var.running ? 1 : 0
  display_name          = "${local.name}: not reachable from outside"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email.id]

  conditions {
    display_name = "the health check fails"
    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.labels.check_id=\"${google_monitoring_uptime_check_config.healthz[0].uptime_check_id}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 1 # more than one region failing
      duration        = "120s"
      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        group_by_fields      = ["resource.label.host"]
      }
    }
  }
}
