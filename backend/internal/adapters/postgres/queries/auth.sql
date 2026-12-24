-- name: UserByEmail :one
SELECT * FROM app_user WHERE lower(email) = lower(sqlc.arg(email));

-- name: UserByID :one
SELECT * FROM app_user WHERE id = $1;

-- name: LockUser :one
SELECT * FROM app_user WHERE id = $1 FOR UPDATE;

-- name: Users :many
SELECT u.id, u.email, u.name, u.role, u.active, u.lang, u.created_at, u.last_login_at,
  (u.password_hash <> '')::boolean AS has_password, (u.totp_confirmed_at IS NOT NULL)::boolean AS has_totp,
  (SELECT count(*) FROM session s WHERE s.user_id = u.id AND s.stage = 'full' AND s.revoked_at IS NULL AND s.expires_at > now()) AS sessions
FROM app_user u ORDER BY u.active DESC, u.name;

-- name: CreateUser :one
INSERT INTO app_user (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id;

-- name: UpdateUser :exec
UPDATE app_user SET name = $2, role = $3, active = $4 WHERE id = $1;

-- name: SetLang :exec
UPDATE app_user SET lang = $2 WHERE id = $1;

-- name: SetPassword :exec
UPDATE app_user SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1;

-- name: LoginFailed :exec
-- После пяти ошибок подряд вход закрыт на 15 минут.
UPDATE app_user SET failed_logins = CASE WHEN failed_logins >= 4 THEN 0 ELSE failed_logins + 1 END,
  locked_until = CASE WHEN failed_logins >= 4 THEN now() + interval '15 minutes' ELSE locked_until END
WHERE id = $1;

-- name: LoginSucceeded :exec
UPDATE app_user SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1;

-- name: SetTOTPSecret :exec
UPDATE app_user SET totp_secret = $2, totp_confirmed_at = NULL, totp_last_step = 0 WHERE id = $1;

-- name: ConfirmTOTP :exec
UPDATE app_user SET totp_confirmed_at = now(), totp_last_step = $2 WHERE id = $1;

-- name: UseTOTPStep :execrows
-- Код принимается один раз: шаг должен быть новее последнего принятого.
UPDATE app_user SET totp_last_step = sqlc.arg(step) WHERE id = $1 AND totp_last_step < sqlc.arg(step);

-- name: ResetTOTP :exec
UPDATE app_user SET totp_secret = NULL, totp_confirmed_at = NULL, totp_last_step = 0 WHERE id = $1;

-- name: DeleteRecoveryCodes :exec
DELETE FROM recovery_code WHERE user_id = $1;

-- name: AddRecoveryCode :exec
INSERT INTO recovery_code (user_id, code_hash) VALUES ($1, $2);

-- name: UseRecoveryCode :execrows
UPDATE recovery_code SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL;

-- name: RecoveryCodesLeft :one
SELECT count(*) FROM recovery_code WHERE user_id = $1 AND used_at IS NULL;

-- name: CreateInvite :exec
INSERT INTO invite (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '3 days');

-- name: CancelInvites :exec
UPDATE invite SET used_at = now() WHERE user_id = $1 AND used_at IS NULL;

-- name: UseInvite :one
UPDATE invite SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id;

-- name: CreateSession :one
INSERT INTO session (token_hash, user_id, stage, csrf, user_agent, ip, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id;

-- name: SessionByToken :one
SELECT s.id, s.user_id, s.stage, s.csrf, s.last_seen_at, u.email, u.name, u.role, u.lang, (u.totp_confirmed_at IS NOT NULL)::boolean AS has_totp
FROM session s JOIN app_user u ON u.id = s.user_id
WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.active
  AND s.last_seen_at > now() - interval '12 hours';

-- name: TouchSession :exec
UPDATE session SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '1 minute';

-- name: UserSessions :many
SELECT id, user_agent, ip, created_at, last_seen_at FROM session
WHERE user_id = $1 AND stage = 'full' AND revoked_at IS NULL AND expires_at > now() AND last_seen_at > now() - interval '12 hours'
ORDER BY last_seen_at DESC;

-- name: RevokeSession :execrows
UPDATE session SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL;

-- name: RevokeUserSessions :exec
UPDATE session SET revoked_at = now() WHERE user_id = $1 AND id <> sqlc.arg(except_id) AND revoked_at IS NULL;

-- name: PurgeSessions :exec
DELETE FROM session WHERE expires_at < now() - interval '30 days';

-- name: AuditPage :many
SELECT id, at, user_name, action, entity_type, entity_id, title, detail FROM audit_log
WHERE (sqlc.arg(user_id)::bigint = 0 OR user_id = sqlc.arg(user_id)) AND (sqlc.arg(entity_type)::text = '' OR entity_type = sqlc.arg(entity_type))
  AND (sqlc.arg(action)::text = '' OR action = sqlc.arg(action)) AND (sqlc.arg(before)::bigint = 0 OR id < sqlc.arg(before))
ORDER BY id DESC LIMIT 100;
