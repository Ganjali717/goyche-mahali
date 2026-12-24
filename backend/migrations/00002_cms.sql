-- +goose Up
CREATE TABLE app_user (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'author', 'moderator', 'translator')),
  password_hash text NOT NULL DEFAULT '', -- пусто, пока приглашение не принято
  totp_secret bytea,                      -- AES-GCM, ключ TOTP_KEY
  totp_confirmed_at timestamptz,
  totp_last_step bigint NOT NULL DEFAULT 0, -- один код нельзя использовать дважды
  active boolean NOT NULL DEFAULT true,
  lang text NOT NULL DEFAULT 'az' CHECK (lang IN ('az', 'ru', 'en')),
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE UNIQUE INDEX app_user_email ON app_user(lower(email));
CREATE UNIQUE INDEX app_user_one_owner ON app_user(role) WHERE role = 'owner';

CREATE TABLE recovery_code (
  user_id bigint NOT NULL REFERENCES app_user(id),
  code_hash bytea NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE invite (
  token_hash bytea PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES app_user(id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE session (
  id bigserial PRIMARY KEY,
  token_hash bytea NOT NULL UNIQUE,
  user_id bigint NOT NULL REFERENCES app_user(id),
  stage text NOT NULL CHECK (stage IN ('password', 'full')),
  csrf text NOT NULL,
  user_agent text NOT NULL DEFAULT '',
  ip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX session_by_user ON session(user_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id bigint REFERENCES app_user(id),
  user_name text NOT NULL DEFAULT '',
  action text NOT NULL,
  entity_type text NOT NULL DEFAULT '',
  entity_id bigint,
  title text NOT NULL DEFAULT '',
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_at ON audit_log(at DESC);
CREATE INDEX audit_entity ON audit_log(entity_type, entity_id);
-- Журнал только пополняется.
-- +goose StatementBegin
CREATE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
-- +goose StatementEnd
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

CREATE TABLE revision (
  id bigserial PRIMARY KEY,
  entity_type text NOT NULL,
  entity_id bigint NOT NULL,
  version int NOT NULL,
  action text NOT NULL,
  snapshot jsonb NOT NULL,
  user_id bigint, user_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity_type, entity_id, version)
);

-- Автосохранение: черновик формы одного пользователя. entity_id = 0 у нового материала.
CREATE TABLE draft (
  user_id bigint NOT NULL REFERENCES app_user(id),
  entity_type text NOT NULL,
  entity_id bigint NOT NULL DEFAULT 0,
  base_version int NOT NULL DEFAULT 0,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, entity_type, entity_id)
);

-- Кто сейчас держит материал открытым.
CREATE TABLE presence (
  user_id bigint NOT NULL REFERENCES app_user(id),
  entity_type text NOT NULL,
  entity_id bigint NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, entity_type, entity_id)
);

CREATE TABLE media (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('photo', 'audio', 'video', 'document')),
  title_az text NOT NULL,
  description text NOT NULL DEFAULT '',
  youtube_id text NOT NULL DEFAULT '',
  year int, date_label text NOT NULL DEFAULT '',
  then_now text NOT NULL DEFAULT '' CHECK (then_now IN ('', 'then', 'now')),
  village_id bigint REFERENCES village(id),
  person_id bigint REFERENCES person(id),
  owner_name text NOT NULL DEFAULT '',
  -- публичная копия бывает только у open
  rights text NOT NULL DEFAULT 'unknown' CHECK (rights IN ('open', 'closed', 'unknown')),
  license text NOT NULL DEFAULT '',
  file_name text NOT NULL DEFAULT '',
  mime text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL DEFAULT 0,
  sha256 text NOT NULL DEFAULT '',
  width int, height int, duration_s int,
  master_key text NOT NULL DEFAULT '',
  scan text NOT NULL DEFAULT 'pending' CHECK (scan IN ('pending', 'clean', 'infected', 'skipped')),
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX media_village ON media(village_id);
CREATE INDEX media_person ON media(person_id);

CREATE TABLE media_variant (
  media_id bigint NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  name text NOT NULL, -- w480, w1200, w2000, original
  key text NOT NULL,
  mime text NOT NULL,
  width int, height int,
  size_bytes bigint NOT NULL,
  is_public boolean NOT NULL DEFAULT false,
  PRIMARY KEY (media_id, name)
);

ALTER TABLE person ADD FOREIGN KEY (portrait_id) REFERENCES media(id);
ALTER TABLE document ADD FOREIGN KEY (media_id) REFERENCES media(id);
ALTER TABLE article ADD FOREIGN KEY (cover_id) REFERENCES media(id);
ALTER TABLE dialect_word ADD FOREIGN KEY (audio_id) REFERENCES media(id);

CREATE TABLE upload (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id bigint NOT NULL REFERENCES app_user(id),
  file_name text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  part_size int NOT NULL,
  parts int[] NOT NULL DEFAULT '{}',
  media_id bigint REFERENCES media(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE submission (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('memory', 'photo', 'document', 'person', 'family')),
  sender_name text NOT NULL DEFAULT '',
  contact text NOT NULL DEFAULT '', -- виден только тем, кто разбирает заявки
  village_text text NOT NULL DEFAULT '',
  village_id bigint REFERENCES village(id),
  body text NOT NULL DEFAULT '',
  lang text NOT NULL DEFAULT 'az',
  consent boolean NOT NULL CHECK (consent),
  file_name text NOT NULL DEFAULT '',
  file_key text NOT NULL DEFAULT '',
  file_mime text NOT NULL DEFAULT '',
  file_size bigint NOT NULL DEFAULT 0,
  scan text NOT NULL DEFAULT 'skipped' CHECK (scan IN ('pending', 'clean', 'infected', 'skipped')),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'in_work', 'accepted', 'rejected')),
  rights_checked boolean NOT NULL DEFAULT false,
  moderator_note text NOT NULL DEFAULT '',
  result_type text NOT NULL DEFAULT '',
  result_id bigint,
  handled_by bigint REFERENCES app_user(id),
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX submission_state ON submission(state, created_at);

CREATE TABLE translation (
  entity_type text NOT NULL,
  entity_id bigint NOT NULL,
  field text NOT NULL,
  lang text NOT NULL CHECK (lang IN ('ru', 'en')),
  value text NOT NULL,
  is_machine boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  source_hash text NOT NULL DEFAULT '', -- md5 азербайджанского текста; не совпал, значит перевод устарел
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id, field, lang),
  -- машинный черновик нельзя опубликовать, пока человек его не принял
  CHECK (NOT (is_machine AND status = 'published'))
);

CREATE TABLE page (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  title_az text NOT NULL,
  summary text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE menu_item (
  id bigserial PRIMARY KEY,
  place text NOT NULL CHECK (place IN ('header', 'footer')),
  label_az text NOT NULL, label_ru text NOT NULL DEFAULT '', label_en text NOT NULL DEFAULT '',
  href text NOT NULL,
  sort int NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true
);

CREATE TABLE ui_text (
  key text NOT NULL,
  lang text NOT NULL CHECK (lang IN ('az', 'ru', 'en')),
  value text NOT NULL,
  PRIMARY KEY (key, lang)
);

CREATE TABLE setting (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE redirect (
  id bigserial PRIMARY KEY,
  from_path text NOT NULL UNIQUE CHECK (from_path LIKE '/%'),
  to_path text NOT NULL,
  permanent boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO menu_item (place, label_az, label_ru, label_en, href, sort) VALUES
  ('header', 'Rayonlar və kəndlər', 'Районы и сёла', 'Districts and villages', '/#kendler', 1),
  ('header', 'Göl', 'Озеро', 'The lake', '/#gol', 2),
  ('header', 'İnsanlar', 'Люди', 'People', '/insanlar', 3),
  ('header', 'Nəsillər', 'Роды', 'Families', '/nesiller', 4),
  ('header', 'Tarix', 'История', 'History', '/tarix', 5),
  ('header', 'Mədəniyyət', 'Культура', 'Culture', '/medeniyyet', 6),
  ('header', 'Mediateka', 'Медиатека', 'Media library', '/mediateka', 7),
  ('header', 'Xatirələr', 'Воспоминания', 'Memories', '/xatire', 8);

-- +goose Down
DROP TABLE redirect, setting, ui_text, menu_item, page, translation, submission, upload, media_variant CASCADE;
DROP TABLE media, presence, draft, revision, audit_log, session, invite, recovery_code, app_user CASCADE;
DROP FUNCTION audit_append_only;
