-- +goose Up
-- migration: contract
-- The marker allows drops and renames only. An index built without
-- CONCURRENTLY on an existing table still fails.
CREATE INDEX services_note_idx ON services (note);

-- +goose Down
DROP INDEX services_note_idx;
