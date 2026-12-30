-- +goose NO TRANSACTION
-- +goose Up
-- One account per WorkOS user (ADR-0006). NULLs are distinct, so any number of
-- accounts may be unclaimed.
--
-- CONCURRENTLY, and so NO TRANSACTION, for 00042's reason: the live API keeps
-- writing to users while this builds.
--
-- ## Re-running
--
-- IF NOT EXISTS, with 00042's caveat: a concurrent build that fails part way
-- leaves an INVALID index of this name, which has to be dropped by hand first.

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS users_workos_user_id_idx ON users (workos_user_id);

-- +goose Down
DROP INDEX CONCURRENTLY IF EXISTS users_workos_user_id_idx;
