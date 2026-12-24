package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

// Q выполняет запросы: пул или транзакция.
type Q interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

var ErrNotFound = errors.New("не найдено")

type Store struct{ Pool *pgxpool.Pool }

// Tx выполняет f в транзакции: ошибка откатывает всё.
func (s *Store) Tx(ctx context.Context, f func(tx pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, s.Pool, f)
}

type Citation struct {
	SourceID    int64  `json:"source_id"`
	SourceTitle string `json:"source_title,omitempty"`
	Field       string `json:"field"`
	Page        string `json:"page"`
	Claim       string `json:"claim"`
}

// Snapshot: всё, что возвращается при откате к прошлой версии.
type Snapshot struct {
	Data      map[string]any `json:"data"`
	Status    domain.Status  `json:"status"`
	Fact      domain.Fact    `json:"fact,omitempty"`
	Citations []Citation     `json:"citations"`
}

type Item struct {
	ID          int64             `json:"id"`
	Title       string            `json:"title"`
	Data        map[string]any    `json:"data"`
	Status      domain.Status     `json:"status"`
	Fact        domain.Fact       `json:"fact,omitempty"`
	Version     int               `json:"version"`
	CreatedBy   *int64            `json:"created_by"`
	UpdatedBy   string            `json:"updated_by"`
	CreatedAt   time.Time         `json:"created_at"`
	UpdatedAt   time.Time         `json:"updated_at"`
	PublishedAt *time.Time        `json:"published_at"`
	Labels      map[string]string `json:"labels"` // поле-ссылка → заголовок
	Sources     int               `json:"sources"`
}

func columns(e domain.Entity, prefix string) string {
	out := make([]string, len(e.Fields))
	for i, f := range e.Fields {
		out[i] = prefix + f.Name
	}
	return strings.Join(out, ", ")
}

func itemSelect(e domain.Entity) string {
	fact, sources := "''", "0"
	if e.Fact {
		fact = "t.fact_status::text"
		sources = "(SELECT count(*) FROM citation c WHERE c.entity_type = '" + e.Name + "' AND c.entity_id = t.id)"
	}
	return fmt.Sprintf(`SELECT t.id, coalesce(%s, ''), (SELECT to_jsonb(x) FROM (SELECT %s) x), t.status::text, %s, t.version,
		t.created_by, coalesce((SELECT u.name FROM app_user u WHERE u.id = t.updated_by), ''), t.created_at, t.updated_at, t.published_at, %s
		FROM %s t`, e.Title, columns(e, "t."), fact, sources, e.Name)
}

func scanItem(row pgx.Row) (Item, error) {
	var it Item
	var raw []byte
	err := row.Scan(&it.ID, &it.Title, &raw, &it.Status, &it.Fact, &it.Version, &it.CreatedBy, &it.UpdatedBy, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.Sources)
	if errors.Is(err, pgx.ErrNoRows) {
		return it, ErrNotFound
	}
	if err != nil {
		return it, err
	}
	return it, json.Unmarshal(raw, &it.Data)
}

// GetItem читает материал. lock держит строку до конца транзакции.
func GetItem(ctx context.Context, q Q, e domain.Entity, id int64, lock bool) (Item, error) {
	sql := itemSelect(e) + " WHERE t.id = $1"
	if lock {
		sql += " FOR UPDATE OF t"
	}
	it, err := scanItem(q.QueryRow(ctx, sql, id))
	if err != nil {
		return it, err
	}
	items := []*Item{&it}
	err = fillLabels(ctx, q, e, items)
	return it, err
}

func refID(v any) int64 {
	switch n := v.(type) {
	case float64:
		return int64(n)
	case int64:
		return n
	}
	return 0
}

