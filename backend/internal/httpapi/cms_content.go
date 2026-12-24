package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

type listOut struct {
	Items []postgres.Item `json:"items"`
	Total int             `json:"total"`
	Page  int             `json:"page"`
	Per   int             `json:"per"`
}

type itemOut struct {
	postgres.Item
	Citations []postgres.Citation `json:"citations"`
	CanEdit   bool                `json:"can_edit"`
	Next      []domain.Status     `json:"next"` // статусы, в которые эту запись может перевести текущий пользователь
	URL       string              `json:"url"`  // адрес на сайте, если материал опубликован
}

type statusIn struct {
	Version int           `json:"version"`
	Status  domain.Status `json:"status"`
}

type bulkIn struct {
	Items []struct {
		ID      int64 `json:"id"`
		Version int   `json:"version"`
	} `json:"items"`
	Status domain.Status `json:"status"`
}

type bulkOut struct {
	Done   []int64           `json:"done"`
	Failed map[string]string `json:"failed"` // номер → код ошибки
}

type restoreIn struct {
	RevisionID int64 `json:"revision_id"`
	Version    int   `json:"version"`
}

type lookupRow struct {
	ID     int64         `json:"id"`
	Title  string        `json:"title"`
	Note   string        `json:"note"`
	Status domain.Status `json:"status"`
}

type draftIn struct {
	BaseVersion int             `json:"base_version"`
	Data        json.RawMessage `json:"data"`
}

type draftOut struct {
	Found       bool            `json:"found"`
	BaseVersion int             `json:"base_version"`
	Data        json.RawMessage `json:"data"`
	UpdatedAt   *time.Time      `json:"updated_at"`
}

type populationIn struct {
	Version int               `json:"version"`
	Rows    []postgres.PopRow `json:"rows"`
}

func entityOf(r *http.Request) (domain.Entity, error) {
	e, ok := domain.FindEntity(r.PathValue("entity"))
	if !ok {
		return e, postgres.ErrNotFound
	}
	return e, nil
}

func entityAndID(r *http.Request) (domain.Entity, int64, error) {
	e, err := entityOf(r)
	if err != nil {
		return e, 0, err
	}
	id, err := pathID(r)
	return e, id, err
}

func listParams(e domain.Entity, r *http.Request) postgres.ListParams {
	q := r.URL.Query()
	p := postgres.ListParams{Q: q.Get("q"), Status: q.Get("status"), Fact: q.Get("fact"), Sort: q.Get("sort"), Filters: map[string]string{},
		NoSource: q.Get("no_source") == "1", NoPeople: q.Get("no_population") == "1", Page: int(max(1, intQuery(r, "page"))), Per: int(min(200, intQuery(r, "per")))}
	if p.Per == 0 {
		p.Per = 50
	}
	if q.Get("mine") == "1" {
		p.Mine = actorOf(r).ID
	}
	for _, f := range e.Fields {
		if v := q.Get("f." + f.Name); v != "" {
			p.Filters[f.Name] = v
		}
	}
	return p
}

func (s *Server) itemOut(r *http.Request, e domain.Entity, it postgres.Item) (itemOut, error) {
	cites, err := postgres.Citations(r.Context(), s.Store.Pool, e.Name, it.ID)
	if err != nil {
		return itemOut{}, err
	}
	actor := actorOf(r)
	out := itemOut{Item: it, Citations: cites, CanEdit: s.Content.MayEdit(actor, e, it), Next: []domain.Status{}}
	for _, to := range []domain.Status{domain.StatusDraft, domain.StatusReview, domain.StatusPublished, domain.StatusArchived} {
		if out.CanEdit && domain.CheckTransition(actor.Role, it.CreatedBy != nil && *it.CreatedBy == actor.ID, it.Status, to) {
			out.Next = append(out.Next, to)
		}
	}
	if slug, _ := it.Data["slug"].(string); e.Path != "" && it.Status == domain.StatusPublished {
		out.URL = strings.Replace(e.Path, "{slug}", slug, 1)
	}
	return out, nil
}

