// Package app: сценарии платформы. PostgreSQL закреплён планом, поэтому сценарии зовут его напрямую;
// интерфейсами закрыто то, у чего есть локальная замена: хранилище, антивирус, капча, почта.
package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/microcosm-cc/bluemonday"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

var ErrForbidden = errors.New("нет права на это действие")

// ConflictError: пока редактор правил, материал сохранил кто-то ещё.
type ConflictError struct {
	Version int
	By      string
}

func (e *ConflictError) Error() string {
	return "материал изменил кто-то ещё: " + e.By
}

var htmlPolicy = func() *bluemonday.Policy {
	p := bluemonday.NewPolicy()
	p.AllowElements("p", "br", "h2", "h3", "strong", "em", "ul", "ol", "li", "blockquote", "hr")
	p.AllowAttrs("href").OnElements("a")
	p.AllowRelativeURLs(true)
	p.AllowURLSchemes("https", "http", "mailto")
	p.RequireNoFollowOnFullyQualifiedLinks(true)
	return p
}()

// Sanitize оставляет в тексте только простое оформление.
func Sanitize(s string) string {
	s = htmlPolicy.Sanitize(s)
	if strings.TrimSpace(strings.NewReplacer("<p>", "", "</p>", "", "<br>", "", "<br/>", "").Replace(s)) == "" {
		return ""
	}
	return s
}

type Content struct {
	Store *postgres.Store
	// AfterChange вызывается после записи: медиатека открывает и закрывает публичные копии.
	AfterChange map[string]func(ctx context.Context, id int64) error
}

type SaveInput struct {
	Version   int                 `json:"version"`
	Data      map[string]any      `json:"data"`
	Fact      domain.Fact         `json:"fact"`
	Citations []postgres.Citation `json:"citations"`
}

func writePerm(e domain.Entity) domain.Perm {
	if e.Write != "" {
		return e.Write
	}
	return domain.PermContentWrite
}

func owns(actor domain.Actor, it postgres.Item) bool {
	return it.CreatedBy != nil && *it.CreatedBy == actor.ID
}

func mayEdit(actor domain.Actor, e domain.Entity, it postgres.Item) bool {
	return actor.Role.Can(writePerm(e)) && domain.CanEdit(actor.Role, owns(actor, it), it.Status)
}

// MayEdit нужен CMS, чтобы не показывать форму, которую сервер всё равно не примет.
func (c *Content) MayEdit(actor domain.Actor, e domain.Entity, it postgres.Item) bool {
	return mayEdit(actor, e, it)
}

func (c *Content) Create(ctx context.Context, actor domain.Actor, e domain.Entity, in SaveInput) (postgres.Item, error) {
	var it postgres.Item
	err := c.Store.Tx(ctx, func(tx pgx.Tx) error {
		var err error
		it, err = c.CreateTx(ctx, tx, actor, e, in, domain.StatusDraft)
		return err
	})
	if err != nil {
		return it, explain(err)
	}
	return it, c.after(ctx, e, it.ID)
}

// CreateTx создаёт материал внутри чужой транзакции: народный архив, дерево.
func (c *Content) CreateTx(ctx context.Context, tx pgx.Tx, actor domain.Actor, e domain.Entity, in SaveInput, status domain.Status) (postgres.Item, error) {
	if !actor.Role.Can(writePerm(e)) && (!actor.Role.Can(domain.PermSubmissions) || status == domain.StatusPublished) {
		return postgres.Item{}, ErrForbidden
	}
	if status == domain.StatusPublished && !actor.Role.Can(domain.PermContentPublish) {
		return postgres.Item{}, ErrForbidden
	}
	data, cites, err := c.prepare(ctx, tx, e, 0, in)
	if err != nil {
		return postgres.Item{}, err
	}
	id, err := postgres.InsertItem(ctx, tx, e, data, status, domain.SettleFact(in.Fact, len(cites)), actor, "", "")
	if err != nil {
		return postgres.Item{}, err
	}
	if err := postgres.ReplaceCitations(ctx, tx, e.Name, id, cites, actor); err != nil {
		return postgres.Item{}, err
	}
	return c.record(ctx, tx, actor, e, id, "create")
}