// Titles возвращает заголовки материалов по номерам.
func Titles(ctx context.Context, q Q, e domain.Entity, ids []int64) (map[int64]string, error) {
	out := map[int64]string{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := q.Query(ctx, fmt.Sprintf("SELECT t.id, coalesce(%s, '') FROM %s t WHERE t.id = ANY($1)", e.Title, e.Name), ids)
	if err != nil {
		return nil, err
	}
	var id int64
	var title string
	_, err = pgx.ForEachRow(rows, []any{&id, &title}, func() error { out[id] = title; return nil })
	return out, err
}

func fillLabels(ctx context.Context, q Q, e domain.Entity, items []*Item) error {
	need := map[string][]int64{}
	for _, it := range items {
		it.Labels = map[string]string{}
		for _, f := range e.Fields {
			if id := refID(it.Data[f.Name]); f.Kind == domain.Ref && id > 0 {
				need[f.Ref] = append(need[f.Ref], id)
			}
		}
	}
	titles := map[string]map[int64]string{}
	for name, ids := range need {
		target, _ := domain.FindEntity(name)
		var err error
		if titles[name], err = Titles(ctx, q, target, ids); err != nil {
			return err
		}
	}
	for _, it := range items {
		for _, f := range e.Fields {
			if f.Kind == domain.Ref {
				if title, ok := titles[f.Ref][refID(it.Data[f.Name])]; ok {
					it.Labels[f.Name] = title
				}
			}
		}
	}
	return nil
}

type ListParams struct {
	Q        string
	Status   string
	Fact     string
	Filters  map[string]string // поле → значение
	NoSource bool
	NoPeople bool // только сёла: без населения
	Mine     int64
	IDs      []int64
	Sort     string // «-updated_at»: по убыванию
	Page     int
	Per      int
}

func (p ListParams) where(e domain.Entity) (string, []any, error) {
	var cond []string
	var args []any
	arg := func(v any) string { args = append(args, v); return fmt.Sprintf("$%d", len(args)) }
	if key := domain.Norm(p.Q); key != "" {
		a := arg(key)
		cond = append(cond, fmt.Sprintf("(goyce_norm(%s) LIKE '%%' || replace(replace(%s, '%%', '\\%%'), '_', '\\_') || '%%' OR word_similarity(%s, goyce_norm(%s)) > 0.5)", e.Search, a, a, e.Search))
	}
	if p.Status != "" {
		if !domain.Status(p.Status).Valid() {
			return "", nil, domain.FieldErrors{"status": "not_an_option"}
		}
		cond = append(cond, "t.status = "+arg(p.Status)+"::content_status")
	} else {
		cond = append(cond, "t.status <> 'archived'")
	}
	if p.Fact != "" && e.Fact {
		if !domain.Fact(p.Fact).Valid() {
			return "", nil, domain.FieldErrors{"fact": "not_an_option"}
		}
		cond = append(cond, "t.fact_status = "+arg(p.Fact)+"::fact_status")
	}
	for name, v := range p.Filters {
		f, ok := e.Field(name)
		if !ok || !f.Filter {
			return "", nil, domain.FieldErrors{name: "unknown_field"}
		}
		if v == "none" {
			cond = append(cond, "t."+f.Name+" IS NULL")
			continue
		}
		cond = append(cond, "t."+f.Name+"::text = "+arg(v))
	}
	if p.NoSource && e.Fact {
		cond = append(cond, "NOT EXISTS (SELECT 1 FROM citation c WHERE c.entity_type = "+arg(e.Name)+" AND c.entity_id = t.id)")
	}
	if p.NoPeople && e.Name == "village" {
		cond = append(cond, "NOT EXISTS (SELECT 1 FROM population p WHERE p.village_id = t.id)")
	}
	if p.Mine > 0 {
		cond = append(cond, "t.created_by = "+arg(p.Mine))
	}
	if p.IDs != nil {
		cond = append(cond, "t.id = ANY("+arg(p.IDs)+")")
	}
	return " WHERE " + strings.Join(cond, " AND "), args, nil
}

func orderBy(e domain.Entity, sort string) string {
	dir := "ASC"
	name := sort
	if name == "" {
		name = e.Sort
	}
	if strings.HasPrefix(name, "-") {
		name, dir = name[1:], "DESC"
	}
	f, ok := e.Field(name)
	if !ok && !slices.Contains([]string{"id", "status", "version", "updated_at", "created_at"}, name) && (name != "fact_status" || !e.Fact) {
		return " ORDER BY t.id"
	}
	col := "t." + name
	if ok && f.Kind == domain.Text {
		col = "goyce_norm(" + col + ")"
	}
	return " ORDER BY " + col + " " + dir + " NULLS LAST, t.id"
}

func ListItems(ctx context.Context, q Q, e domain.Entity, p ListParams) ([]Item, int, error) {
	where, args, err := p.where(e)
	if err != nil {
		return nil, 0, err
	}
	var total int
	if err := q.QueryRow(ctx, "SELECT count(*) FROM "+e.Name+" t"+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	sql := itemSelect(e) + where + orderBy(e, p.Sort)
	if p.Per > 0 {
		sql += fmt.Sprintf(" LIMIT %d OFFSET %d", p.Per, max(0, p.Page-1)*p.Per)
	}
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, 0, err
	}
	items, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Item, error) { return scanItem(r) })
	if err != nil {
		return nil, 0, err
	}
	refs := make([]*Item, len(items))
	for i := range items {
		refs[i] = &items[i]
	}
	if items == nil {
		items = []Item{}
	}
	return items, total, fillLabels(ctx, q, e, refs)
}

