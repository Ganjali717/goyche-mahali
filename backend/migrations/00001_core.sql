-- +goose Up
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Ключ поиска: «Ağkilsə», «agkilse» и «AĞKİLSƏ» дают одну строку.
-- Та же логика в Go (domain.Norm) и в TypeScript (shared/norm.ts); совпадение проверяют тесты.
-- +goose StatementBegin
CREATE FUNCTION goyce_norm(s text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT btrim(regexp_replace(
    translate(lower(translate(s, 'İIƏĞÖÜŞÇ', 'iieğöüşç')), 'əığöüşç''’ʼ`"«»', 'eigousc'),
    '\s+', ' ', 'g'))
$$;
-- +goose StatementEnd

CREATE TYPE content_status AS ENUM ('draft', 'review', 'published', 'archived');
CREATE TYPE fact_status AS ENUM ('verified', 'yoxlanilir', 'disputed');

-- Служебные колонки одинаковы у всех материалов: на них опирается общий движок CMS.
CREATE TABLE rayon (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name_az text NOT NULL,
  center_now text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  sort int NOT NULL DEFAULT 0,
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE village (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  wikidata text UNIQUE,
  rayon_id bigint NOT NULL REFERENCES rayon(id),
  name_az text NOT NULL,
  name_current text NOT NULL DEFAULT '',
  aliases text[] NOT NULL DEFAULT '{}',
  lon double precision NOT NULL CHECK (lon BETWEEN 44 AND 47),
  lat double precision NOT NULL CHECK (lat BETWEEN 39 AND 42),
  elevation_m int CHECK (elevation_m BETWEEN 0 AND 5000),
  lake_distance_km double precision CHECK (lake_distance_km >= 0),
  scene text NOT NULL DEFAULT '', -- ключ 3D-куска в /3d/v/<scene>.*.bin
  description text NOT NULL DEFAULT '',
  resettled text NOT NULL DEFAULT '',
  wikipedia_az text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX village_rayon ON village(rayon_id);
CREATE INDEX village_name_trgm ON village USING gin (goyce_norm(name_az) gin_trgm_ops);

CREATE TABLE village_name (
  id bigserial PRIMARY KEY,
  village_id bigint NOT NULL REFERENCES village(id),
  name text NOT NULL,
  era text NOT NULL CHECK (era IN ('historical', 'soviet', 'current')),
  year_from int, year_to int,
  note text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CHECK (year_from IS NULL OR year_to IS NULL OR year_from <= year_to)
);
CREATE INDEX village_name_village ON village_name(village_id);
CREATE INDEX village_name_trgm2 ON village_name USING gin (goyce_norm(name) gin_trgm_ops);

CREATE TABLE source (
  id bigserial PRIMARY KEY,
  key text UNIQUE, -- у источников, созданных импортом
  kind text NOT NULL CHECK (kind IN ('book', 'archive', 'article', 'interview', 'site')),
  title text NOT NULL,
  author text NOT NULL DEFAULT '',
  year int,
  publisher text NOT NULL DEFAULT '',
  url text NOT NULL DEFAULT '',
  archive_ref text NOT NULL DEFAULT '',
  license text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

-- Связь любого факта с источником. field пуст, когда источник относится ко всему материалу.
-- claim хранит версию этого источника, если источники расходятся.
CREATE TABLE citation (
  id bigserial PRIMARY KEY,
  source_id bigint NOT NULL REFERENCES source(id),
  entity_type text NOT NULL,
  entity_id bigint NOT NULL,
  field text NOT NULL DEFAULT '',
  page text NOT NULL DEFAULT '',
  claim text NOT NULL DEFAULT '',
  created_by bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX citation_entity ON citation(entity_type, entity_id);
CREATE INDEX citation_source ON citation(source_id);

-- Перепись считает всех жителей. Национальность источник не даёт, поля для неё нет намеренно.
CREATE TABLE population (
  id bigserial PRIMARY KEY,
  village_id bigint NOT NULL REFERENCES village(id),
  year int NOT NULL CHECK (year BETWEEN 1500 AND 2100),
  total int NOT NULL CHECK (total >= 0),
  male int CHECK (male >= 0), female int CHECK (female >= 0), households int CHECK (households >= 0),
  source_id bigint REFERENCES source(id),
  page text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  imported boolean NOT NULL DEFAULT false,
  UNIQUE (village_id, year),
  CHECK (source_id IS NOT NULL OR fact_status = 'yoxlanilir')
);
-- Версия всей таблицы села: одна правка редактора меняет много строк сразу.
CREATE TABLE population_set (
  village_id bigint PRIMARY KEY REFERENCES village(id),
  status content_status NOT NULL DEFAULT 'published',
  version int NOT NULL DEFAULT 1,
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE family (
  id bigserial PRIMARY KEY,
  key text UNIQUE,
  slug text NOT NULL UNIQUE,
  name_az text NOT NULL,
  village_id bigint REFERENCES village(id),
  root_person_id bigint,
  description text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE person (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  wikidata text UNIQUE,
  name_az text NOT NULL,
  gender text NOT NULL DEFAULT '' CHECK (gender IN ('', 'm', 'f')),
  born_year int CHECK (born_year BETWEEN 1000 AND 2100),
  died_year int CHECK (died_year BETWEEN 1000 AND 2100),
  -- unknown на сайте защищён так же, как yes
  living text NOT NULL DEFAULT 'unknown' CHECK (living IN ('yes', 'no', 'unknown')),
  consent_by text NOT NULL DEFAULT '',
  consent_on date,
  occupation text NOT NULL DEFAULT '',
  village_id bigint REFERENCES village(id),
  family_id bigint REFERENCES family(id),
  biography text NOT NULL DEFAULT '',
  portrait_id bigint,
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CHECK (born_year IS NULL OR died_year IS NULL OR born_year <= died_year),
  CHECK (NOT (living = 'yes' AND died_year IS NOT NULL)),
  CHECK (consent_on IS NULL OR consent_by <> '')
);
ALTER TABLE family ADD FOREIGN KEY (root_person_id) REFERENCES person(id);
CREATE INDEX person_village ON person(village_id);
CREATE INDEX person_name_trgm ON person USING gin (goyce_norm(name_az) gin_trgm_ops);

-- parent: a родитель, b ребёнок. spouse: a и b супруги, меньший id всегда в a.
CREATE TABLE kinship (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('parent', 'spouse')),
  person_a bigint NOT NULL REFERENCES person(id),
  person_b bigint NOT NULL REFERENCES person(id),
  note text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CHECK (person_a <> person_b),
  CHECK (kind <> 'spouse' OR person_a < person_b),
  UNIQUE (kind, person_a, person_b)
);
CREATE INDEX kinship_b ON kinship(person_b);

-- Последний рубеж защиты от циклов: сервер проверяет раньше и отвечает понятнее,
-- но две одновременные правки поймает только база.
-- +goose StatementBegin
CREATE FUNCTION kinship_no_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> 'parent' OR NEW.status = 'archived' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('goyce.kinship'));
  IF EXISTS (
    WITH RECURSIVE up(id) AS (
      SELECT NEW.person_a
      UNION
      SELECT k.person_a FROM kinship k JOIN up ON k.person_b = up.id
      WHERE k.kind = 'parent' AND k.status <> 'archived' AND k.id <> NEW.id
    ) SELECT 1 FROM up WHERE id = NEW.person_b
  ) THEN
    RAISE EXCEPTION 'kinship cycle' USING ERRCODE = 'check_violation', CONSTRAINT = 'kinship_no_cycle';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER kinship_no_cycle BEFORE INSERT OR UPDATE ON kinship
  FOR EACH ROW EXECUTE FUNCTION kinship_no_cycle();

CREATE TABLE place (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('spring', 'mosque', 'cemetery', 'monument', 'other')),
  name_az text NOT NULL,
  village_id bigint REFERENCES village(id),
  lon double precision, lat double precision,
  description text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE event (
  id bigserial PRIMARY KEY,
  key text UNIQUE,
  title_az text NOT NULL,
  date_label text NOT NULL,
  year_from int NOT NULL, year_to int,
  body text NOT NULL DEFAULT '',
  featured boolean NOT NULL DEFAULT false, -- показывать на главной
  village_id bigint REFERENCES village(id),
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE document (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  title_az text NOT NULL,
  date_label text NOT NULL DEFAULT '',
  year int,
  body text NOT NULL DEFAULT '',
  village_id bigint REFERENCES village(id),
  media_id bigint,
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE TABLE article (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  section text NOT NULL CHECK (section IN ('customs', 'cuisine', 'craft', 'folklore', 'history', 'memory')),
  title_az text NOT NULL,
  summary text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  author_name text NOT NULL DEFAULT '',
  is_legend boolean NOT NULL DEFAULT false,   -- легенды помечаются отдельно от фактов
  is_verbatim boolean NOT NULL DEFAULT false, -- стихи, песни, воспоминания: машинный перевод запрещён
  village_id bigint REFERENCES village(id),
  person_id bigint REFERENCES person(id),
  cover_id bigint,
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX article_title_trgm ON article USING gin (goyce_norm(title_az) gin_trgm_ops);

CREATE TABLE dialect_word (
  id bigserial PRIMARY KEY,
  word text NOT NULL,
  meaning text NOT NULL,
  example text NOT NULL DEFAULT '',
  village_id bigint REFERENCES village(id),
  audio_id bigint,
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX dialect_word_trgm ON dialect_word USING gin (goyce_norm(word) gin_trgm_ops);

CREATE TABLE migration (
  id bigserial PRIMARY KEY,
  village_id bigint NOT NULL REFERENCES village(id),
  destination text NOT NULL,
  year int CHECK (year BETWEEN 1500 AND 2100),
  households int CHECK (households >= 0),
  note text NOT NULL DEFAULT '',
  status content_status NOT NULL DEFAULT 'draft',
  fact_status fact_status NOT NULL DEFAULT 'yoxlanilir',
  version int NOT NULL DEFAULT 1,
  created_by bigint, updated_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

-- Что записал последний импорт. Поле обновляется повторным импортом,
-- только если редактор его с тех пор не менял.
CREATE TABLE import_state (
  entity_type text NOT NULL,
  key text NOT NULL,
  entity_id bigint NOT NULL,
  snapshot jsonb NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, key)
);

-- +goose Down
DROP TABLE import_state, migration, dialect_word, article, document, event, place, kinship CASCADE;
DROP TABLE person, family, population_set, population, citation, source, village_name, village, rayon CASCADE;
DROP FUNCTION kinship_no_cycle;
DROP FUNCTION goyce_norm;
DROP TYPE fact_status;
DROP TYPE content_status;
