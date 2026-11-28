-- +goose Up
-- migration: contract
-- The same drop, marked as a contract.
ALTER TABLE services DROP COLUMN note;

-- +goose Down
ALTER TABLE services ADD COLUMN note text;