// InsertItem создаёт материал версии 1. key заполняет служебную колонку импорта (wikidata или key).
func InsertItem(ctx context.Context, q Q, e domain.Entity, data map[string]any, status domain.Status, fact domain.Fact, actor domain.Actor, keyCol, key string) (int64, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return 0, err
	}
	var cols []string
	for _, f := range e.Fields {
		if _, ok := data[f.Name]; ok {
			cols = append(cols, f.Name)
		}
	}
	list := strings.Join(cols, ", ")
	extraCols, extraVals := "", ""
	args := []any{raw, string(status), nullID(actor.ID)}
	if e.Fact {
		args = append(args, string(fact))
		extraCols += ", fact_status"
		extraVals += fmt.Sprintf(", $%d::fact_status", len(args))
	}
	if keyCol == "wikidata" || keyCol == "key" {
		args = append(args, key)
		extraCols += ", " + keyCol
		extraVals += fmt.Sprintf(", $%d", len(args))
	}
	var id int64
	err = q.QueryRow(ctx, fmt.Sprintf(`INSERT INTO %s (%s, status, created_by, updated_by, published_at%s)
		SELECT %s, $2::content_status, $3::bigint, $3::bigint, CASE WHEN $2 = 'published' THEN now() END%s FROM jsonb_populate_record(NULL::%s, $1::jsonb)
		RETURNING id`, e.Name, list, extraCols, list, extraVals, e.Name), args...).Scan(&id)
	return id, err
}

// UpdateItem записывает поля из data и поднимает версию.
func UpdateItem(ctx context.Context, q Q, e domain.Entity, id int64, data map[string]any, status domain.Status, fact domain.Fact, actor domain.Actor) (int, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return 0, err
	}
	set := []string{"status = $3::content_status", "version = t.version + 1", "updated_by = $4::bigint", "updated_at = now()",
		"published_at = CASE WHEN $3 = 'published' THEN coalesce(t.published_at, now()) ELSE t.published_at END"}
	args := []any{id, raw, string(status), nullID(actor.ID)}
	for _, f := range e.Fields {
		if _, ok := data[f.Name]; ok {
			set = append(set, f.Name+" = r."+f.Name)
		}
	}
	if e.Fact {
		args = append(args, string(fact))
		set = append(set, fmt.Sprintf("fact_status = $%d::fact_status", len(args)))
	}
	var version int
	err = q.QueryRow(ctx, fmt.Sprintf("UPDATE %s t SET %s FROM jsonb_populate_record(NULL::%s, $2::jsonb) r WHERE t.id = $1 RETURNING t.version",
		e.Name, strings.Join(set, ", "), e.Name), args...).Scan(&version)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrNotFound
	}
	return version, err
}

