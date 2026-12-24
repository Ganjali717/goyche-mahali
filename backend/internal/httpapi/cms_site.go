package httpapi

import (
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/export"
)

type translateIn struct {
	Fields  []app.TranslationInput `json:"fields"`
	Publish bool                   `json:"publish"`
}

type translationList struct {
	Items []app.TranslationRow `json:"items"`
	Total int                  `json:"total"`
}

type menuBody struct {
	Items []gen.MenuRow `json:"items"`
}

type textIn struct {
	Key   string `json:"key"`
	Lang  string `json:"lang"`
	Value string `json:"value"`
}

type redirectIn struct {
	From      string `json:"from_path"`
	To        string `json:"to_path"`
	Permanent bool   `json:"permanent"`
}

// baseVersion: версия, поверх которой правит редактор (?version=). Без неё конфликт не проверяется.
func baseVersion(r *http.Request) int {
	if !r.URL.Query().Has("version") {
		return -1
	}
	return int(intQuery(r, "version"))
}

func (s *Server) siteRoutes() []route {
	versioned := func(r route) route {
		r.Query = []string{"version"}
		return r
	}
	return []route{
		read("/translations/{entity}", domain.PermContentRead, "Что переведено, а что нет", func(r *http.Request) (translationList, error) {
			e, err := entityOf(r)
			if err != nil {
				return translationList{}, err
			}
			q := r.URL.Query()
			items, total, err := s.Admin.TranslationList(r.Context(), e, q.Get("lang"), q.Get("state"), q.Get("q"), int(intQuery(r, "page")))
			return translationList{items, total}, err
		}, "lang", "state", "q", "page"),
		read("/translations/{entity}/{id}", domain.PermContentRead, "Переводы материала рядом с оригиналом", func(r *http.Request) (app.Translations, error) {
			e, id, err := entityAndID(r)
			if err != nil {
				return app.Translations{}, err
			}
			return s.Admin.Translations(r.Context(), e, id)
		}),
		write("PUT", "/translations/{entity}/{id}/{lang}", domain.PermTranslate, "Сохранить или опубликовать перевод", func(_ http.ResponseWriter, r *http.Request, in translateIn) (app.Translations, error) {
			e, id, err := entityAndID(r)
			if err != nil {
				return app.Translations{}, err
			}
			return s.Admin.Translate(r.Context(), actorOf(r), e, id, r.PathValue("lang"), in.Fields, in.Publish)
		}),
		read("/menu", domain.PermSite, "Меню сайта", func(r *http.Request) (menuBody, error) {
			items, err := s.queries().Menu(r.Context())
			return menuBody{items}, err
		}),
		versioned(write("PUT", "/menu", domain.PermSite, "Сохранить меню целиком", func(_ http.ResponseWriter, r *http.Request, in menuBody) (okBody, error) {
			return done(s.Admin.SaveMenu(r.Context(), actorOf(r), in.Items, baseVersion(r)))
		})),
		read("/texts", domain.PermPages, "Надписи, которые поменял редактор", func(r *http.Request) ([]gen.UiText, error) { return s.queries().Texts(r.Context()) }),
		write("PUT", "/texts", domain.PermPages, "Поменять надпись; пустая возвращает исходную", func(_ http.ResponseWriter, r *http.Request, in textIn) (okBody, error) {
			return done(s.Admin.SetText(r.Context(), actorOf(r), in.Key, in.Lang, in.Value))
		}),
		read("/settings", domain.PermSite, "Тема и контакты", func(r *http.Request) (map[string]map[string]string, error) {
			rows, err := s.queries().Settings(r.Context())
			out := map[string]map[string]string{"theme": {}, "contact": {}}
			for _, x := range rows {
				v := map[string]string{}
				if err := json.Unmarshal(x.Value, &v); err != nil {
					return nil, err
				}
				out[x.Key] = v
			}
			return out, err
		}),
		versioned(write("PUT", "/settings/{key}", domain.PermSite, "Сохранить тему или контакты", func(_ http.ResponseWriter, r *http.Request, in map[string]string) (okBody, error) {
			return done(s.Admin.SaveSetting(r.Context(), actorOf(r), r.PathValue("key"), in, baseVersion(r)))
		})),
		read("/site-history/{key}", domain.PermSite, "Версии меню, темы (theme) или контактов (contact)", func(r *http.Request) ([]postgres.Revision, error) {
			return s.Admin.History(r.Context(), r.PathValue("key"))
		}),
		read("/redirects", domain.PermSite, "Переехавшие адреса", func(r *http.Request) ([]gen.Redirect, error) { return s.queries().Redirects(r.Context()) }),
		write("POST", "/redirects", domain.PermSite, "Добавить или изменить переезд", func(_ http.ResponseWriter, r *http.Request, in redirectIn) (okBody, error) {
			return done(s.Admin.AddRedirect(r.Context(), actorOf(r), in.From, in.To, in.Permanent))
		}),
		write("DELETE", "/redirects/{id}", domain.PermSite, "Убрать переезд", func(_ http.ResponseWriter, r *http.Request, _ none) (okBody, error) {
			id, err := pathID(r)
			if err != nil {
				return okBody{}, err
			}
			return done(s.Admin.DeleteRedirect(r.Context(), actorOf(r), id))
		}),
		{Method: "GET", Path: cmsPrefix + "/export/{entity}/{format}", Perm: domain.PermExport, Summary: "Выгрузка списка (те же фильтры) в csv, xlsx или pdf; entity=population выгружает население",
			Query: []string{"lang", "q", "status", "fact", "sort"}, Handle: s.export},
	}
}

