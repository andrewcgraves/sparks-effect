output "project_id" {
  description = "The Railway project's ID."
  value       = railway_project.sparks_effect.id
}

output "environment_ids" {
  description = "Environment IDs by name."
  value = {
    production = railway_environment.production.id
    staging    = railway_environment.staging.id
  }
}

output "api_urls" {
  description = "The API's public Railway URL in each environment."
  value       = { for env, domain in railway_service_domain.api : env => "https://${domain.domain}" }
}
