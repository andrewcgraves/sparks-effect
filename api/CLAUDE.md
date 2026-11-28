# CLAUDE.md

Use the Makefile for all build/test tasks (Go project).

- `make dev-workflow` — run before pushing: test, vet, lint, generate-check, build (single verification step)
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
- `make clean` — remove build artifacts

## OpenAPI contract

[`openapi.yaml`](openapi.yaml) describes every route the server registers,
with the bodies it really sends. The Go types in `internal/apispec` are
generated from it by oapi-codegen, and the website's types will be too
(SPA-575). When you add, remove or change a route, a status or a response
field:

1. Edit `openapi.yaml`.
2. Run `make generate`.
3. Commit the spec and `internal/apispec/apispec.gen.go` together.

CI fails when they disagree (`generate-check`) and when the spec does not lint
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

## Branching

One trunk: `main`. Branch from it, PR into it. There is no `prd` branch —
production is promoted by pushing an `api/vX.Y.Z` tag on a commit that is
already on `main`, which re-tags the existing image of the API at that commit
as `:prd`. Linear staging and production pipelines record which issues those
publishes and tags contain. The workflows are `.github/workflows/api.yml` and
`api-release.yml` at the repository root; see `docs/releases.md`.
See `docs/releases.md`.
