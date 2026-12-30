BINARY_NAME := sparks-effect-api
BUILD_DIR := ./bin
CMD_DIR := ./cmd/api

# Every go command here runs the Go that go.mod names, as CI does, whatever Go
# is on PATH: golangci-lint cannot read the export data of a newer Go. Read with
# awk so that check-contract still never runs go.
export GOTOOLCHAIN ?= go$(shell awk '$$1 == "go" {print $$2; exit}' go.mod)

GOLANGCI_LINT_VERSION := v2.12.2
# Recursive so `make check-contract` does not invoke `go` (and, on a
# runner without the module's toolchain, download it) just to expand
# a path the target never uses.
GOBIN = $(shell go env GOPATH)/bin
GOLANGCI_LINT = $(GOBIN)/golangci-lint
GOVULNCHECK_VERSION := v1.8.0
GOVULNCHECK = $(GOBIN)/govulncheck

# The OpenAPI contract and the Go types generated from it. oapi-codegen is a
# `tool` in go.mod, so go.mod pins its version and `go tool` builds it.
OPENAPI_SPEC := openapi.yaml
APISPEC_DIR := internal/apispec
APISPEC_GEN := $(APISPEC_DIR)/apispec.gen.go
# Where generate-check writes its fresh copy, inside the ignored build dir.
APISPEC_CHECK := $(BUILD_DIR)/apispec.gen.go
REDOCLY_CLI_VERSION := 2.78.0

# --- Throwaway Postgres for integration tests (single source of truth) ---
# These same values drive `make db-up` locally AND the CI job, so the local and
# CI databases always match. CI reuses these targets rather than redefining them.
POSTGRES_IMAGE   := postgres:16
TEST_DB_CONTAINER := sparks-effect-test-db
TEST_DB_PORT     := 5432
TEST_DB_PASSWORD := postgres
TEST_DB_NAME     := sparks_effect_test
# Container tool: docker by default, override with `make db-up DOCKER=podman`.
DOCKER           := docker
TEST_DATABASE_URL := postgres://postgres:$(TEST_DB_PASSWORD)@localhost:$(TEST_DB_PORT)/$(TEST_DB_NAME)?sslmode=disable

# --- Throwaway RabbitMQ for queue integration tests ---
# The twin of the Postgres block above, and for the same reason: publisher
# confirms are a property of the broker conversation, so a fake proves nothing
# about them. Same values drive `make mq-up` locally and CI.
RABBITMQ_IMAGE   := rabbitmq:4-alpine
TEST_MQ_CONTAINER := sparks-effect-test-mq
TEST_MQ_PORT     := 5672
TEST_AMQP_URL    := amqp://guest:guest@localhost:$(TEST_MQ_PORT)/

.PHONY: all deps build run test test-race test-integration itest \
	db-up db-wait db-down mq-up mq-wait mq-down vet lint golangci-lint vulncheck tidy clean \
	dev-workflow check-contract lint-migrations test-lint-migrations \
	generate generate-check openapi-lint verify verify-up verify-down

all: build

# dev-workflow runs everything a change needs to pass before it's pushed:
# tests, vet, lint, and a build. Meant to be run end-to-end by humans or
# agents as a single verification step.
#
# It runs the unraced `test`, so that a step meant to be run on every change
# stays fast enough to actually be run on every change. The raced suite against
# real services is what gates the merge — CI runs it on the PR, and `make itest`
# reproduces it locally.
#
# `check-contract` is deliberately not here: it reads the worker's tree, and
# this target verifies the API alone. CI runs it as a job of its own.
# `openapi-lint` is not here either: it fetches Redocly through npx, so like
# `vulncheck` it needs the network. CI runs it next to `generate-check`.
#
# `lint-migrations` only does work when the branch adds or changes a
# migration, so on most changes it costs nothing.
dev-workflow: test vet lint lint-migrations generate-check build

# verify boots the real API (with Postgres when it can get one, see
# scripts/verify.sh) behind cmd/specproxy, smoke-tests it over HTTP and fails on
# any response openapi.yaml does not allow. Not in dev-workflow: it starts
# processes and, with Docker, a container. verify-up leaves it running so a
# change can be exercised by hand; verify-down stops it and reports what the
# proxy saw.
verify:
	scripts/verify.sh

