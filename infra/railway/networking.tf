# Public Railway domains and TCP proxies. Domains, proxies and the private
# network are per environment, so each one names its environment.

resource "railway_service_domain" "api" {
  for_each = {
    production = railway_environment.production.id
    staging    = railway_environment.staging.id
  }

  subdomain      = "sparks-effect-api-${each.key}"
  environment_id = each.value
  service_id     = railway_service.api.id
  target_port    = 8080
}

# The RabbitMQ management UI. Railway added a random suffix to each subdomain
# when it generated them, so they are spelled out.
resource "railway_service_domain" "rabbitmq_management" {
  for_each = {
    production = {
      environment_id = railway_environment.production.id
      subdomain      = "rabbitmq-production-0980"
    }
    staging = {
      environment_id = railway_environment.staging.id
      subdomain      = "rabbitmq-staging-766a"
    }
  }

  subdomain      = each.value.subdomain
  environment_id = each.value.environment_id
  service_id     = railway_service.rabbitmq.id
  target_port    = 15672
}

# Public AMQP endpoints. Railway picks the public host and port; they are
# outputs, not inputs.
resource "railway_tcp_proxy" "rabbitmq_amqp" {
  for_each = {
    production = railway_environment.production.id
    staging    = railway_environment.staging.id
  }

  application_port = 5672
  environment_id   = each.value
  service_id       = railway_service.rabbitmq.id
}
