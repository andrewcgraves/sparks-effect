-- +goose Up
-- An expand: old code ignores a new nullable column. The Down half drops it,
-- which the lint skips.
ALTER TABLE services ADD COLUMN note text;

-- +goose Down
ALTER TABLE services DROP COLUMN note;
