# CLAUDE.md

Use the Makefile for all build/test tasks (Go project).

- `make dev-workflow` — run before pushing: test, vet, lint, lint-migrations, generate-check, build (single verification step)
- `make build` — compile to `./bin/sparks-effect-api`
- `make run` — build and run
- `make test` — `go test ./... -cover` (no race detector; the fast loop)
- `make test-race` — the same suite with `-race`. Run it when a change touches
  concurrency; CI runs it against real services regardless.
- `make itest` — the full raced integration suite against throwaway Postgres and
  RabbitMQ containers, which is what CI gates on
- `make vet` / `make lint` — static checks
- `make vulncheck` — `govulncheck` over both modules. Needs the network, so it
  is not in `dev-workflow`; CI runs it
- `make generate` — regenerate `internal/apispec` from `openapi.yaml`
- `make generate-check` — fail if `internal/apispec` is not what the spec generates
- `make openapi-lint` — lint `openapi.yaml` with Redocly. Needs the network
  (npx), so it is not in `dev-workflow`; CI runs it
- `make tidy` — `go mod tidy`
- `make lint-migrations` — Squawk over the migrations this branch adds or
  changes (part of `dev-workflow`; see Migrations below)
- `make verify` — boot the built API (with Postgres when it can get one)
  behind `cmd/specproxy`, smoke-test it over HTTP and fail on any answer
  `openapi.yaml` does not allow. `make verify-up` / `make verify-down` keep it
  running to exercise a change by hand; see the `verify-api` skill
- `make clean` — remove build artifacts

## OpenAPI contract

[`openapi.yaml`](openapi.yaml) describes every route the server registers,
with the bodies it really sends. The Go types in `internal/apispec` are
generated from it by oapi-codegen, and the website's TypeScript types in
`../website/src/api/openapi.gen.ts` by openapi-typescript. When you add,
remove or change a route, a status or a response field:

1. Edit `openapi.yaml`.
2. Run `make generate` at the repository root, which regenerates both.
3. Commit the spec, `internal/apispec/apispec.gen.go` and
   `../website/src/api/openapi.gen.ts` together, with any website change the
   new types call for.

CI fails when either copy disagrees with the spec (`generate-check`, here and
in `website/`) and when the spec does not lint
(`openapi-lint`). Two tests in `internal/server` hold the spec to the code:
`TestSpecCoversEveryRoute` fails when a route and the spec's operations differ,
and every response the server tests provoke, unit and integration, is
validated against its operation, with objects closed to unlisted fields. So a
handler change that the spec does not follow fails `make test`, or
`make itest` for the database routes.

## Domain vocabulary

[`CONTEXT.md`](CONTEXT.md) is the canonical glossary for the whole project —
scenario, service, station, stop, node, edge, chainage, offset, dwell, boarding
wait, interchange, staleness, reach, routing anchor, mode vs costing, the
error codes and the four job statuses. Read it before naming a new type,
endpoint, column or seam, and use its words rather than minting synonyms. The
worker (`../worker`), the website (`../website`) and the separate
`kustomize-config` repository keep a `CONTEXT.md` of their own for terms only
they use, and link back here for the rest.

Declaration-level doc comments were deliberately removed from this source in
SPA-307 because they restated their declarations. Domain meaning belongs in
`CONTEXT.md`; rationale belongs in [ADRs](docs/adr/0001-api-and-worker-share-no-go-code.md),
in-function comments, migration headers, and the README. Do not reintroduce
godoc that only repeats a name.

## Migrations

Migrations are goose SQL files in `internal/persistence/postgres/migrations/`,
run by the API as it boots. During a deploy the old API keeps serving against
the new schema until the new one is up, so every migration follows expand and
contract:

- **Expand (the default):** a migration only adds what the live API can
  ignore, such as a table, a nullable column or an index.
- **Contract:** a drop or a rename goes in a later file of its own, with a
  `-- migration: contract` line in its Up half, and merges only once nothing
  live reads the old shape. Renaming is an expand (add the new name, write
  both) followed by a contract (drop the old name).

CI's Migration lint job (part of `ci-ok`) runs Squawk
(`scripts/lint-migrations.sh`) on every migration a change adds or modifies.
`make lint-migrations` runs the same check locally against `origin/main`.

- Only the `-- +goose Up` half is linted. A Down half undoes an expand, so it
  is destructive by design.
- Squawk assumes a transaction unless the file has `-- +goose NO TRANSACTION`,
  matching goose.
- A contract file may drop or rename tables and columns
  (`ban-drop-column`, `ban-drop-table`, `renaming-column`, `renaming-table`).
  Every other rule still applies to it.
- When a rule is wrong for one statement, put
  `-- squawk-ignore <rule>` on the line above it and say why in the file's
  header.
- The migrations that predate the lint (00001 to 00041) are never re-linted.
- `migrations/migrations.sum` pins each migration by hash; `make test` fails on
  an edit, and `make migrations-sum` appends a new file.
- Settings are in `.squawk.toml`. `make test-lint-migrations` checks the
  linter against `scripts/testdata/lint-migrations/`.

## Branching

One trunk: `main`. Branch from it, PR into it. There is no `prd` branch —
production is promoted by pushing an `api/vX.Y.Z` tag on a commit that is
already on `main`, which re-tags the existing image of the API at that commit
as `:prd`. Linear staging and production pipelines record which issues those
publishes and tags contain. The workflows are `.github/workflows/api.yml` and
`api-release.yml` at the repository root; see `docs/releases.md`.
See `docs/releases.md`.
