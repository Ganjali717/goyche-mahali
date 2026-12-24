-- name: Translations :many
SELECT * FROM translation WHERE entity_type = $1 AND entity_id = $2;

-- name: SaveTranslation :exec
INSERT INTO translation (entity_type, entity_id, field, lang, value, is_machine, status, source_hash, updated_by)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (entity_type, entity_id, field, lang) DO UPDATE SET value = excluded.value, is_machine = excluded.is_machine, status = excluded.status,
  source_hash = excluded.source_hash, updated_by = excluded.updated_by, updated_at = now(), pending = NULL, pending_machine = false;

-- name: SavePending :exec
UPDATE translation SET pending = $5, pending_machine = $6, updated_by = $7, updated_at = now()
WHERE entity_type = $1 AND entity_id = $2 AND field = $3 AND lang = $4;

-- name: DeleteTranslation :exec
DELETE FROM translation WHERE entity_type = $1 AND entity_id = $2 AND field = $3 AND lang = $4;

-- name: Menu :many
SELECT place, label_az, label_ru, label_en, href, visible FROM menu_item ORDER BY place DESC, sort, id;

-- name: ClearMenu :exec
DELETE FROM menu_item;

-- name: AddMenuItem :exec
INSERT INTO menu_item (place, label_az, label_ru, label_en, href, sort, visible) VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: Texts :many
SELECT * FROM ui_text ORDER BY key, lang;

-- name: SetText :exec
INSERT INTO ui_text (key, lang, value) VALUES ($1, $2, $3) ON CONFLICT (key, lang) DO UPDATE SET value = excluded.value;

-- name: DeleteText :exec
DELETE FROM ui_text WHERE key = $1 AND lang = $2;

-- name: Settings :many
SELECT key, value FROM setting ORDER BY key;

-- name: SetSetting :exec
INSERT INTO setting (key, value, updated_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = now();

-- name: Redirects :many
SELECT * FROM redirect ORDER BY from_path;

-- name: AddRedirect :one
INSERT INTO redirect (from_path, to_path, permanent) VALUES ($1, $2, $3) ON CONFLICT (from_path) DO UPDATE SET to_path = excluded.to_path, permanent = excluded.permanent RETURNING id;

-- name: DeleteRedirect :execrows
DELETE FROM redirect WHERE id = $1;

-- name: RedirectTarget :one
SELECT to_path FROM redirect WHERE from_path = $1;