func (c *Content) prepare(ctx context.Context, tx pgx.Tx, e domain.Entity, id int64, in SaveInput) (map[string]any, []postgres.Citation, error) {
	data, err := e.Clean(in.Data, Sanitize)
	if err != nil {
		return nil, nil, err
	}
	if e.Slug != "" {
		slug, _ := data["slug"].(string)
		title, _ := data[e.Slug].(string)
		want := slug
		if want == "" {
			want = domain.Slug(title)
		}
		free, err := postgres.FreeSlug(ctx, tx, e, want, id)
		if err != nil {
			return nil, nil, err
		}
		if slug != "" && free != slug {
			return nil, nil, domain.FieldErrors{"slug": "slug_taken"}
		}
		data["slug"] = free
	}
	if e.Name == "kinship" && data["kind"] == "parent" {
		var parent, child *int
		err := tx.QueryRow(ctx, "SELECT (SELECT born_year FROM person WHERE id = $1), (SELECT born_year FROM person WHERE id = $2)", data["person_a"], data["person_b"]).Scan(&parent, &child)
		if err != nil {
			return nil, nil, err
		}
		if parent != nil && child != nil && domain.YearsConflict(*parent, *child) != nil {
			return nil, nil, domain.FieldErrors{"person_b": "born_before_parent"}
		}
	}
	var cites []postgres.Citation
	if e.Fact {
		for _, ct := range in.Citations {
			if _, ok := e.Field(ct.Field); ct.Field != "" && !ok {
				return nil, nil, domain.FieldErrors{"citations": "unknown_field"}
			}
			ct.Page, ct.Claim = strings.TrimSpace(ct.Page), strings.TrimSpace(ct.Claim)
			if len(ct.Page) > 200 || len(ct.Claim) > 2000 {
				return nil, nil, domain.FieldErrors{"citations": "too_long"}
			}
			cites = append(cites, ct)
		}
	}
	return data, cites, nil
}

// record записывает версию и строку журнала для только что изменённого материала.
func (c *Content) record(ctx context.Context, tx pgx.Tx, actor domain.Actor, e domain.Entity, id int64, action string) (postgres.Item, error) {
	it, err := postgres.GetItem(ctx, tx, e, id, false)
	if err != nil {
		return it, err
	}
	cites, err := postgres.Citations(ctx, tx, e.Name, id)
	if err != nil {
		return it, err
	}
	snap := postgres.Snapshot{Data: it.Data, Status: it.Status, Fact: it.Fact, Citations: cites}
	if err := postgres.SaveRevision(ctx, tx, e.Name, id, it.Version, action, snap, actor); err != nil {
		return it, err
	}
	return it, postgres.Audit(ctx, tx, actor, action, e.Name, id, it.Title, map[string]any{"version": it.Version, "status": it.Status})
}

func (c *Content) Save(ctx context.Context, actor domain.Actor, e domain.Entity, id int64, in SaveInput) (postgres.Item, error) {
	return c.change(ctx, actor, e, id, in.Version, "update", func(tx pgx.Tx, old postgres.Item) (map[string]any, []postgres.Citation, domain.Status, domain.Fact, error) {
		data, cites, err := c.prepare(ctx, tx, e, id, in)
		return data, cites, old.Status, in.Fact, err
	})
}

// Restore возвращает содержание прошлой версии. Статус остаётся нынешним: откат текста не снимает материал с сайта.
func (c *Content) Restore(ctx context.Context, actor domain.Actor, e domain.Entity, id, revID int64, version int) (postgres.Item, error) {
	return c.change(ctx, actor, e, id, version, "restore", func(tx pgx.Tx, old postgres.Item) (map[string]any, []postgres.Citation, domain.Status, domain.Fact, error) {
		rev, err := postgres.GetRevision(ctx, tx, e.Name, id, revID)
		if err != nil {
			return nil, nil, "", "", err
		}
		var snap postgres.Snapshot
		if err := json.Unmarshal(rev.Snapshot, &snap); err != nil {
			return nil, nil, "", "", err
		}
		data := map[string]any{}
		for _, f := range e.Fields { // поля, которых в прошлой версии ещё не было, остаются как есть
			if v, ok := snap.Data[f.Name]; ok {
				data[f.Name] = v
			}
		}
		if e.Slug != "" { // адрес мог занять другой материал
			slug, _ := data["slug"].(string)
			if data["slug"], err = postgres.FreeSlug(ctx, tx, e, slug, id); err != nil {
				return nil, nil, "", "", err
			}
		}
		status := old.Status
		if status == domain.StatusArchived {
			status = domain.StatusDraft
		}
		return data, snap.Citations, status, snap.Fact, nil
	})
}

func (c *Content) SetStatus(ctx context.Context, actor domain.Actor, e domain.Entity, id int64, version int, to domain.Status) (postgres.Item, error) {
	return c.change(ctx, actor, e, id, version, string(to), c.toStatus(ctx, actor, e, id, to))
}

func (c *Content) toStatus(ctx context.Context, actor domain.Actor, e domain.Entity, id int64, to domain.Status) changeFunc {
	return func(tx pgx.Tx, old postgres.Item) (map[string]any, []postgres.Citation, domain.Status, domain.Fact, error) {
		if !domain.CheckTransition(actor.Role, owns(actor, old), old.Status, to) {
			return nil, nil, "", "", ErrForbidden
		}
		cites, err := postgres.Citations(ctx, tx, e.Name, id)
		return map[string]any{}, cites, to, old.Fact, err
	}
}

