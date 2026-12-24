-- name: CreateUpload :one
INSERT INTO upload (user_id, file_name, size_bytes, part_size) VALUES ($1, $2, $3, $4) RETURNING id;

-- name: GetUpload :one
SELECT * FROM upload WHERE id = $1 AND user_id = $2 AND media_id IS NULL;

-- name: UploadPartDone :exec
UPDATE upload SET parts = array_append(array_remove(parts, sqlc.arg(part)::int), sqlc.arg(part)::int) WHERE id = $1;

-- name: FinishUpload :execrows
UPDATE upload SET media_id = $2 WHERE id = $1 AND media_id IS NULL;

-- name: StaleUploads :many
SELECT id, size_bytes, part_size FROM upload WHERE media_id IS NULL AND created_at < now() - interval '2 days' LIMIT 50;

-- name: DeleteUpload :exec
DELETE FROM upload WHERE id = $1;

-- name: SetMediaFile :exec
UPDATE media SET file_name = $2, mime = $3, size_bytes = $4, sha256 = $5, width = $6, height = $7, master_key = $8, scan = $9 WHERE id = $1;

-- name: MediaFile :one
SELECT id, status, rights, scan, master_key, file_name, mime FROM media WHERE id = $1;

-- name: MediaByHash :many
SELECT id, title_az FROM media WHERE sha256 = $1 AND status <> 'archived' LIMIT 5;

-- name: AddVariant :exec
INSERT INTO media_variant (media_id, name, key, mime, width, height, size_bytes) VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: Variants :many
SELECT * FROM media_variant WHERE media_id = $1 ORDER BY width NULLS LAST;

-- name: VariantsOf :many
SELECT * FROM media_variant WHERE media_id = ANY(sqlc.arg(ids)::bigint[]) ORDER BY media_id, width NULLS LAST;

-- name: MarkPublic :exec
UPDATE media_variant SET is_public = $2 WHERE media_id = $1;

-- name: PublicVariant :one
-- Права проверяются при каждой выдаче файла, а не только в списках.
SELECT x.mime, m.file_name FROM media_variant x JOIN media m ON m.id = x.media_id
WHERE x.key = $1 AND x.is_public AND m.rights = 'open' AND m.status = 'published' AND m.scan <> 'infected';

-- name: VariantByKey :one
SELECT x.mime, m.file_name FROM media_variant x JOIN media m ON m.id = x.media_id WHERE x.key = $1;

-- name: MediaOutOfSync :many
SELECT DISTINCT m.id FROM media m JOIN media_variant x ON x.media_id = m.id
WHERE x.is_public <> (m.rights = 'open' AND m.status = 'published') LIMIT 100;

-- name: MediaUsage :many
SELECT 'person' AS entity, id, name_az AS title FROM person WHERE portrait_id = sqlc.arg(id)::bigint
UNION ALL SELECT 'document', id, title_az FROM document WHERE media_id = sqlc.arg(id)::bigint
UNION ALL SELECT 'article', id, title_az FROM article WHERE cover_id = sqlc.arg(id)::bigint
UNION ALL SELECT 'dialect_word', id, word FROM dialect_word WHERE audio_id = sqlc.arg(id)::bigint;

-- name: CreateSubmission :one
INSERT INTO submission (kind, sender_name, contact, village_text, village_id, body, lang, consent, file_name, file_key, file_mime, file_size, scan)
VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10, $11, $12) RETURNING id;

-- name: FindVillage :one
SELECT v.id FROM village v WHERE v.status = 'published' AND (goyce_norm(v.name_az) = goyce_norm(sqlc.arg(name)::text) OR goyce_norm(v.name_current) = goyce_norm(sqlc.arg(name)::text))
ORDER BY v.id LIMIT 1;

-- name: Submissions :many
SELECT s.id, s.kind, s.sender_name, s.village_text, s.body, s.file_name, s.scan, s.state, s.created_at, s.handled_at,
  coalesce(u.name, '')::text AS handled_by_name, coalesce(v.name_az, '')::text AS village
FROM submission s LEFT JOIN app_user u ON u.id = s.handled_by LEFT JOIN village v ON v.id = s.village_id
WHERE (sqlc.arg(state)::text = '' OR s.state = sqlc.arg(state)) AND (sqlc.arg(kind)::text = '' OR s.kind = sqlc.arg(kind))
ORDER BY CASE WHEN s.state IN ('new', 'in_work') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 200;

-- name: SubmissionCounts :many
SELECT state, count(*) FROM submission GROUP BY state;

-- name: GetSubmission :one
SELECT sqlc.embed(s), coalesce(u.name, '')::text AS handled_by_name, coalesce(v.name_az, '')::text AS village
FROM submission s LEFT JOIN app_user u ON u.id = s.handled_by LEFT JOIN village v ON v.id = s.village_id WHERE s.id = $1;

-- name: LockSubmission :one
SELECT * FROM submission WHERE id = $1 FOR UPDATE;

-- name: HandleSubmission :exec
UPDATE submission SET state = $2, moderator_note = $3, rights_checked = $4, result_type = $5, result_id = $6, handled_by = $7, handled_at = now() WHERE id = $1;

-- name: PendingScans :many
SELECT id, file_key FROM submission WHERE scan = 'pending' AND file_key <> '' ORDER BY id LIMIT 20;

-- name: SetSubmissionScan :exec
UPDATE submission SET scan = $2 WHERE id = $1;
