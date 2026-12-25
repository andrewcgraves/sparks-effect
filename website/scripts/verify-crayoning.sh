#!/usr/bin/env bash
# Runs custom crayoning end to end in Chromium (scripts/verify-crayoning.ts):
# trace real railways, save the route, build a line on it and plot its travel
# zone. `make verify-crayoning` runs it.
#
# It starts everything it needs and stops it again: a RabbitMQ container, the
# API from `../api/scripts/verify.sh up` (behind the proxy that checks every
# response against openapi.yaml), the routing worker, and the site. The site is
# Vite's dev server rather than a build, because the script finds places on the
# map through MapLibre's module, which a bundle does not expose. The build is
# still made, to check what ends up in which chunk.
#
# The worker answers with synthetic travel zones, not Valhalla's. The database
# is chosen the way ../api/scripts/verify.sh chooses it; one is required.
#
#   VERIFY_AMQP_URL    a RabbitMQ to use instead of a container
#   VERIFY_OUT         where the report, screenshots and film go
#                      (default node_modules/.tmp/verify-crayoning)
#   VERIFY_CHROMIUM    a Chromium to use instead of Playwright's own

set -euo pipefail

SITE_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ROOT=$(cd "$SITE_DIR/.." && pwd)
API_VERIFY=$ROOT/api/scripts/verify.sh
STATE=$SITE_DIR/node_modules/.tmp/verify-crayoning-state
OUT=${VERIFY_OUT:-$SITE_DIR/node_modules/.tmp/verify-crayoning}
SITE_PORT=${VERIFY_SITE_PORT:-14173}
SITE=http://localhost:$SITE_PORT
API=http://127.0.0.1:${VERIFY_PORT:-18081}
MQ_CONTAINER=sparks-effect-verify-mq
MQ_PORT=${VERIFY_MQ_PORT:-15672}
DOCKER=${DOCKER:-docker}

say() { printf 'verify-crayoning: %s\n' "$*"; }
die() { printf 'verify-crayoning: %s\n' "$*" >&2; exit 1; }
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

started_api=0 started_mq=0 worker_pid="" site_pid=""
cleanup() {
	local status=0
	[ -n "$site_pid" ] && kill "$site_pid" 2>/dev/null || true
	[ -n "$worker_pid" ] && kill "$worker_pid" 2>/dev/null || true
	# Down fails when the proxy saw a response the spec does not allow.
	if [ "$started_api" -eq 1 ]; then "$API_VERIFY" down || status=1; fi
	if [ "$started_mq" -eq 1 ]; then "$DOCKER" rm -f "$MQ_CONTAINER" >/dev/null 2>&1 || true; fi
	return "$status"
}
trap 'cleanup >/dev/null 2>&1 || true' EXIT

port_busy "$SITE_PORT" && die "port $SITE_PORT is in use; set VERIFY_SITE_PORT"
mkdir -p "$STATE" "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.webm "$OUT/report.md" "$STATE"/*.log

if [ -n "${VERIFY_AMQP_URL:-}" ]; then
	export AMQP_URL=$VERIFY_AMQP_URL
else
	"$DOCKER" info >/dev/null 2>&1 || die "needs Docker for RabbitMQ, or VERIFY_AMQP_URL"
	port_busy "$MQ_PORT" && die "port $MQ_PORT is in use; set VERIFY_MQ_PORT"
	say "starting rabbitmq:4-alpine as $MQ_CONTAINER on port $MQ_PORT"
	"$DOCKER" rm -f "$MQ_CONTAINER" >/dev/null 2>&1 || true
	"$DOCKER" run -d --name "$MQ_CONTAINER" -p "$MQ_PORT:5672" rabbitmq:4-alpine >/dev/null
	started_mq=1
	for _ in $(seq 1 90); do
		"$DOCKER" logs "$MQ_CONTAINER" 2>&1 | grep "Server startup complete" >/dev/null && break
		sleep 1
	done
	"$DOCKER" logs "$MQ_CONTAINER" 2>&1 | grep "Server startup complete" >/dev/null || die "RabbitMQ did not become ready in time"
	export AMQP_URL=amqp://guest:guest@localhost:$MQ_PORT/
fi

export WORKER_TOKEN=${WORKER_TOKEN:-verify-worker-token}
# Set first, so an API that fails half way up is still taken down.
started_api=1
"$API_VERIFY" up

say "starting the routing worker (synthetic travel zones)"
(cd "$ROOT/worker" && go build -o "$STATE/worker" ./cmd/worker)
(cd "$STATE" && API_URL=$API VALHALLA_SYNTHETIC=true METRICS_ADDR=:${VERIFY_METRICS_PORT:-19090} exec ./worker >worker.log 2>&1) &
worker_pid=$!

say "building the site, to check its chunks"
(cd "$SITE_DIR" && VITE_API_BASE_URL=$API node_modules/.bin/vite build --outDir "$STATE/dist" --emptyOutDir --logLevel error)

say "serving the site at $SITE"
(cd "$SITE_DIR" && VITE_API_BASE_URL=$API exec node_modules/.bin/vite --host localhost --port "$SITE_PORT" --strictPort >"$STATE/site.log" 2>&1) &
site_pid=$!
for _ in $(seq 1 80); do
	curl -sf -o /dev/null "$SITE/" && break
	sleep 0.25
done
curl -sf -o /dev/null "$SITE/" || { cat "$STATE/site.log" >&2; die "the site did not come up"; }
kill -0 "$worker_pid" 2>/dev/null || { cat "$STATE/worker.log" >&2; die "the worker did not stay up"; }

# The admin ../api/scripts/verify.sh provisions.
export VERIFY_EMAIL=verify@example.test VERIFY_PASSWORD=verify-local-only-password
status=0
(cd "$SITE_DIR" && node scripts/verify-crayoning.ts --site "$SITE" --api "$API" --dist "$STATE/dist" --out "$OUT") || status=1

trap - EXIT
cleanup || status=1
[ "$status" -eq 0 ] || die "FAILED; logs in $STATE and api/bin/verify"
say "passed; report and screenshots in $OUT"