// onItem описывает действие с одним материалом, которое возвращает его новое состояние.
func onItem[In any](s *Server, method, path, summary string, f func(r *http.Request, e domain.Entity, id int64, in In) (postgres.Item, error)) route {
	return write(method, "/content/{entity}/{id}"+path, domain.PermContentWrite, summary, func(_ http.ResponseWriter, r *http.Request, in In) (itemOut, error) {
		e, id, err := entityAndID(r)
		if err != nil {
			return itemOut{}, err
		}
		it, err := f(r, e, id, in)
		if err != nil {
			return itemOut{}, err
		}
		return s.itemOut(r, e, it)
	})
}

func (s *Server) contentRoutes() []route {
	return []route{
		read("/schema", domain.PermContentRead, "Описание материалов: по нему строятся списки и формы", func(*http.Request) ([]domain.Entity, error) { return domain.Entities, nil }),
		read("/content/{entity}", domain.PermContentRead, "Список материалов; фильтр по полю: f.<поле>=значение", func(r *http.Request) (listOut, error) {
			e, err := entityOf(r)
			if err != nil {
				return listOut{}, err
			}
			p := listParams(e, r)
			items, total, err := postgres.ListItems(r.Context(), s.Store.Pool, e, p)
			return listOut{Items: items, Total: total, Page: p.Page, Per: p.Per}, err
		}, "q", "status", "fact", "sort", "page", "per", "mine", "no_source", "no_population"),
		write("POST", "/content/{entity}", domain.PermContentWrite, "Создать черновик", func(_ http.ResponseWriter, r *http.Request, in app.SaveInput) (itemOut, error) {
			e, err := entityOf(r)
			if err != nil {
				return itemOut{}, err
			}
			if e.Name == "media" { // файл появляется только через загрузку, а видео YouTube файла не имеет
				if in.Data["kind"] != "video" {
					return itemOut{}, domain.FieldErrors{"kind": "upload_file"}
				}
			}
			it, err := s.Content.Create(r.Context(), actorOf(r), e, in)
			if err != nil {
				return itemOut{}, err
			}
			return s.itemOut(r, e, it)
		}),
		read("/content/{entity}/{id}", domain.PermContentRead, "Материал с источниками", func(r *http.Request) (itemOut, error) {
			e, id, err := entityAndID(r)
			if err != nil {
				return itemOut{}, err
			}
			it, err := postgres.GetItem(r.Context(), s.Store.Pool, e, id, false)
			if err != nil {
				return itemOut{}, err
			}
			return s.itemOut(r, e, it)
		}),
		onItem(s, "PUT", "", "Сохранить", func(r *http.Request, e domain.Entity, id int64, in app.SaveInput) (postgres.Item, error) {
			return s.Content.Save(r.Context(), actorOf(r), e, id, in)
		}),
		onItem(s, "POST", "/status", "Сменить статус", func(r *http.Request, e domain.Entity, id int64, in statusIn) (postgres.Item, error) {
			return s.Content.SetStatus(r.Context(), actorOf(r), e, id, in.Version, in.Status)
		}),
		onItem(s, "POST", "/restore", "Вернуть прошлую версию", func(r *http.Request, e domain.Entity, id int64, in restoreIn) (postgres.Item, error) {
			return s.Content.Restore(r.Context(), actorOf(r), e, id, in.RevisionID, in.Version)
		}),
		read("/content/{entity}/{id}/revisions", domain.PermContentRead, "История версий", func(r *http.Request) ([]postgres.Revision, error) {
			e, id, err := entityAndID(r)
			if err != nil {
				return nil, err
			}
			return postgres.Revisions(r.Context(), s.Store.Pool, e.Name, id)
		}),
		write("POST", "/bulk/{entity}", domain.PermContentWrite, "Сменить статус у нескольких материалов", s.bulk),
		read("/lookup/{entity}", domain.PermContentRead, "Подсказка для поля-ссылки", func(r *http.Request) ([]lookupRow, error) {
			e, err := entityOf(r)
			if err != nil {
				return nil, err
			}
			items, _, err := postgres.ListItems(r.Context(), s.Store.Pool, e, postgres.ListParams{Q: r.URL.Query().Get("q"), Page: 1, Per: 20})
			out := []lookupRow{}
			for _, it := range items {
				out = append(out, lookupRow{it.ID, it.Title, lookupNote(e, it), it.Status})
			}
			return out, err
		}, "q"),
		read("/source-usage/{id}", domain.PermContentRead, "Где используется источник", s.sourceUsage),
	}
}

