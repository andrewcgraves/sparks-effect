# Railway, in Terraform

Sparks Effect's Railway project as code: the project, both environments, all
nine services and their deploy settings, volumes, cron schedules, public
domains and TCP proxies. Everything here already exists in Railway, and
`imports.tf` adopts it, so the first apply changes nothing in Railway; it only
records the resources in state.

Nothing applies this automatically. CI runs `fmt`, `validate` and offline
tests against a mocked provider, with no Railway credentials. Plans and applies run on Andrew's machine.

## Layout

| File | What it holds |
| --- | --- |
| `versions.tf` | Terraform and provider versions, provider block |
| `project.tf` | The project and the `production` and `staging` environments |
| `services.tf` | One `railway_service` per service, with its volume |
| `networking.tf` | `*.up.railway.app` domains and the RabbitMQ TCP proxies |
| `imports.tf` | `import` blocks that adopt the existing resources |
| `locals.tf` | Shared values: workspace, region, the Valhalla image |
| `outputs.tf` | IDs and the API URLs |
| `tests/` | Offline guardrail tests: volumes kept, cron services never restart, one replica each |

## The provider

[`terraform-community-providers/railway`](https://registry.terraform.io/providers/terraform-community-providers/railway/latest),
pinned to `~> 0.6.3` (patch releases only). Railway publishes no provider of
its own, and this is the only one that is maintained: 0.6.3 shipped on
2026-10-19 and added the build and deploy settings used in `services.tf`. It
is pre-1.0, so read the changelog before taking a minor version.

`.terraform.lock.hcl` pins the provider's checksums for macOS and Linux (amd64
and arm64), taken from the release's signed `SHA256SUMS`. On another platform,
run `terraform providers lock -platform=<os_arch>` and commit the result.

### How the provider treats environments

This is the one thing to understand before editing `services.tf`.

- A `railway_service`'s settings (image, start command, health check, cron,
  regions, volume) are **read from the project's oldest environment** and
  **written to every environment** the service runs in. Each change also
  redeploys the service everywhere.
- Variables, domains and TCP proxies take an `environment_id` and touch only
  that environment.

So:

1. The oldest environment must be `production`. Check it before the first plan
   (below). If it is `staging`, stop: the prod-only services have no instance
   there and the plan will fail to read them.
2. Postgres, RabbitMQ and the API run in both environments. Changing one of
   their settings here changes staging and production together. The API's
   source differs per environment (production runs the `:prd` image, staging
   builds `main` from `/api`), so its source fields are in `ignore_changes`
   and stay managed in Railway.
3. Removing a `volume` block deletes that volume and its data. It is an
   in-place update, so `prevent_destroy` does not stop it. Read every plan
   line that touches `volume`.

## Not managed here

The provider has no field for these yet. They stay in the Railway dashboard,
and a plan will neither show nor change them:

- Memory limits: routing-worker 1 GiB, valhalla 12 GiB, valhalla-build
  24 GiB, valhalla-drift and alloy 256 MiB.
- IPv6 egress (on for valhalla-build only).
- Image auto-update schedules (Postgres vulnerability updates, the API's and
  workers' patch updates). Postgres's `source_image` is in `ignore_changes`
  so Terraform does not roll an update back.
- The staging API's GitHub source: repo, branch, `/api` root directory,
  `/api/**` watch pattern and the wait for check suites.
- Volume sizes (read-only in the provider) and the `tilesets` bucket.
- Postgres HA, backups and the private network names.

## First run

You need an **account or workspace token** from Railway's account settings
(Tokens). A project token cannot read the project itself.

```sh
export RAILWAY_TOKEN=...   # never commit it
cd infra/railway
```

1. Check that production is the oldest environment:

   ```sh
   curl -s https://backboard.railway.com/graphql/v2 \
     -H "Authorization: Bearer $RAILWAY_TOKEN" \
     -H 'Content-Type: application/json' \
     -d '{"query":"{ project(id: \"80a8d788-742e-4dc1-9722-dabcc1757bbd\") { environments { edges { node { name createdAt } } } } }"}' \
     | jq '.data.project.environments.edges | map(.node) | sort_by(.createdAt)'
   ```

   `production` must come first.

2. Plan:

   ```sh
   make plan
   ```

   A clean result imports every resource and changes nothing:
   `Plan: 18 to import, 0 to add, 0 to change, 0 to destroy.`

   If it shows changes, they are places where `services.tf` and Railway
   disagree. Most likely are defaults Railway does not show in its dashboard,
   such as `restart_policy_type` or `restart_policy_max_retries` on Postgres,
   RabbitMQ and the API. Edit the config to match Railway and plan again until
   only imports remain. Never apply a plan that touches a `volume`, adds, or
   destroys anything.

3. Apply the saved plan:

   ```sh
   make apply
   ```

4. Optional: delete `imports.tf`. The resources are in state now and the
   blocks do nothing.

## State

State is local (`terraform.tfstate`, git-ignored) for now. It holds every
managed value in plain text, so keep it off shared drives and out of git.
Moving it to a remote, encrypted backend is the next step before a second
machine or CI ever runs a plan.

## Rules

- Agents never run `plan` or `apply` against Railway, and CI never gets a
  Railway token. `make check` is the only target they run.
- Change Railway through a PR here, then plan and apply. A change made in the
  dashboard to something managed here shows up as drift on the next plan.