// publishSources: сайт показывает только опубликованные источники. Источник заявки ждёт проверки вместе
// с материалом, поэтому и выходит вместе с ним. Архивный источник редактор убрал сам, его не трогаем.
func (c *Content) publishSources(ctx context.Context, tx pgx.Tx, actor domain.Actor, cites []postgres.Citation) error {
	e, _ := domain.FindEntity("source")
	for _, ct := range cites {
		src, err := postgres.GetItem(ctx, tx, e, ct.SourceID, true)
		if err != nil {
			return err
		}
		if src.Status == domain.StatusDraft || src.Status == domain.StatusReview {
			if _, err := c.changeTx(ctx, tx, actor, e, src.ID, src.Version, "published", c.toStatus(ctx, actor, e, src.ID, domain.StatusPublished)); err != nil {
				return err
			}
		}
	}
	return nil
}

type changeFunc func(tx pgx.Tx, old postgres.Item) (map[string]any, []postgres.Citation, domain.Status, domain.Fact, error)

func (c *Content) change(ctx context.Context, actor domain.Actor, e domain.Entity, id int64, version int, action string, f changeFunc) (postgres.Item, error) {
	var it postgres.Item
	err := c.Store.Tx(ctx, func(tx pgx.Tx) error {
		var err error
		it, err = c.changeTx(ctx, tx, actor, e, id, version, action, f)
		return err
	})
	if err != nil {
		return it, explain(err)
	}
	return it, c.after(ctx, e, id)
}

func (c *Content) changeTx(ctx context.Context, tx pgx.Tx, actor domain.Actor, e domain.Entity, id int64, version int, action string, f changeFunc) (postgres.Item, error) {
	old, err := postgres.GetItem(ctx, tx, e, id, true)
	if err != nil {
		return old, err
	}
	if !mayEdit(actor, e, old) {
		return old, ErrForbidden
	}
	if old.Version != version {
		return old, &ConflictError{Version: old.Version, By: old.UpdatedBy}
	}
	data, cites, status, fact, err := f(tx, old)
	if err != nil {
		return old, err
	}
	if _, err := postgres.UpdateItem(ctx, tx, e, id, data, status, domain.SettleFact(fact, len(cites)), actor); err != nil {
		return old, err
	}
	if e.Fact {
		if err := postgres.ReplaceCitations(ctx, tx, e.Name, id, cites, actor); err != nil {
			return old, err
		}
	}
	if err := moveAddress(ctx, tx, e, old, data); err != nil {
		return old, err
	}
	if status == domain.StatusPublished && old.Status != status {
		if err := c.publishSources(ctx, tx, actor, cites); err != nil {
			return old, err
		}
	}
	return c.record(ctx, tx, actor, e, id, action)
}

// moveAddress: у опубликованной страницы сменился адрес, старые ссылки должны работать.
func moveAddress(ctx context.Context, tx pgx.Tx, e domain.Entity, old postgres.Item, data map[string]any) error {
	was, _ := old.Data["slug"].(string)
	now, _ := data["slug"].(string)
	if e.Path == "" || now == "" || was == now || old.PublishedAt == nil {
		return nil
	}
	from, to := strings.Replace(e.Path, "{slug}", was, 1), strings.Replace(e.Path, "{slug}", now, 1)
	if _, err := tx.Exec(ctx, "DELETE FROM redirect WHERE from_path = $1", to); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "UPDATE redirect SET to_path = $2 WHERE to_path = $1", from, to); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO redirect (from_path, to_path) VALUES ($1, $2) ON CONFLICT (from_path) DO UPDATE SET to_path = excluded.to_path`, from, to)
	return err
}

func (c *Content) after(ctx context.Context, e domain.Entity, id int64) error {
	if f := c.AfterChange[e.Name]; f != nil {
		return f(ctx, id)
	}
	return nil
}

// explain превращает отказ базы в ошибку поля, которую поймёт редактор.
func explain(err error) error {
	var pg *pgconn.PgError
	if !errors.As(err, &pg) {
		return err
	}
	switch {
	case pg.ConstraintName == "kinship_no_cycle":
		return domain.FieldErrors{"person_b": "cycle"}
	case pg.ConstraintName == "kinship_kind_person_a_person_b_key":
		return domain.FieldErrors{"person_b": "already_linked"}
	case pg.Code == "23505" && strings.HasSuffix(pg.ConstraintName, "_slug_key"):
		return domain.FieldErrors{"slug": "slug_taken"}
	case pg.Code == "23503":
		return domain.FieldErrors{"_": "bad_reference"}
	case pg.Code == "23514":
		return domain.FieldErrors{"_": "not_allowed"}
	}
	return fmt.Errorf("база: %w", err)
}
