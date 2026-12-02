terraform {
  # 1.7 is the first release with for_each on import blocks; imports.tf and
  # variables.tf use it. Checked with 1.17.2.
  required_version = ">= 1.7"

  required_providers {
    # Community-maintained: Railway publishes no provider of its own. Pre-1.0,
    # so a minor release can break; `~>` takes patch releases only.
    railway = {
      source  = "terraform-community-providers/railway"
      version = "~> 0.6.3"
    }
  }
}

# Reads the token from RAILWAY_TOKEN. It must be an account or workspace token:
# a project token cannot read the project itself. See README.md.
provider "railway" {}
