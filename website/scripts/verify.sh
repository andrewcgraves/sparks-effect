#!/usr/bin/env bash
# Builds the site against a real API, serves it with `vite preview` and drives
# it in Chromium (scripts/verify.ts). `make verify` runs it.
#
# The API is the one `../api/scripts/verify.sh up` starts: the real binary with
# its database, behind the proxy that checks every response against
# openapi.yaml. So this also fails when a page's own API calls get an answer the
# spec does not allow. Set VERIFY_API_URL to use an API that is already running
# instead (for example after `make -C ../api verify-up`); it is left running,
# and `make -C ../api verify-down` reports what its proxy saw.
#
# PAGES and SIGNED_IN_PAGES add pages to visit; see scripts/verify.ts.

set -euo pipefail

SITE_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
API_VERIFY=$SITE_DIR/../api/scripts/verify.sh
STATE=$SITE_DIR/node_modules/.tmp/verify
SITE_PORT=${VERIFY_SITE_PORT:-14173}
SITE=http://localhost:$SITE_PORT

say() { printf 'verify: %s\n' "$*"; }
die() { printf 'verify: %s\n' "$*" >&2; exit 1; }

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

started_api=0
preview_pid=""
cleanup() {
	[ -n "$preview_pid" ] && kill "$preview_pid" 2>/dev/null || true
	if [ "$started_api" -eq 1 ]; then
		# Down fails when the proxy saw a response the spec does not allow.
		"$API_VERIFY" down || return 1
	fi
}

port_busy "$SITE_PORT" && die "port $SITE_PORT is in use; set VERIFY_SITE_PORT"
mkdir -p "$STATE"
rm -rf "$STATE/dist" "$STATE/screenshots"

if [ -n "${VERIFY_API_URL:-}" ]; then
	API=$VERIFY_API_URL
	say "using the API at $API"
else
	"$API_VERIFY" up
	started_api=1
	API=http://127.0.0.1:${VERIFY_PORT:-18081}
fi
# The admin ../api/scripts/verify.sh provisions. Against another API, set the
# account to sign in with, or VERIFY_EMAIL= to skip the signed-in pages.
export VERIFY_EMAIL=${VERIFY_EMAIL-verify@example.test}
export VERIFY_PASSWORD=${VERIFY_PASSWORD-verify-local-only-password}
trap 'cleanup >/dev/null 2>&1 || true' EXIT

say "building the site against $API"
(cd "$SITE_DIR" && VITE_API_BASE_URL=$API node_modules/.bin/vite build --outDir "$STATE/dist" --emptyOutDir --logLevel warn)

say "serving it at $SITE"
(cd "$SITE_DIR" && exec node_modules/.bin/vite preview --outDir "$STATE/dist" --host localhost --port "$SITE_PORT" --strictPort >"$STATE/preview.log" 2>&1) &
preview_pid=$!
for _ in $(seq 1 60); do
	curl -sf -o /dev/null "$SITE/" && break
	sleep 0.25
done
curl -sf -o /dev/null "$SITE/" || { cat "$STATE/preview.log" >&2; die "vite preview did not come up"; }

status=0
(cd "$SITE_DIR" && node scripts/verify.ts --site "$SITE" --api "$API" --out "$STATE/screenshots") || status=1

trap - EXIT
cleanup || status=1
[ "$status" -eq 0 ] || die "FAILED"
say "passed"
