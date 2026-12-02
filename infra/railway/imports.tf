# Adopts the resources that already exist in Railway, so the first apply
# records them in state instead of creating new ones. Once that apply has run,
# these blocks do nothing and this file can be deleted.
#
# Import IDs must be known when the plan starts, so they are literals here and
# not references to the resources they import.

locals {
  project_id = "80a8d788-742e-4dc1-9722-dabcc1757bbd"

  service_ids = {
    postgres               = "912444e6-cf49-4f4e-bea1-b1eb5a3530f2"
    rabbitmq               = "9c8dc6a2-d65d-4b8c-b791-3e466f570e86"
    api                    = "9e76f45f-e2ce-4d0b-8e50-edc935c8ccca"
    routing_worker         = "09c197ef-5b0c-4f0c-9a60-8aef16783eff"
    routing_worker_staging = "ef1fe66f-602a-4310-9426-677a81ca018b"
    valhalla               = "b2b64085-b5e6-4258-9af9-76179962f2dd"
    valhalla_build         = "3fb034cb-7adf-45f2-9773-3bb161e85896"
    valhalla_drift         = "57a37c87-bb59-490d-8e5e-852e62d17f07"
    alloy                  = "ed05caec-e9ac-4e89-b07f-2ce600d594cf"
  }

  environment_ids = {
    production = "e61b15bf-a4e9-4f5e-aa43-9649228b0b81"
    staging    = "22905c0d-2ce7-4417-b514-b2b8f9fc13d9"
  }
}

import {
  to = railway_project.sparks_effect
  id = local.project_id
}

# Environments import by project ID and environment name.
import {
  to = railway_environment.production
  id = "${local.project_id}:production"
}

import {
  to = railway_environment.staging
  id = "${local.project_id}:staging"
}

import {
  to = railway_service.postgres
  id = local.service_ids.postgres
}

import {
  to = railway_service.rabbitmq
  id = local.service_ids.rabbitmq
}

import {
  to = railway_service.api
  id = local.service_ids.api
}

import {
  to = railway_service.routing_worker
  id = local.service_ids.routing_worker
}

import {
  to = railway_service.routing_worker_staging
  id = local.service_ids.routing_worker_staging
}

import {
  to = railway_service.valhalla
  id = local.service_ids.valhalla
}

import {
  to = railway_service.valhalla_build
  id = local.service_ids.valhalla_build
}

import {
  to = railway_service.valhalla_drift
  id = local.service_ids.valhalla_drift
}

import {
  to = railway_service.alloy
  id = local.service_ids.alloy
}

# Service domains import by service ID, environment name and full domain.
import {
  for_each = toset(["production", "staging"])

  to = railway_service_domain.api[each.key]
  id = "${local.service_ids.api}:${each.key}:sparks-effect-api-${each.key}.up.railway.app"
}

import {
  for_each = {
    production = "rabbitmq-production-0980.up.railway.app"
    staging    = "rabbitmq-staging-766a.up.railway.app"
  }

  to = railway_service_domain.rabbitmq_management[each.key]
  id = "${local.service_ids.rabbitmq}:${each.key}:${each.value}"
}

# TCP proxies import by service ID, environment ID and proxy ID.
import {
  for_each = {
    production = "d09625ac-fc61-485e-9ec7-3feea57ffe38"
    staging    = "83b71375-282f-446b-bf60-ee871041ec11"
  }

  to = railway_tcp_proxy.rabbitmq_amqp[each.key]
  id = "${local.service_ids.rabbitmq}:${local.environment_ids[each.key]}:${each.value}"
}

# Variable collections import by service ID, environment name and every
# variable name in the collection, in the same sorted order as the config.
import {
  for_each = local.variable_collections

  to = railway_variable_collection.service[each.key]
  id = join(":", concat(
    [local.service_ids[local.service_key_by_name[each.value.service]], each.value.environment],
    each.value.names,
  ))
}

# Shared variables import by project ID, environment name and variable name.
import {
  for_each = local.shared_variables

  to = railway_shared_variable.this[each.key]
  id = "${local.project_id}:${each.value.environment}:${each.value.name}"
}
