-- +goose Up
-- Which WorkOS user an account belongs to, and which WorkOS session a session
-- came from (ADR-0006).
--
-- People sign in on WorkOS's hosted page. users.workos_user_id is what later
-- sign-ins match on, so an address changed in WorkOS keeps its account. NULL
-- means nobody has claimed the account through WorkOS yet: the first sign-in
-- with its verified email, or cmd/workos-import, fills it.
--
-- sessions.workos_session_id is the WorkOS session to end when this one is
-- signed out. NULL for a session that came from a password.
--
-- Both are nullable with no default: the API this replaces writes neither and
-- keeps serving during the deploy. The unique index is 00044, which cannot
-- share a transaction with this.
--
-- ## Re-running
--
-- ADD COLUMN IF NOT EXISTS for 00018's reason: a re-run against a database
-- that already has the column must not fail on "already exists".

ALTER TABLE users ADD COLUMN IF NOT EXISTS workos_user_id text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS workos_session_id text;

-- +goose Down
ALTER TABLE sessions DROP COLUMN IF EXISTS workos_session_id;
ALTER TABLE users DROP COLUMN IF EXISTS workos_user_id;
