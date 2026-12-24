-- +goose Up
-- Правка уже опубликованного перевода ждёт здесь, а на сайте остаётся прежний текст.
ALTER TABLE translation ADD COLUMN pending text, ADD COLUMN pending_machine boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE translation DROP COLUMN pending, DROP COLUMN pending_machine;