verify-up:
	scripts/verify.sh up

verify-down:
	scripts/verify.sh down

deps:
	go mod download

build: deps
	go build -o $(BUILD_DIR)/$(BINARY_NAME) $(CMD_DIR)

run: build
	$(BUILD_DIR)/$(BINARY_NAME)

# test runs the full suite, including the nested contract module (`go test`
# does not recurse into nested modules on its own). The Postgres and RabbitMQ
# integration tests skip themselves unless TEST_DATABASE_URL / TEST_AMQP_URL
# are set, so this stays green with neither service running.
#
# Deliberately not raced: the detector costs roughly a second of process
# overhead per test binary and slows the Go code inside them severalfold, which
# on this repository is the difference between a ~6s edit loop and a ~56s one.
# It is not skipped, only moved — `make test-race` below, and CI, still run it.
test: deps
	go test ./... -cover
	go test -C contract ./... -cover

# test-race is `test` with the race detector, for when a change touches
# concurrency (internal/compile and internal/routing above all) and for CI. Run
# it before pushing anything that adds a goroutine, a channel, or shared state.
test-race: deps
	go test ./... -race -cover
	go test -C contract ./... -race -cover

# test-integration runs the full suite with both backing services' URLs
# exported, so the integration tests actually execute. Point it at any Postgres
# or broker via TEST_DATABASE_URL / TEST_AMQP_URL; defaults to the `make db-up`
# and `make mq-up` containers. Used by both `make itest` and CI.
#
# Raced, because this is the run that gates a merge and it is the one that
# exercises the queue and worker paths against real services.
#
# This used to need -p 1. Every package's integration tests reset one shared
# database globally, so two packages running at once wiped each other's schema
# mid-test — which meant the two slowest packages in the repository could never
# overlap. They now take a database apiece from internal/testdb and share
# nothing, so Go's default per-package parallelism is safe again.
test-integration: deps
	TEST_DATABASE_URL="$(TEST_DATABASE_URL)" TEST_AMQP_URL="$(TEST_AMQP_URL)" \
		TEST_POSTGRES_IMAGE="$(POSTGRES_IMAGE)" DOCKER="$(DOCKER)" \
		go test ./... -race -cover
	go test -C contract ./... -race -cover

# itest brings up a throwaway Postgres and RabbitMQ, runs the integration suite,
# and tears them down again — the one-command local equivalent of the CI job.
#
# Bring-up and the test run share one recipe line so teardown is reached even
# when bring-up fails: as separate lines, a failing `mq-up` would abort the
# target and leave the Postgres container running.
itest:
	$(MAKE) db-up && $(MAKE) mq-up && $(MAKE) test-integration; \
	status=$$?; $(MAKE) db-down; $(MAKE) mq-down; exit $$status

# db-up starts (or reuses) a throwaway Postgres and waits until it accepts
# connections. Idempotent: a running container is left in place.
db-up:
	@if [ -z "$$($(DOCKER) ps -q -f name=^/$(TEST_DB_CONTAINER)$$)" ]; then \
		if [ -n "$$($(DOCKER) ps -aq -f name=^/$(TEST_DB_CONTAINER)$$)" ]; then \
			$(DOCKER) rm -f $(TEST_DB_CONTAINER) >/dev/null; \
		fi; \
		echo "starting $(POSTGRES_IMAGE) as $(TEST_DB_CONTAINER)"; \
		$(DOCKER) run -d --name $(TEST_DB_CONTAINER) \
			-e POSTGRES_PASSWORD=$(TEST_DB_PASSWORD) \
			-e POSTGRES_DB=$(TEST_DB_NAME) \
			-p $(TEST_DB_PORT):5432 \
			$(POSTGRES_IMAGE) >/dev/null; \
	else \
		echo "$(TEST_DB_CONTAINER) already running"; \
	fi
	$(MAKE) db-wait

