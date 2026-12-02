# Terraform for the Railway project. `fmt-check`, `validate` and `test` need no
# credentials and are what CI runs. `plan` and `apply` need RAILWAY_TOKEN and
# run only on Andrew's machine.

.DEFAULT_GOAL := help

.PHONY: help init fmt fmt-check validate test check plan apply

help: ## List targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  %-12s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

init: ## Install the pinned provider (no backend)
	terraform init -backend=false -input=false -lockfile=readonly

fmt: ## Format every .tf file
	terraform fmt -recursive

fmt-check: ## Fail if any .tf file is not formatted
	terraform fmt -check -recursive -diff

validate: init ## Check the configuration without calling Railway
	terraform validate

test: init ## Offline guardrail tests against a mocked provider
	terraform test

check: fmt-check validate test ## What CI runs

plan: ## Plan against Railway and save it to tfplan (needs RAILWAY_TOKEN)
	@test -n "$$RAILWAY_TOKEN" || { echo "RAILWAY_TOKEN is not set. See README.md." >&2; exit 1; }
	terraform init -input=false -lockfile=readonly
	terraform plan -input=false -out=tfplan

apply: ## Apply the saved tfplan, nothing else
	@test -f tfplan || { echo "No tfplan. Run make plan and read it first." >&2; exit 1; }
	terraform apply tfplan
	rm -f tfplan
