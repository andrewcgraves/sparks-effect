# One block per Railway service. Settings the provider cannot express (memory
# limits, IPv6 egress, image auto-updates, the builder) stay in Railway; the
# README lists them.
#
# Two things to know before changing anything here:
#
# - A setting changed here is written to every environment the service runs in
#   and redeploys all of them. Postgres, rabbitmq and sparks-effect-api run in
#   both environments.
# - Removing a `volume` block deletes the volume and its data. prevent_destroy
#   does not catch that, because it is an in-place update of the service.

# --- Shared by both environments --------------------------------------------

resource "railway_service" "postgres" {
  name       = "Postgres"
  project_id = railway_project.sparks_effect.id

  source_image = "ghcr.io/railwayapp-templates/postgres-ssl:18.6"
  regions      = local.one_replica_in_sfo

  volume = {
    name       = "postgres-volume"
    mount_path = "/var/lib/postgresql/data"
  }

  lifecycle {
    prevent_destroy = true
    # Railway's vulnerability auto-updates move this image on a schedule set in
    # the dashboard. Terraform would otherwise roll each update back.
    ignore_changes = [source_image]
  }
}

resource "railway_service" "rabbitmq" {
  name       = "rabbitmq"
  project_id = railway_project.sparks_effect.id

  source_image = "rabbitmq:4.3.5-management"
  regions      = local.one_replica_in_sfo

  volume = {
    name       = "rabbitmq-volume"
    mount_path = "/var/lib/rabbitmq"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "railway_service" "api" {
  name       = "sparks-effect-api"
  project_id = railway_project.sparks_effect.id

  # Production runs the image that api-release.yml tags `:prd`. Staging builds
  # this repository's main branch from /api instead; see ignore_changes below.
  source_image = "ghcr.io/andrewcgraves/sparks-effect-api:prd"

  healthcheck_path = "/readyz"
  regions          = local.one_replica_in_sfo

  lifecycle {
    prevent_destroy = true
    # The source differs per environment, and the provider can only set one
    # source for the whole service. Keep it in Railway so a plan never points
    # staging at the production image or the other way round.
    ignore_changes = [
      source_image,
      source_repo,
      source_repo_branch,
      root_directory,
      watch_patterns,
    ]
  }
}

# --- Production only --------------------------------------------------------

resource "railway_service" "routing_worker" {
  name       = "routing-worker"
  project_id = railway_project.sparks_effect.id

  source_image        = "ghcr.io/andrewcgraves/sparks-effect-routing-worker:prd"
  restart_policy_type = "ALWAYS"
  regions             = local.one_replica_in_sfo

  lifecycle {
    prevent_destroy = true
  }
}

# Staging's worker. It lives in the production environment so it can reach
# production's Valhalla over the private network, and reads staging's queue.
resource "railway_service" "routing_worker_staging" {
  name       = "routing-worker-staging"
  project_id = railway_project.sparks_effect.id

  source_image        = "ghcr.io/andrewcgraves/sparks-effect-routing-worker:staging"
  restart_policy_type = "ALWAYS"
  regions             = local.one_replica_in_sfo

  lifecycle {
    prevent_destroy = true
  }
}

resource "railway_service" "valhalla" {
  name       = "valhalla"
  project_id = railway_project.sparks_effect.id

  source_image  = local.valhalla_image
  start_command = "/scripts/entrypoint.sh"

  # Loading tiles from the volume can take most of the 30 minutes.
  healthcheck_path    = "/status"
  healthcheck_timeout = 1800

  restart_policy_type = "ALWAYS"
  regions             = local.one_replica_in_sfo

  volume = {
    name       = "valhalla-data"
    mount_path = "/custom_files"
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Weekly tile build, Sundays 09:00 UTC. A cron run must not restart when it
# exits, or a finished build would start again.
resource "railway_service" "valhalla_build" {
  name       = "valhalla-build"
  project_id = railway_project.sparks_effect.id

  source_image        = local.valhalla_image
  start_command       = "/scripts/build-entrypoint.sh"
  cron_schedule       = "0 9 * * 0"
  restart_policy_type = "NEVER"
  regions             = local.one_replica_in_sfo

  volume = {
    name       = "valhalla-build-data"
    mount_path = "/custom_files"
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Weekly check that the served tiles match the expected generation, Mondays
# 10:00 UTC.
resource "railway_service" "valhalla_drift" {
  name       = "valhalla-drift"
  project_id = railway_project.sparks_effect.id

  source_image        = local.valhalla_image
  start_command       = "/bin/bash /scripts/check-generation-drift.sh"
  cron_schedule       = "0 10 * * 1"
  restart_policy_type = "NEVER"
  regions             = local.one_replica_in_sfo

  lifecycle {
    prevent_destroy = true
  }
}

# Grafana Alloy: ships logs and metrics to Grafana Cloud.
resource "railway_service" "alloy" {
  name       = "alloy"
  project_id = railway_project.sparks_effect.id

  source_image        = "ghcr.io/andrewcgraves/sparks-effect-alloy:main"
  restart_policy_type = "ALWAYS"
  regions             = local.one_replica_in_sfo

  lifecycle {
    prevent_destroy = true
  }
}