# db-wait blocks until Postgres is ready, using pg_isready from inside the
# container so no host tooling is required.
db-wait:
	@echo "waiting for Postgres to accept connections..."
	@for i in $$(seq 1 30); do \
		if $(DOCKER) exec $(TEST_DB_CONTAINER) pg_isready -U postgres -d $(TEST_DB_NAME) >/dev/null 2>&1; then \
			echo "Postgres is ready"; exit 0; \
		fi; \
		sleep 1; \
	done; \
	echo "Postgres did not become ready in time" >&2; exit 1

db-down:
	@$(DOCKER) rm -f $(TEST_DB_CONTAINER) >/dev/null 2>&1 || true

# mq-up starts (or reuses) a throwaway RabbitMQ and waits until it is running.
# Idempotent, like db-up.
#
# /var/lib/rabbitmq is a tmpfs. Nothing here is meant to outlive the test run,
# and on some Docker installations the image's data directory lands with
# permissions Erlang refuses ("Error when reading .erlang.cookie: eacces"),
# which crashes the node on boot. An in-memory data directory sidesteps that and
# matches what a throwaway broker is for.
mq-up:
	@if [ -z "$$($(DOCKER) ps -q -f name=^/$(TEST_MQ_CONTAINER)$$)" ]; then \
		if [ -n "$$($(DOCKER) ps -aq -f name=^/$(TEST_MQ_CONTAINER)$$)" ]; then \
			$(DOCKER) rm -f $(TEST_MQ_CONTAINER) >/dev/null; \
		fi; \
		echo "starting $(RABBITMQ_IMAGE) as $(TEST_MQ_CONTAINER)"; \
		$(DOCKER) run -d --name $(TEST_MQ_CONTAINER) \
			--tmpfs /var/lib/rabbitmq \
			-p $(TEST_MQ_PORT):5672 \
			$(RABBITMQ_IMAGE) >/dev/null; \
	else \
		echo "$(TEST_MQ_CONTAINER) already running"; \
	fi
	$(MAKE) mq-wait

# mq-wait blocks until RabbitMQ reports startup complete, by watching its log
# rather than probing it. RabbitMQ takes appreciably longer to boot than
# Postgres, hence the 60s ceiling.
#
# The obvious probe — `rabbitmq-diagnostics` inside the container — cannot be
# used here. Every diagnostics invocation starts its own Erlang node, and one
# started as root mid-boot writes /var/lib/rabbitmq/.erlang.cookie root-owned,
# after which the booting server cannot read its own cookie and dies with
# "eacces". The probe would be what broke the thing it was checking on. Reading
# the log costs nothing and cannot perturb the server.
mq-wait:
	@echo "waiting for RabbitMQ to accept connections..."
	@for i in $$(seq 1 60); do \
		if $(DOCKER) logs $(TEST_MQ_CONTAINER) 2>&1 | grep -q "Server startup complete"; then \
			echo "RabbitMQ is ready"; exit 0; \
		fi; \
		sleep 1; \
	done; \
	echo "RabbitMQ did not become ready in time" >&2; \
	$(DOCKER) logs --tail 20 $(TEST_MQ_CONTAINER) >&2; exit 1

mq-down:
	@$(DOCKER) rm -f $(TEST_MQ_CONTAINER) >/dev/null 2>&1 || true

vet: deps
	go vet ./...
	go vet -C contract ./...

lint: golangci-lint
	$(GOLANGCI_LINT) run ./...
	cd contract && $(GOLANGCI_LINT) run ./...

# lint-migrations runs Squawk over the migrations this branch adds or changes
# compared with origin/main, or over FILES (paths from the repository root).
# The migrations that predate the lint are never re-linted. It uses `squawk`
# from PATH when there is one and `npx squawk-cli` otherwise. The rules are
# under "Migrations" in CLAUDE.md; CI runs the same script.
lint-migrations:
	scripts/lint-migrations.sh $(FILES)

# test-lint-migrations checks the linter itself against the fixtures in
# scripts/testdata/lint-migrations/: pass_*.sql must pass, fail_*.sql must fail.
test-lint-migrations:
	scripts/lint-migrations.sh --self-test