func pick(l domain.L, lang string) string {
	switch lang {
	case "ru":
		return l.Ru
	case "en":
		return l.En
	}
	return l.Az
}

var tags = regexp.MustCompile(`<[^>]*>`)

func plain(html string) string {
	s := strings.NewReplacer("</p>", " ", "<br>", " ", "</li>", " ").Replace(html)
	s = tags.ReplaceAllString(s, "")
	return strings.Join(strings.Fields(strings.NewReplacer("&lt;", "<", "&gt;", ">", "&#39;", "'", "&#34;", `"`, "&quot;", `"`, "&nbsp;", " ", "&amp;", "&").Replace(s)), " ")
}

func (s *Server) export(w http.ResponseWriter, r *http.Request) error {
	format, ok := export.Formats[r.PathValue("format")]
	if !ok {
		return postgres.ErrNotFound
	}
	var t export.Table
	var err error
	name := r.PathValue("entity")
	if name == "population" {
		t, err = s.populationTable(r)
	} else {
		t, err = s.contentTable(r)
	}
	if err != nil {
		return err
	}
	now := time.Now()
	t.Note = "Göyçə mahalı, " + now.Format("02.01.2006")
	if err := postgres.Audit(r.Context(), s.Store.Pool, actorOf(r), "export", name, 0, t.Title, map[string]any{"format": r.PathValue("format"), "rows": len(t.Rows)}); err != nil {
		return err
	}
	w.Header().Set("Content-Type", format.Mime)
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name+"-"+now.Format("2006-01-02")+"."+r.PathValue("format")))
	return format.Write(w, t)
}

func (s *Server) contentTable(r *http.Request) (export.Table, error) {
	e, err := entityOf(r)
	if err != nil {
		return export.Table{}, err
	}
	l := lang(r)
	p := listParams(e, r)
	p.Per, p.Page = 0, 1
	items, _, err := postgres.ListItems(r.Context(), s.Store.Pool, e, p)
	if err != nil {
		return export.Table{}, err
	}
	t := export.Table{Title: pick(e.Label, l), Header: []string{"№"}}
	fields := []domain.Field{}
	for _, f := range e.Fields {
		// в PDF помещаются только главные колонки, остальное есть в CSV и Excel
		if r.PathValue("format") == "pdf" && !f.List && !f.Required {
			continue
		}
		if f.Kind == domain.Slugs || f.ReadOnly {
			continue
		}
		fields = append(fields, f)
		t.Header = append(t.Header, pick(f.Label, l))
	}
	t.Header = append(t.Header, pick(domain.L{Az: "Vəziyyət", Ru: "Статус", En: "Status"}, l))
	if e.Fact {
		t.Header = append(t.Header, pick(domain.L{Az: "Fakt", Ru: "Факт", En: "Fact"}, l), pick(domain.L{Az: "Mənbə sayı", Ru: "Источников", En: "Sources"}, l))
	}
	for _, it := range items {
		row := []any{it.ID}
		for _, f := range fields {
			row = append(row, cell(f, it, l))
		}
		row = append(row, pick(statusNames[string(it.Status)], l))
		if e.Fact {
			row = append(row, pick(statusNames[string(it.Fact)], l), it.Sources)
		}
		t.Rows = append(t.Rows, row)
	}
	return t, nil
}

