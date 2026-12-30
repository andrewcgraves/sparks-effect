.PHONY: install test typecheck build run dev lint clean dev-workflow tour-fixture generate generate-check verify verify-up verify-down verify-crayoning

NODE_MODULES := node_modules/.install-stamp

OPENAPI_SPEC := ../api/openapi.yaml
API_TYPES := src/api/openapi.gen.ts
# Where generate-check writes its fresh copy, inside the ignored node_modules.
API_TYPES_CHECK := node_modules/.tmp/openapi.gen.ts

install: $(NODE_MODULES)

$(NODE_MODULES): package.json package-lock.json
	npm install
	@touch $(NODE_MODULES)

test: install
	npm run test

typecheck: install
	npm run typecheck

lint: install
	npm run lint

build: install
	npm run build

run: build
	npm run preview

# Long-running Vite dev server with hot module reloading for active
# development. Binds all interfaces so it is reachable outside the container.
dev: install
	npm run dev -- --host

# Non-interactive check an agent can run end-to-end: lint, typecheck, test, and
# build, without starting a long-running server.
dev-workflow: lint generate-check typecheck test build

# verify builds the site against the real API (started by ../api/scripts/verify.sh,
# behind the proxy that checks its answers against openapi.yaml), serves it with
# vite preview and drives it in Chromium: fails on an uncaught exception, a
# console error, a failed or 5xx API call, or a page whose content never
# appears. Screenshots land in node_modules/.tmp/verify/screenshots. Not in
# dev-workflow: it starts servers and needs Go for the API. See scripts/verify.sh.
verify: install
	scripts/verify.sh

# The same site and API, left running for scripts/explore.ts. verify-down stops
# them and fails if the API gave an answer openapi.yaml does not allow.
verify-up: install
	scripts/verify.sh up

verify-down:
	scripts/verify.sh down

# verify-crayoning drives the whole of custom crayoning in Chromium: trace real
# railways, save the route, build a line on it, plot its travel zone. Writes
# report.md, a screenshot per step and a film to node_modules/.tmp/verify-crayoning.
# Needs Go, a database and RabbitMQ (Docker gives it both). See
# scripts/verify-crayoning.sh.
verify-crayoning: install
	scripts/verify-crayoning.sh

# generate rewrites the site's API types from the API's OpenAPI spec. The flow
# for an API change is: edit the spec, run `make generate` at the root, commit
# the spec and both generated files.
generate: install
	npx openapi-typescript $(OPENAPI_SPEC) -o $(API_TYPES)

# generate-check fails when the committed types are not what the spec
# generates. Like the API's, it compares a fresh copy rather than asking git, so
# it gives the same answer on a dirty working tree as in CI.
generate-check: install
	@mkdir -p $(dir $(API_TYPES_CHECK))
	@npx openapi-typescript $(OPENAPI_SPEC) -o $(API_TYPES_CHECK) >/dev/null
	@if ! diff -u $(API_TYPES) $(API_TYPES_CHECK); then \
		echo >&2; \
		echo "$(API_TYPES) is out of date with $(OPENAPI_SPEC): run 'make generate' and commit the result." >&2; \
		exit 1; \
	fi
	@echo "$(API_TYPES) matches $(OPENAPI_SPEC)"

# Re-freezes the plot the How it works tour draws (src/fixtures/tourSample.json)
# from the production API. Needs network; run it when the network or the router
# changes what a plot looks like.
tour-fixture: install
	node scripts/snapshot-tour-fixture.ts

clean:
	rm -rf node_modules dist
