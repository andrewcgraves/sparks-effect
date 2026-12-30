#!/usr/bin/env bash
# Boots the API for real and checks it over HTTP, behind cmd/specproxy so that
# every response is also checked against openapi.yaml. `make verify` runs the
# whole thing; the subcommands let an agent poke at a change in between:
#
#   scripts/verify.sh            up, smoke, down; fails on any failed check or spec violation
#   scripts/verify.sh up         build and start the API, its database and the proxy
#   scripts/verify.sh smoke      run the smoke checks against what `up` started
#   scripts/verify.sh token      print a bearer token for the bootstrap admin
#   scripts/verify.sh down       stop everything; fails if the proxy saw a spec violation
#
# The database, in order of preference:
#   VERIFY_DATABASE_URL   a Postgres on this machine you are happy to have
#                         migrated, seeded and given an admin account
#   Docker                a throwaway postgres:16 container, fresh on every `up`
#   neither               the read-only embedded store; the database routes
#                         answer 503 and their checks are skipped
#
# Any other variable the API reads (BOARDING_WAIT_POLICY, AMQP_URL, ...) passes
# through from the caller's environment. The API runs from the state directory,
# so a .env in api/ is not picked up.

set -euo pipefail

API_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
STATE=$API_DIR/bin/verify
API_PORT=${VERIFY_API_PORT:-18080}
PROXY_PORT=${VERIFY_PORT:-18081}
BASE=http://127.0.0.1:$PROXY_PORT
DB_PORT=${VERIFY_DB_PORT:-15432}
# Named after its port, so a run in another checkout never removes this one's.
DB_CONTAINER=sparks-effect-verify-db-$DB_PORT
DOCKER=${DOCKER:-docker}

# Local-only credentials for a throwaway database. `up` refuses a database
# that is not on this machine, so they never reach a real one.
ADMIN_EMAIL=verify@example.test
ADMIN_PASSWORD=verify-local-only-password

say() { printf 'verify: %s\n' "$*"; }
die() { printf 'verify: %s\n' "$*" >&2; exit 1; }

need() {
	for tool in "$@"; do
		command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed"
	done
}

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

wait_for() {
	local url=$1 seconds=$2
	for _ in $(seq 1 $((seconds * 4))); do
		curl -sf -o /dev/null "$url" && return 0
		sleep 0.25
	done
	return 1
}

