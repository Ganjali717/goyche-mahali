-- name: GetDraft :one
SELECT base_version, data, updated_at FROM draft WHERE user_id = $1 AND entity_type = $2 AND entity_id = $3;

-- name: PutDraft :exec
INSERT INTO draft (user_id, entity_type, entity_id, base_version, data) VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE SET base_version = excluded.base_version, data = excluded.data, updated_at = now();

-- name: DeleteDraft :exec
DELETE FROM draft WHERE user_id = $1 AND entity_type = $2 AND entity_id = $3;

-- name: MyDrafts :many
SELECT entity_type, entity_id, updated_at FROM draft WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 20;

-- name: Seen :exec
INSERT INTO presence (user_id, entity_type, entity_id) VALUES ($1, $2, $3)
ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE SET seen_at = now();

-- name: AlsoHere :many
SELECT u.name, p.seen_at FROM presence p JOIN app_user u ON u.id = p.user_id
WHERE p.entity_type = $1 AND p.entity_id = $2 AND p.user_id <> $3 AND p.seen_at > now() - interval '45 seconds' ORDER BY p.seen_at;

-- name: ForgetPresence :exec
DELETE FROM presence WHERE seen_at < now() - interval '1 day';

-- name: RecentChanges :many
SELECT id, at, user_name, action, entity_type, entity_id, title FROM audit_log
WHERE entity_type NOT IN ('', 'user', 'submission', 'setting') ORDER BY id DESC LIMIT 12;

-- name: Gaps :one
SELECT
  (SELECT count(*) FROM village v WHERE v.status <> 'archived' AND NOT EXISTS (SELECT 1 FROM population p WHERE p.village_id = v.id)) AS villages_without_population,
  (SELECT count(*) FROM village v WHERE v.status <> 'archived' AND v.description = '') AS villages_without_history,
  (SELECT count(*) FROM person p WHERE p.status <> 'archived' AND NOT EXISTS (SELECT 1 FROM citation c WHERE c.entity_type = 'person' AND c.entity_id = p.id)) AS people_without_source,
  (SELECT count(*) FROM person p WHERE p.status <> 'archived' AND p.fact_status = 'yoxlanilir') AS people_unreviewed,
  (SELECT count(*) FROM village v WHERE v.status <> 'archived' AND v.fact_status = 'yoxlanilir') AS villages_unreviewed,
  (SELECT count(*) FROM media m WHERE m.status <> 'archived' AND m.rights = 'unknown') AS media_without_rights;

-- name: SourceUsage :many
SELECT entity_type, entity_id, field, page FROM citation WHERE source_id = $1 ORDER BY entity_type, entity_id LIMIT 500;

-- name: SourcePopulation :many
SELECT DISTINCT village_id FROM population WHERE source_id = $1 ORDER BY village_id LIMIT 500;
