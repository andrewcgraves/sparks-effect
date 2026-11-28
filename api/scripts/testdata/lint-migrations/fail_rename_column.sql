-- +goose Up
-- A rename without the contract marker: the live API still reads the old name.
ALTER TABLE services RENAME COLUMN note TO notes;

-- +goose Down
ALTER TABLE services RENAME COLUMN notes TO note;
