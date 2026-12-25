---
name: verify-api
description: Verify an API change against the real running API, not only its tests. Use after changing anything under api/ that a request reaches (a handler, a route, openapi.yaml, a migration, auth, config) and before calling the change done.
---

# Verify the API

`make dev-workflow` proves the tests pass. Verifying proves the built binary boots,
migrates, seeds and answers, and that every answer is one `openapi.yaml` allows:
the API runs behind `cmd/specproxy`, which checks each response it relays with the
same checker the server tests use. Options and modes are in the header of
`api/scripts/verify.sh`.

## Steps

1. **Get a database.** With Docker running, there is nothing to do. Without it
   (a cloud session), start the machine's own Postgres and point the script at it:

   ```bash
   pg_lsclusters    # note the version, then start it: pg_ctlcluster <version> main start
   su postgres -c "psql -c \"ALTER USER postgres PASSWORD 'postgres'\""
   su postgres -c "psql -c 'CREATE DATABASE sparks_verify'"
   export VERIFY_DATABASE_URL='postgres://postgres:postgres@localhost:5432/sparks_verify?sslmode=disable'
   ```

   With neither, the API runs on its read-only embedded store and every database
   route answers 503. That verifies only the curated reads, so say so in your report.

2. **Smoke.** `make -C api verify`. Done when it ends `smoke passed; every response matched openapi.yaml`.

3. **Exercise the change.** The smoke run covers the common surface, not your
   change. Bring the API up and hit what you changed through the proxy, signed in
   where the route needs it:

   ```bash
   make -C api verify-up
   TOKEN=$(api/scripts/verify.sh token)
   curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:18081/api/...
   make -C api verify-down
   ```

   Cover each status the change can produce (the success, the validation 400, the
   404, the 401 or 403), not only the happy path. Done when every request you made
   answered what you expected and `verify-down` reports no spec violations.

## Reading a failure

- `FAIL ... -> 500`: the reason is in `api/bin/verify/api.log`.
- A spec violation names the operation and the field. Either the handler or
  `openapi.yaml` is wrong. A spec fix goes through `make generate` at the root, per
  `api/CLAUDE.md`.
- `verify-up` refusing a busy port means an earlier run is still up:
  `make -C api verify-down`.

## What this does not cover

The isochrone routes answer 503 here: there is no broker or routing worker, so a
change to the queue path needs `make -C api itest`. Writes persist in a
`VERIFY_DATABASE_URL` database between runs; drop and recreate it for a clean slate.