// lookupNote помогает отличить тёзок: у человека годы и село, у села район.
func lookupNote(e domain.Entity, it postgres.Item) string {
	var parts []string
	for _, f := range e.Fields {
		if !f.List {
			continue
		}
		switch v := it.Data[f.Name].(type) {
		case string:
			if f.Kind == domain.Enum {
				continue
			}
			parts = append(parts, v)
		case float64:
			if f.Kind == domain.Ref {
				parts = append(parts, it.Labels[f.Name])
			} else {
				parts = append(parts, itoa(int64(v)))
			}
		}
	}
	return strings.Join(slices.DeleteFunc(parts, func(p string) bool { return p == "" }), ", ")
}

func errorCode(err error) string {
	var fields domain.FieldErrors
	var conflict *app.ConflictError
	switch {
	case errors.Is(err, app.ErrForbidden):
		return "forbidden"
	case errors.Is(err, postgres.ErrNotFound):
		return "not_found"
	case errors.As(err, &conflict):
		return "conflict"
	case errors.As(err, &fields):
		return "invalid"
	}
	return "internal"
}

func (s *Server) bulk(_ http.ResponseWriter, r *http.Request, in bulkIn) (bulkOut, error) {
	out := bulkOut{Done: []int64{}, Failed: map[string]string{}}
	e, err := entityOf(r)
	if err != nil {
		return out, err
	}
	if len(in.Items) > 200 {
		return out, domain.FieldErrors{"items": "too_long"}
	}
	for _, x := range in.Items {
		if _, err := s.Content.SetStatus(r.Context(), actorOf(r), e, x.ID, x.Version, in.Status); err != nil {
			out.Failed[itoa(x.ID)] = errorCode(err)
			continue
		}
		out.Done = append(out.Done, x.ID)
	}
	return out, nil
}

type usageRow struct {
	Entity string `json:"entity"`
	ID     int64  `json:"id"`
	Title  string `json:"title"`
	Field  string `json:"field"`
	Page   string `json:"page"`
}

func (s *Server) sourceUsage(r *http.Request) ([]usageRow, error) {
	id, err := pathID(r)
	if err != nil {
		return nil, err
	}
	rows, err := s.queries().SourceUsage(r.Context(), id)
	if err != nil {
		return nil, err
	}
	villages, err := s.queries().SourcePopulation(r.Context(), &id)
	if err != nil {
		return nil, err
	}
	out := []usageRow{}
	need := map[string][]int64{"village": villages}
	for _, c := range rows {
		out = append(out, usageRow{Entity: c.EntityType, ID: c.EntityID, Field: c.Field, Page: c.Page})
		need[c.EntityType] = append(need[c.EntityType], c.EntityID)
	}
	titles := map[string]map[int64]string{}
	for name, ids := range need {
		if e, ok := domain.FindEntity(name); ok {
			if titles[name], err = postgres.Titles(r.Context(), s.Store.Pool, e, ids); err != nil {
				return nil, err
			}
		}
	}
	for i := range out {
		out[i].Title = titles[out[i].Entity][out[i].ID]
	}
	for _, v := range villages {
		out = append(out, usageRow{Entity: "population", ID: v, Title: titles["village"][v]})
	}
	return out, nil
}

// slot: место черновика. Номер 0 у ещё не созданного материала.
// trDraft: приставка черновика перевода. У перевода свои права, поэтому и черновик у него свой.
const trDraft = "tr."

