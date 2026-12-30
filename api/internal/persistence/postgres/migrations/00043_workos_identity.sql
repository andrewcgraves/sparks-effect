-- +goose NO TRANSACTION
-- +goose Up
-- Which WorkOS user an account belongs to, and which WorkOS session a session
-- came from (ADR-0006).
--
-- People sign in on WorkOS's hosted page. users.workos_user_id is what later
-- sign-ins match on, so an address changed in WorkOS keeps its account. NULL
-- means nobody has claimed the account through WorkOS yet: the first sign-in
-- with its verified email, or cmd/workos-import, fills it. The index allows one
-- account per WorkOS user; NULLs are distinct, so any number may be unclaimed.
--
-- sessions.workos_session_id is the WorkOS session that signing out everywhere
-- leaves to the browser, which ends it itself. NULL for a session that came
-- from a password.
--
-- Both columns are nullable with no default: the API this replaces writes
-- neither and keeps serving during the deploy.
--
-- ## Why NO TRANSACTION
--
-- Each ALTER takes ACCESS EXCLUSIVE on its table. In one transaction the first
-- lock is held while the second is asked for, and the live API's session
-- lookup, which every signed-in request makes, reads both tables. The two then
-- wait on each other, and Postgres kills the migration or the requests. On
-- their own, neither statement holds one lock while waiting for another. The
-- index is CONCURRENTLY for 00042's reason, and could not be in a transaction.
--
-- ## Re-running
--
-- A run can stop between statements, so each is IF NOT EXISTS, with 00042's
-- caveat: a concurrent build that fails part way leaves an INVALID index of
-- this name, which has to be dropped by hand first.

ALTER TABLE users ADD COLUMN IF NOT EXISTS workos_user_id text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS workos_session_id text;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS users_workos_user_id_idx ON users (workos_user_id);

-- +goose Down
DROP INDEX CONCURRENTLY IF EXISTS users_workos_user_id_idx;
ALTER TABLE sessions DROP COLUMN IF EXISTS workos_session_id;
ALTER TABLE users DROP COLUMN IF EXISTS workos_user_id;
