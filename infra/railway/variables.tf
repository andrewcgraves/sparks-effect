# Variable values. Neither has a default and neither is ever committed: both
# come from values.auto.tfvars.json, which scripts/export-variables.sh writes
# from Railway and .gitignore keeps out of git. See "Variables" in README.md.
#
# Names come from variable-names.json, not from these maps. A value here with
# no name there is ignored; a name there with no value here fails the plan.

variable "service_variable_values" {
  description = "Service variable values, keyed by environment name, then Railway service name, then variable name."
  type        = map(map(map(string)))
  sensitive   = true

  validation {
    condition = alltrue(flatten([
      for c in local.variable_collections : [
        for name in c.names : can(var.service_variable_values[c.environment][c.service][name])
      ]
    ]))
    error_message = "No value for: ${join(", ", nonsensitive(flatten([
      for key, c in local.variable_collections : [
        for name in c.names : "${key}/${name}"
        if !can(var.service_variable_values[c.environment][c.service][name])
      ]
    ])))}. Run scripts/export-variables.sh, or add the value to values.auto.tfvars.json."
  }
}

variable "shared_variable_values" {
  description = "Shared variable values, keyed by environment name, then variable name."
  type        = map(map(string))
  sensitive   = true

  validation {
    condition = alltrue([
      for s in local.shared_variables : can(var.shared_variable_values[s.environment][s.name])
    ])
    error_message = "No value for: ${join(", ", nonsensitive([
      for key, s in local.shared_variables : key
      if !can(var.shared_variable_values[s.environment][s.name])
    ]))}. Run scripts/export-variables.sh, or add the value to values.auto.tfvars.json."
  }
}