func slot(r *http.Request) (string, int64, error) {
	name := r.PathValue("entity")
	need := domain.PermContentWrite
	entity, isTr := strings.CutPrefix(name, trDraft)
	if isTr {
		need = domain.PermTranslate
	}
	if _, ok := domain.FindEntity(entity); !ok && name != "population" {
		return "", 0, postgres.ErrNotFound
	}
	if !actorOf(r).Role.Can(need) {
		return "", 0, app.ErrForbidden
	}
	if r.PathValue("id") == "0" && !isTr {
		return name, 0, nil
	}
	id, err := pathID(r)
	return name, id, err
}

type here struct {
	Name   string    `json:"name"`
	SeenAt time.Time `json:"seen_at"`
}

func (s *Server) workRoutes() []route {
	return []route{
		read("/drafts", domain.PermContentRead, "Мои несохранённые правки", func(r *http.Request) ([]gen.MyDraftsRow, error) {
			return s.queries().MyDrafts(r.Context(), actorOf(r).ID)
		}),
		read("/drafts/{entity}/{id}", domain.PermContentRead, "Автосохранённая форма", func(r *http.Request) (draftOut, error) {
			name, id, err := slot(r)
			if err != nil {
				return draftOut{}, err
			}
			d, err := s.queries().GetDraft(r.Context(), gen.GetDraftParams{UserID: actorOf(r).ID, EntityType: name, EntityID: id})
			if errors.Is(err, pgx.ErrNoRows) {
				return draftOut{}, nil
			}
			return draftOut{Found: err == nil, BaseVersion: int(d.BaseVersion), Data: d.Data, UpdatedAt: &d.UpdatedAt}, err
		}),
		write("PUT", "/drafts/{entity}/{id}", domain.PermContentRead, "Автосохранить форму", func(_ http.ResponseWriter, r *http.Request, in draftIn) (okBody, error) {
			name, id, err := slot(r)
			if err != nil {
				return okBody{}, err
			}
			if len(in.Data) == 0 {
				return okBody{}, domain.FieldErrors{"data": "required"}
			}
			return done(s.queries().PutDraft(r.Context(), gen.PutDraftParams{UserID: actorOf(r).ID, EntityType: name, EntityID: id, BaseVersion: int32(min(max(in.BaseVersion, 0), 1<<30)), Data: in.Data})) // #nosec G115
		}),
		write("DELETE", "/drafts/{entity}/{id}", domain.PermContentRead, "Удалить автосохранение", func(_ http.ResponseWriter, r *http.Request, _ none) (okBody, error) {
			name, id, err := slot(r)
			if err != nil {
				return okBody{}, err
			}
			return done(s.queries().DeleteDraft(r.Context(), gen.DeleteDraftParams{UserID: actorOf(r).ID, EntityType: name, EntityID: id}))
		}),
		write("POST", "/presence/{entity}/{id}", domain.PermContentWrite, "Я здесь; в ответ те, кто открыл тот же материал", func(_ http.ResponseWriter, r *http.Request, _ none) ([]here, error) {
			name, id, err := slot(r)
			if err != nil {
				return nil, err
			}
			me := actorOf(r).ID
			if err := s.queries().Seen(r.Context(), gen.SeenParams{UserID: me, EntityType: name, EntityID: id}); err != nil {
				return nil, err
			}
			rows, err := s.queries().AlsoHere(r.Context(), gen.AlsoHereParams{EntityType: name, EntityID: id, UserID: me})
			out := []here{}
			for _, x := range rows {
				out = append(out, here(x))
			}
			return out, err
		}),
		read("/villages/{id}/population", domain.PermContentRead, "Население по годам", func(r *http.Request) (app.Population, error) {
			id, err := pathID(r)
			if err != nil {
				return app.Population{}, err
			}
			return s.Content.Population(r.Context(), id)
		}),
		write("PUT", "/villages/{id}/population", domain.PermContentWrite, "Сохранить таблицу населения", func(_ http.ResponseWriter, r *http.Request, in populationIn) (app.Population, error) {
			id, err := pathID(r)
			if err != nil {
				return app.Population{}, err
			}
			return s.Content.SavePopulation(r.Context(), actorOf(r), id, in.Version, in.Rows)
		}),
		read("/villages/{id}/population/revisions", domain.PermContentRead, "История таблицы населения", func(r *http.Request) ([]postgres.Revision, error) {
			id, err := pathID(r)
			if err != nil {
				return nil, err
			}
			return postgres.Revisions(r.Context(), s.Store.Pool, "population", id)
		}),
		write("POST", "/villages/{id}/population/restore", domain.PermContentWrite, "Вернуть прошлую таблицу", func(_ http.ResponseWriter, r *http.Request, in restoreIn) (app.Population, error) {
			id, err := pathID(r)
			if err != nil {
				return app.Population{}, err
			}
			return s.Content.RestorePopulation(r.Context(), actorOf(r), id, in.RevisionID, in.Version)
		}),
		read("/tree", domain.PermContentRead, "Все связанные с человеком или родом", func(r *http.Request) (app.Tree, error) {
			return s.Content.Tree(r.Context(), intQuery(r, "person"), intQuery(r, "family"))
		}, "person", "family"),
		write("POST", "/tree/relative", domain.PermContentWrite, "Добавить родителя, ребёнка или супруга", func(_ http.ResponseWriter, r *http.Request, in app.RelativeInput) (app.Relative, error) {
			return s.Content.AddRelative(r.Context(), actorOf(r), in)
		}),
		read("/dashboard", domain.PermContentRead, "Главная страница CMS", s.dashboard),
	}
}

