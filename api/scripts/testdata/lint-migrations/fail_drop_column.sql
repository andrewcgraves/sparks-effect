-- +goose Up
-- A drop without the contract marker.
ALTER TABLE services DROP COLUMN note;

-- +goose Down
ALTER TABLE services ADD COLUMN note text;
