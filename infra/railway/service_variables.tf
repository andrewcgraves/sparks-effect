# Service and shared variables. Which variables exist is in
# variable-names.json, in git. Their values are sensitive inputs that never
# are (see variables.tf).
#
# A railway_variable_collection manages only the names it lists. A variable
# set in the dashboard and not listed in variable-names.json is left alone.
# Removing a name from the file deletes that variable from Railway on the next
# apply. Any change to a collection redeploys the service in that environment.
#
# Postgres has no entry: its variables belong to Railway's Postgres template.

locals {
  variable_names = jsondecode(file("${path.module}/variable-names.json"))

  # Railway's service names, as variable-names.json uses them, to the keys of
  # local.service_ids in imports.tf.
  service_key_by_name = {
    "Postgres"               = "postgres"
    "rabbitmq"               = "rabbitmq"
    "sparks-effect-api"      = "api"
    "routing-worker"         = "routing_worker"
    "routing-worker-staging" = "routing_worker_staging"
    "valhalla"               = "valhalla"
    "valhalla-build"         = "valhalla_build"
    "valhalla-drift"         = "valhalla_drift"
    "alloy"                  = "alloy"
  }

  services = {
    postgres               = railway_service.postgres
    rabbitmq               = railway_service.rabbitmq
    api                    = railway_service.api
    routing_worker         = railway_service.routing_worker
    routing_worker_staging = railway_service.routing_worker_staging
    valhalla               = railway_service.valhalla
    valhalla_build         = railway_service.valhalla_build
    valhalla_drift         = railway_service.valhalla_drift
    alloy                  = railway_service.alloy
  }

  environments = {
    production = railway_environment.production
    staging    = railway_environment.staging
  }

  # One collection per service per environment, keyed "production/valhalla".
  # Names are sorted so the list order matches what an import reads back.
  variable_collections = merge([
    for env, services in local.variable_names.services : {
      for service, names in services : "${env}/${service}" => {
        environment = env
        service     = service
        names       = sort(names)
      }
    }
  ]...)

  # One shared variable per name per environment, keyed "production/NAME".
  shared_variables = merge([
    for env, names in local.variable_names.shared : {
      for name in names : "${env}/${name}" => {
        environment = env
        name        = name
      }
    }
  ]...)

}

resource "railway_variable_collection" "service" {
  for_each = local.variable_collections

  environment_id = local.environments[each.value.environment].id
  service_id     = local.services[local.service_key_by_name[each.value.service]].id

  variables = [
    for name in each.value.names : {
      name  = name
      value = var.service_variable_values[each.value.environment][each.value.service][name]
    }
  ]

  lifecycle {
    # Destroying a collection deletes every variable in it, and the service
    # loses its configuration on the next deploy.
    prevent_destroy = true
  }
}

resource "railway_shared_variable" "this" {
  for_each = local.shared_variables

  project_id     = railway_project.sparks_effect.id
  environment_id = local.environments[each.value.environment].id
  name           = each.value.name
  value          = var.shared_variable_values[each.value.environment][each.value.name]

  lifecycle {
    prevent_destroy = true
  }
}