is_local_url() {
	local hostpart=${1#*://}
	hostpart=${hostpart#*@}
	hostpart=${hostpart%%/*}
	hostpart=${hostpart%%\?*}
	case "$hostpart" in
		localhost | localhost:* | 127.0.0.1 | 127.0.0.1:* | \[::1\] | \[::1\]:*) return 0 ;;
		*) return 1 ;;
	esac
}

start_database() {
	if [ -n "${VERIFY_DATABASE_URL:-}" ]; then
		is_local_url "$VERIFY_DATABASE_URL" ||
			die "VERIFY_DATABASE_URL must be a database on this machine: up provisions an admin with a known password"
		echo "$VERIFY_DATABASE_URL" >"$STATE/database_url"
		say "database: VERIFY_DATABASE_URL"
		return
	fi
	if command -v "$DOCKER" >/dev/null 2>&1 && "$DOCKER" info >/dev/null 2>&1; then
		port_busy "$DB_PORT" && die "port $DB_PORT is in use; set VERIFY_DB_PORT"
		"$DOCKER" rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true
		say "database: starting postgres:16 as $DB_CONTAINER on port $DB_PORT"
		# Written first: a run that cannot bind its port still leaves a container.
		echo "$DB_CONTAINER" >"$STATE/docker"
		"$DOCKER" run -d --name "$DB_CONTAINER" -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=sparks_effect_verify \
			-p "$DB_PORT:5432" postgres:16 >/dev/null
		# Over TCP: while the image sets the database up it runs a server that
		# answers only on the socket, then restarts it.
		for _ in $(seq 1 60); do
			if "$DOCKER" exec "$DB_CONTAINER" pg_isready -h 127.0.0.1 -U postgres -d sparks_effect_verify >/dev/null 2>&1; then
				echo "postgres://postgres:postgres@localhost:$DB_PORT/sparks_effect_verify?sslmode=disable" >"$STATE/database_url"
				return
			fi
			sleep 0.5
		done
		die "Postgres did not become ready in time"
	fi
	say "database: none (no VERIFY_DATABASE_URL and no reachable Docker); the database routes answer 503 and their checks are skipped"
	: >"$STATE/database_url"
}

cmd_up() {
	need go curl jq
	[ -f "$STATE/api.pid" ] && die "already up (run 'scripts/verify.sh down' first)"
	port_busy "$API_PORT" && die "port $API_PORT is in use; set VERIFY_API_PORT"
	port_busy "$PROXY_PORT" && die "port $PROXY_PORT is in use; set VERIFY_PORT"
	mkdir -p "$STATE"
	rm -f "$STATE"/*.log "$STATE/violations"
	trap 'cmd_down >/dev/null 2>&1 || true' EXIT

	say "building the API and specproxy"
	(cd "$API_DIR" && go build -o "$STATE/sparks-effect-api" ./cmd/api && go build -o "$STATE/specproxy" ./cmd/specproxy)

	start_database
	local database_url
	database_url=$(cat "$STATE/database_url")

	# The per-IP limits would trip on a handful of scripted logins; a caller
	# verifying a rate-limit change sets its own values, which win.
	(
		cd "$STATE"
		export PORT=$API_PORT
		export DATABASE_URL=$database_url
		export BOOTSTRAP_ADMIN_EMAIL=$ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD=$ADMIN_PASSWORD
		export WORKER_TOKEN=${WORKER_TOKEN:-verify-worker-token}
		export ALLOW_LOCALHOST_CORS=true TRUSTED_PROXY_COUNT=0
		export RATE_LIMIT_LOGIN_PER_MIN=${RATE_LIMIT_LOGIN_PER_MIN:-0}
		export RATE_LIMIT_COMPILE_PER_MIN=${RATE_LIMIT_COMPILE_PER_MIN:-0}
		export RATE_LIMIT_ISOCHRONE_PER_MIN=${RATE_LIMIT_ISOCHRONE_PER_MIN:-0}
		export RATE_LIMIT_SNAP_STOPS_PER_MIN=${RATE_LIMIT_SNAP_STOPS_PER_MIN:-0}
		nohup ./sparks-effect-api >api.log 2>&1 &
		echo $! >api.pid
		nohup ./specproxy -listen "127.0.0.1:$PROXY_PORT" -upstream "http://127.0.0.1:$API_PORT" \
			-spec "$API_DIR/openapi.yaml" -violations violations >proxy.log 2>&1 &
		echo $! >proxy.pid
	)

	if ! wait_for "$BASE/healthz" 60; then
		tail -n 30 "$STATE/api.log" >&2 || true
		die "the API did not come up; its log is $STATE/api.log"
	fi
	trap - EXIT
	say "up"
	cat <<EOF

  API, spec-checked:  $BASE   (every response is checked against openapi.yaml)
  API, direct:        http://127.0.0.1:$API_PORT
  Admin:              $ADMIN_EMAIL / $ADMIN_PASSWORD
  Bearer token:       TOKEN=\$(scripts/verify.sh token)
  Logs:               $STATE/api.log, $STATE/proxy.log
  Stop:               scripts/verify.sh down   (fails if the proxy saw a spec violation)

EOF
}

cmd_token() {
	curl -sf -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
		-d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}" | jq -er .token
}

FAILED=0
check() {
	local want=$1 method=$2 path=$3
	shift 3
	local got
	got=$(curl -s -o "$STATE/last-body" -w '%{http_code}' -X "$method" "$@" "$BASE$path")
	if [ "$got" = "$want" ]; then
		printf '  ok    %s %s -> %s\n' "$method" "$path" "$got"
	else
		printf '  FAIL  %s %s -> %s, want %s: %s\n' "$method" "$path" "$got" "$want" "$(head -c 300 "$STATE/last-body")"
		FAILED=1
	fi
}

cmd_smoke() {
	need curl jq
	[ -f "$STATE/api.pid" ] || die "not up (run 'scripts/verify.sh up')"
	FAILED=0

	say "smoke: probes and curated scenarios"
	check 200 GET /healthz
	check 200 GET /readyz
	check 200 GET /api/scenarios
	local slugs
	slugs=$(jq -r '.[].slug' "$STATE/last-body")
	[ -n "$slugs" ] || { echo "  FAIL  GET /api/scenarios listed no scenarios"; FAILED=1; }
	for slug in $slugs; do
		for suffix in "" /routes /services /stations /travel-times; do
			check 200 GET "/api/scenarios/$slug$suffix"
		done
	done
	check 404 GET /api/scenarios/no-such-scenario

	if [ -z "$(cat "$STATE/database_url")" ]; then
		say "smoke: no database, skipping the database routes"
	else
		local first
		first=$(echo "$slugs" | head -n1)
		say "smoke: database routes"
		check 200 GET "/api/scenarios/$first/graph"
		check 200 GET "/api/scenarios/$first/prerendered-isochrones"
		check 200 GET /api/routes
		check 200 GET /api/published-services
		check 401 GET /api/auth/me
		check 401 GET /api/internal/worker

		say "smoke: signed in"
		local token
		token=$(cmd_token) || { echo "  FAIL  could not log in as $ADMIN_EMAIL"; FAILED=1; token=""; }
		if [ -n "$token" ]; then
			local auth=(-H "Authorization: Bearer $token")
			check 200 GET /api/auth/me "${auth[@]}"
			check 200 GET /api/me/scenarios "${auth[@]}"
			check 200 GET /api/me/services "${auth[@]}"
			check 200 GET /api/me/routes "${auth[@]}"
			check 202 POST "/api/scenarios/$first/compile" "${auth[@]}"
			local job status=""
			job=$(jq -r .id "$STATE/last-body")
			for _ in $(seq 1 120); do
				status=$(curl -s "${auth[@]}" "$BASE/api/jobs/$job" | jq -r .status)
				case "$status" in succeeded | failed) break ;; esac
				sleep 0.25
			done
			if [ "$status" = succeeded ]; then
				printf '  ok    compile job %s succeeded\n' "$job"
			else
				printf '  FAIL  compile job %s ended %s, want succeeded\n' "$job" "${status:-unknown}"
				FAILED=1
			fi
			check 204 POST /api/auth/logout "${auth[@]}"
			check 401 GET /api/auth/me "${auth[@]}"
		fi
	fi

	if [ -s "$STATE/violations" ]; then
		echo "  FAIL  responses the spec does not allow (also in $STATE/violations):"
		sed 's/^/        /' "$STATE/violations"
		FAILED=1
	fi
	if [ "$FAILED" -ne 0 ]; then
		say "smoke FAILED"
		return 1
	fi
	say "smoke passed; every response matched openapi.yaml"
}

stop_pid() {
	local file=$STATE/$1.pid
	[ -f "$file" ] || return 0
	kill "$(cat "$file")" 2>/dev/null || true
	rm -f "$file"
}

cmd_down() {
	stop_pid proxy
	stop_pid api
	if [ -f "$STATE/docker" ]; then
		"$DOCKER" rm -f "$(cat "$STATE/docker")" >/dev/null 2>&1 || true
		rm -f "$STATE/docker"
	fi
	if [ -s "$STATE/violations" ]; then
		say "down; the proxy saw responses the spec does not allow:"
		sed 's/^/  /' "$STATE/violations" >&2
		return 1
	fi
	say "down; the proxy saw no spec violations"
}

cmd_all() {
	cmd_up
	trap 'cmd_down >/dev/null 2>&1 || true' EXIT
	local status=0
	cmd_smoke || status=$?
	trap - EXIT
	# smoke has already listed any violations; down only needs to say so.
	cmd_down 2>/dev/null || status=1
	return "$status"
}

case "${1:-all}" in
	all) cmd_all ;;
	up) cmd_up ;;
	smoke) cmd_smoke ;;
	token) cmd_token ;;
	down) cmd_down ;;
	*) die "unknown command '$1' (all, up, smoke, token, down)" ;;
esac
