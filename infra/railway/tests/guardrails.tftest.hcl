# Offline checks of the plan, run with a mocked provider: no token, no API
# calls. They guard the mistakes that would hurt most in Railway.

mock_provider "railway" {}

# Fake values for every name in variable-names.json, so the plan has a value
# for each variable without any real one being present.
variables {
  service_variable_values = {
    for env, services in jsondecode(file("variable-names.json")).services : env => {
      for service, names in services : service => {
        for name in names : name => "test-value"
      }
    }
  }

  shared_variable_values = {
    for env, names in jsondecode(file("variable-names.json")).shared : env => {
      for name in names : name => "test-value"
    }
  }
}

# A mocked provider cannot import, so every resource that imports.tf adopts
# gets an override. The assertions read planned values, which come from the
# configuration. The IDs only need to look like Railway's.
override_resource {
  target = railway_project.sparks_effect
  values = { id = "80a8d788-742e-4dc1-9722-dabcc1757bbd" }
}

override_resource {
  target = railway_environment.production
  values = { id = "e61b15bf-a4e9-4f5e-aa43-9649228b0b81" }
}

override_resource {
  target = railway_environment.staging
  values = { id = "22905c0d-2ce7-4417-b514-b2b8f9fc13d9" }
}

override_resource {
  target = railway_service.postgres
  values = { id = "912444e6-cf49-4f4e-bea1-b1eb5a3530f2" }
}

override_resource {
  target = railway_service.rabbitmq
  values = { id = "9c8dc6a2-d65d-4b8c-b791-3e466f570e86" }
}

override_resource {
  target = railway_service.api
  values = { id = "9e76f45f-e2ce-4d0b-8e50-edc935c8ccca" }
}

override_resource {
  target = railway_service.routing_worker
  values = { id = "09c197ef-5b0c-4f0c-9a60-8aef16783eff" }
}

override_resource {
  target = railway_service.routing_worker_staging
  values = { id = "ef1fe66f-602a-4310-9426-677a81ca018b" }
}

override_resource {
  target = railway_service.valhalla
  values = { id = "b2b64085-b5e6-4258-9af9-76179962f2dd" }
}

override_resource {
  target = railway_service.valhalla_build
  values = { id = "3fb034cb-7adf-45f2-9773-3bb161e85896" }
}

override_resource {
  target = railway_service.valhalla_drift
  values = { id = "57a37c87-bb59-490d-8e5e-852e62d17f07" }
}

override_resource {
  target = railway_service.alloy
  values = { id = "ed05caec-e9ac-4e89-b07f-2ce600d594cf" }
}

override_resource {
  target = railway_service_domain.api
}

override_resource {
  target = railway_service_domain.rabbitmq_management
}

override_resource {
  target = railway_tcp_proxy.rabbitmq_amqp
}

override_resource {
  target = railway_variable_collection.service
}

override_resource {
  target = railway_shared_variable.this
}

run "stateful_services_keep_their_volumes" {
  command = plan

  # Removing a volume block deletes the volume, and prevent_destroy does not
  # catch it. These are the four services with data on disk.
  assert {
    condition = alltrue([
      for svc in [
        railway_service.postgres,
        railway_service.rabbitmq,
        railway_service.valhalla,
        railway_service.valhalla_build,
      ] : svc.volume != null
    ])
    error_message = "Postgres, rabbitmq, valhalla and valhalla-build must each keep their volume block."
  }

  assert {
    condition     = railway_service.postgres.volume.mount_path == "/var/lib/postgresql/data"
    error_message = "Postgres's volume must stay mounted at its data directory."
  }
}

run "cron_services_never_restart" {
  command = plan

  assert {
    condition = alltrue([
      for svc in [railway_service.valhalla_build, railway_service.valhalla_drift] :
      svc.cron_schedule != null && svc.restart_policy_type == "NEVER"
    ])
    error_message = "The cron services must keep a schedule and restart policy NEVER, or a finished run would start again."
  }
}

run "every_service_runs_one_replica" {
  command = plan

  # Cron services require exactly one replica, and the API is not yet safe to
  # run as more than one (SPA-458).
  assert {
    condition = alltrue([
      for svc in [
        railway_service.postgres,
        railway_service.rabbitmq,
        railway_service.api,
        railway_service.routing_worker,
        railway_service.routing_worker_staging,
        railway_service.valhalla,
        railway_service.valhalla_build,
        railway_service.valhalla_drift,
        railway_service.alloy,
      ] : sum([for r in svc.regions : r.num_replicas]) == 1
    ])
    error_message = "Every service runs one replica. Raise this only with the change that makes it safe."
  }
}

run "domains_cover_both_environments" {
  command = plan

  assert {
    condition     = toset(keys(railway_service_domain.api)) == toset(["production", "staging"])
    error_message = "The API needs a domain in both environments."
  }

  assert {
    condition     = railway_service_domain.api["production"].target_port == 8080
    error_message = "The API listens on 8080."
  }
}

run "every_listed_variable_is_managed" {
  command = plan

  assert {
    condition = toset(keys(railway_variable_collection.service)) == toset(flatten([
      for env, services in jsondecode(file("variable-names.json")).services :
      [for service, _ in services : "${env}/${service}"]
    ]))
    error_message = "Every service in variable-names.json needs a variable collection."
  }

  assert {
    condition     = length(railway_shared_variable.this) == 7
    error_message = "Production has five shared variables and staging two."
  }

  # Postgres's variables belong to Railway's template. Managing them here
  # would let a plan rewrite the database password.
  assert {
    condition = alltrue([
      for c in railway_variable_collection.service :
      c.service_id != railway_service.postgres.id
    ])
    error_message = "Postgres's variables stay with its template."
  }
}

run "a_missing_value_fails_the_plan" {
  command = plan

  variables {
    shared_variable_values = {
      production = {}
      staging    = {}
    }
  }

  expect_failures = [var.shared_variable_values]
}