# golangci-lint installs the linter unless GOBIN already holds
# $(GOLANGCI_LINT_VERSION), so a bump here reaches every checkout.
golangci-lint:
	@[ "$$($(GOLANGCI_LINT) version --short 2>/dev/null)" = "$(GOLANGCI_LINT_VERSION:v%=%)" ] || \
		GOBIN=$(GOBIN) go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_LINT_VERSION)

# vulncheck fails on a known vulnerability that this code actually calls, in
# either module. Not part of `dev-workflow`: it needs the network
# (vuln.go.dev). CI runs it in the check job.
#
# Standard-library findings are reported against the Go that GOTOOLCHAIN
# names: go.mod's version, as in CI, unless the environment sets GOTOOLCHAIN.
vulncheck: $(GOVULNCHECK)
	$(GOVULNCHECK) ./...
	cd contract && $(GOVULNCHECK) ./...

$(GOVULNCHECK):
	GOBIN=$(GOBIN) go install golang.org/x/vuln/cmd/govulncheck@$(GOVULNCHECK_VERSION)

# generate rewrites the Go types in internal/apispec from openapi.yaml. The
# flow for an API change is: edit the spec, run this, commit both.
generate: deps
	go generate ./$(APISPEC_DIR)

# generate-check fails when the committed types are not what the spec
# generates. It generates a fresh copy and compares the two files rather than
# asking git, so it gives the same answer on a dirty working tree as in CI.
generate-check: deps
	@mkdir -p $(BUILD_DIR)
	@cd $(APISPEC_DIR) && go tool oapi-codegen -config oapi-codegen.yaml -o $(abspath $(APISPEC_CHECK)) ../../$(OPENAPI_SPEC)
	@if ! diff -u $(APISPEC_GEN) $(APISPEC_CHECK); then \
		echo >&2; \
		echo "$(APISPEC_GEN) is out of date with $(OPENAPI_SPEC): run 'make generate' and commit the result." >&2; \
		exit 1; \
	fi
	@echo "$(APISPEC_GEN) matches $(OPENAPI_SPEC)"

# openapi-lint lints the spec with Redocly's recommended rules (redocly.yaml).
openapi-lint:
	REDOCLY_TELEMETRY=off npx --yes @redocly/cli@$(REDOCLY_CLI_VERSION) lint $(OPENAPI_SPEC)

tidy:
	go mod tidy
	go mod tidy -C contract

# check-contract diffs this copy of the two golden fixtures against the
# worker's copies in ../worker. The two services share no Go code by design;
# these files are the contract. A human remembering to copy a file from one
# tree to the other is not an invariant.
#
# It is a diff between two directories of the same checkout: no network, no
# token, and whatever branch is checked out is what gets compared, so a
# change to the contract lands on both sides in one pull request.
#
# Both diffs always run, so drift in the message does not hide drift in the
# worker-store envelope.
#
# Keep the fixtures at these internal/ paths as well as in contract/ — the
# worker's check-contract reads them from here.
WORKER_DIR ?= ../worker
WORKER_GOLDEN ?= $(WORKER_DIR)/internal/routing/testdata/message.golden.json
WORKER_STORE_GOLDEN ?= $(WORKER_DIR)/internal/store/testdata/worker-store.golden.json

check-contract:
	@failed=0; \
	diff -u "$(WORKER_GOLDEN)" internal/routing/testdata/message.golden.json || failed=1; \
	diff -u "$(WORKER_STORE_GOLDEN)" internal/handler/testdata/worker-store.golden.json || failed=1; \
	if [ $$failed -ne 0 ]; then \
		echo >&2; \
		echo "the API↔worker contract has drifted: '-' is the worker's copy, '+' is the API's." >&2; \
		echo "make the two fixtures identical and make the wire types on both sides agree with them." >&2; \
		exit 1; \
	fi; \
	echo "golden fixtures match $(WORKER_DIR)"

clean:
	rm -rf $(BUILD_DIR)

# migrations-sum appends each migration missing from
# internal/persistence/postgres/migrations/migrations.sum. It never rewrites a
# listed line, so `make test` keeps failing on an edit to a pinned migration.
.PHONY: migrations-sum
migrations-sum:
	go test ./internal/persistence/postgres -run '^TestMigrationsSum$$' -count=1 -args -append-migrations-sum