type reviewRow struct {
	Entity    string    `json:"entity"`
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	By        string    `json:"by"`
	UpdatedAt time.Time `json:"updated_at"`
}

type dashboard struct {
	Review      []reviewRow            `json:"review"`
	Recent      []gen.RecentChangesRow `json:"recent"`
	Drafts      []gen.MyDraftsRow      `json:"drafts"`
	Gaps        gen.GapsRow            `json:"gaps"`
	Counts      map[string]int         `json:"counts"`
	Submissions *int64                 `json:"submissions"` // новые заявки; null, если роль их не разбирает
}

func (s *Server) dashboard(r *http.Request) (dashboard, error) {
	ctx, out := r.Context(), dashboard{Review: []reviewRow{}, Counts: map[string]int{}}
	var err error
	for _, e := range domain.Entities {
		p := postgres.ListParams{Status: string(domain.StatusReview), Sort: "-updated_at", Page: 1, Per: 10}
		if !actorOf(r).Role.Can(domain.PermContentPublish) {
			p.Mine = actorOf(r).ID
		}
		items, _, err := postgres.ListItems(ctx, s.Store.Pool, e, p)
		if err != nil {
			return out, err
		}
		for _, it := range items {
			out.Review = append(out.Review, reviewRow{e.Name, it.ID, it.Title, it.UpdatedBy, it.UpdatedAt})
		}
		var n int
		if err := s.Store.Pool.QueryRow(ctx, "SELECT count(*) FROM "+e.Name+" WHERE status = 'published'").Scan(&n); err != nil { // #nosec G202 -- имя таблицы из описания сущностей
			return out, err
		}
		out.Counts[e.Name] = n
	}
	slices.SortFunc(out.Review, func(a, b reviewRow) int { return b.UpdatedAt.Compare(a.UpdatedAt) })
	if out.Recent, err = s.queries().RecentChanges(ctx); err != nil {
		return out, err
	}
	if out.Drafts, err = s.queries().MyDrafts(ctx, actorOf(r).ID); err != nil {
		return out, err
	}
	if actorOf(r).Role.Can(domain.PermSubmissions) {
		var n int64
		if err := s.Store.Pool.QueryRow(ctx, "SELECT count(*) FROM submission WHERE state = 'new'").Scan(&n); err != nil {
			return out, err
		}
		out.Submissions = &n
	}
	out.Gaps, err = s.queries().Gaps(ctx)
	return out, err
}