var statusNames = map[string]domain.L{
	"draft": {Az: "Qaralama", Ru: "Черновик", En: "Draft"}, "review": {Az: "Yoxlamada", Ru: "На проверке", En: "In review"},
	"published": {Az: "Saytda", Ru: "На сайте", En: "Published"}, "archived": {Az: "Arxivdə", Ru: "В архиве", En: "Archived"},
	"verified": {Az: "Təsdiqlənib", Ru: "Подтверждён", En: "Verified"}, "yoxlanilir": {Az: "Yoxlanılır", Ru: "Проверяется", En: "Being checked"},
	"disputed": {Az: "Mübahisəli", Ru: "Спорный", En: "Disputed"},
}

func cell(f domain.Field, it postgres.Item, l string) any {
	v := it.Data[f.Name]
	switch x := v.(type) {
	case bool:
		if x {
			return "+"
		}
		return ""
	case float64:
		if f.Kind == domain.Ref {
			return it.Labels[f.Name]
		}
		if f.Kind == domain.Int {
			return int64(x)
		}
		return x
	case []any:
		parts := []string{}
		for _, p := range x {
			if s, ok := p.(string); ok {
				parts = append(parts, s)
			}
		}
		return strings.Join(parts, ", ")
	case string:
		for _, o := range f.Options {
			if o.Value == x {
				return pick(o.Label, l)
			}
		}
		if f.Kind == domain.Rich {
			return plain(x)
		}
		return x
	}
	return nil
}

func (s *Server) populationTable(r *http.Request) (export.Table, error) {
	l := lang(r)
	t := export.Table{Title: pick(domain.L{Az: "Əhali", Ru: "Население", En: "Population"}, l)}
	for _, h := range []domain.L{{Az: "Rayon", Ru: "Район", En: "District"}, {Az: "Kənd", Ru: "Село", En: "Village"}, {Az: "İl", Ru: "Год", En: "Year"}, {Az: "Cəmi", Ru: "Всего", En: "Total"},
		{Az: "Kişi", Ru: "Мужчины", En: "Male"}, {Az: "Qadın", Ru: "Женщины", En: "Female"}, {Az: "Ailə", Ru: "Семьи", En: "Households"}, {Az: "Mənbə", Ru: "Источник", En: "Source"},
		{Az: "Səhifə", Ru: "Страница", En: "Page"}, {Az: "Fakt", Ru: "Факт", En: "Fact"}} {
		t.Header = append(t.Header, pick(h, l))
	}
	rows, err := s.Store.Pool.Query(r.Context(), `SELECT r.name_az, v.name_az, p.year, p.total, p.male, p.female, p.households, coalesce(s.title, ''), p.page, p.fact_status::text
		FROM population p JOIN village v ON v.id = p.village_id JOIN rayon r ON r.id = v.rayon_id LEFT JOIN source s ON s.id = p.source_id
		WHERE v.status <> 'archived' ORDER BY r.sort, goyce_norm(v.name_az), v.id, p.year`)
	if err != nil {
		return t, err
	}
	defer rows.Close()
	for rows.Next() {
		row, err := rows.Values()
		if err != nil {
			return t, err
		}
		fact, _ := row[9].(string)
		row[9] = pick(statusNames[fact], l)
		t.Rows = append(t.Rows, row)
	}
	return t, rows.Err()
}