func nullID(id int64) *int64 {
	if id == 0 {
		return nil
	}
	return &id
}

// FreeSlug подбирает свободный адрес: agkilse, agkilse-2, agkilse-3.
func FreeSlug(ctx context.Context, q Q, e domain.Entity, base string, exceptID int64) (string, error) {
	if base == "" {
		base = e.Name
	}
	for i := 1; i < 1000; i++ {
		slug := base
		if i > 1 {
			slug = fmt.Sprintf("%s-%d", base, i)
		}
		var taken bool
		if err := q.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM "+e.Name+" WHERE slug = $1 AND id <> $2)", slug, exceptID).Scan(&taken); err != nil {
			return "", err
		}
		if !taken {
			return slug, nil
		}
	}
	return "", errors.New("нет свободного адреса")
}

func Citations(ctx context.Context, q Q, entity string, id int64) ([]Citation, error) {
	rows, err := q.Query(ctx, `SELECT c.source_id, s.title, c.field, c.page, c.claim FROM citation c JOIN source s ON s.id = c.source_id
		WHERE c.entity_type = $1 AND c.entity_id = $2 ORDER BY c.id`, entity, id)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Citation])
	if out == nil {
		out = []Citation{}
	}
	return out, err
}

func ReplaceCitations(ctx context.Context, q Q, entity string, id int64, list []Citation, actor domain.Actor) error {
	if _, err := q.Exec(ctx, "DELETE FROM citation WHERE entity_type = $1 AND entity_id = $2", entity, id); err != nil {
		return err
	}
	for _, c := range list {
		if _, err := q.Exec(ctx, `INSERT INTO citation (source_id, entity_type, entity_id, field, page, claim, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			c.SourceID, entity, id, c.Field, c.Page, c.Claim, nullID(actor.ID)); err != nil {
			return err
		}
	}
	return nil
}

func SaveRevision(ctx context.Context, q Q, entity string, id int64, version int, action string, snap any, actor domain.Actor) error {
	raw, err := json.Marshal(snap)
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `INSERT INTO revision (entity_type, entity_id, version, action, snapshot, user_id, user_name) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		entity, id, version, action, raw, nullID(actor.ID), actor.Name)
	return err
}

type Revision struct {
	ID        int64           `json:"id"`
	Version   int             `json:"version"`
	Action    string          `json:"action"`
	UserName  string          `json:"user_name"`
	CreatedAt time.Time       `json:"created_at"`
	Snapshot  json.RawMessage `json:"snapshot,omitempty"`
}

func Revisions(ctx context.Context, q Q, entity string, id int64) ([]Revision, error) {
	rows, err := q.Query(ctx, `SELECT id, version, action, user_name, created_at, snapshot FROM revision WHERE entity_type = $1 AND entity_id = $2 ORDER BY version DESC LIMIT 200`, entity, id)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Revision])
	if out == nil {
		out = []Revision{}
	}
	return out, err
}

func GetRevision(ctx context.Context, q Q, entity string, id, revID int64) (Revision, error) {
	rows, err := q.Query(ctx, `SELECT id, version, action, user_name, created_at, snapshot FROM revision WHERE entity_type = $1 AND entity_id = $2 AND id = $3`, entity, id, revID)
	if err != nil {
		return Revision{}, err
	}
	rev, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Revision])
	if errors.Is(err, pgx.ErrNoRows) {
		return rev, ErrNotFound
	}
	return rev, err
}

func Audit(ctx context.Context, q Q, actor domain.Actor, action, entity string, id int64, title string, detail map[string]any) error {
	if detail == nil {
		detail = map[string]any{}
	}
	_, err := q.Exec(ctx, `INSERT INTO audit_log (user_id, user_name, action, entity_type, entity_id, title, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		nullID(actor.ID), actor.Name, action, entity, nullID(id), title, detail)
	return err
}
