resource "railway_project" "sparks_effect" {
  name         = "sparks-effect"
  workspace_id = local.workspace_id

  # The provider writes every service setting to the project's oldest
  # environment and reads it back from there (see "How the provider treats
  # environments" in README.md). That must be production; a plan that wants to
  # change this name means it is not, so stop and read the README.
  default_environment = {
    name = "production"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "railway_environment" "production" {
  name       = "production"
  project_id = railway_project.sparks_effect.id

  lifecycle {
    prevent_destroy = true
  }
}

# Holds a second copy of Postgres, RabbitMQ and the API. It has no Valhalla of
# its own: routing-worker-staging, which sits in production, serves it through
# production's Valhalla.
resource "railway_environment" "staging" {
  name       = "staging"
  project_id = railway_project.sparks_effect.id

  lifecycle {
    prevent_destroy = true
  }
}
