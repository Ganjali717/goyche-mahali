package public

import (
	"context"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
)

type ArticleRef struct {
	Slug        string `json:"slug"`
	Section     string `json:"section"`
	Title       string `json:"title"`
	Summary     string `json:"summary"`
	Author      string `json:"author"`
	Legend      bool   `json:"is_legend"`
	Village     string `json:"village"`
	VillageSlug string `json:"village_slug"`
	Fact        string `json:"fact"`
}

func (s *Site) articles(ctx context.Context, lang, where string, args ...any) ([]ArticleRef, error) {
	return collect[ArticleRef](ctx, s.q(), "SELECT a.slug, a.section, "+tr("article", "a", "title_az", lang)+", "+tr("article", "a", "summary", lang)+", a.author_name, a.is_legend, coalesce(v.name_az, ''), coalesce(v.slug, ''), a.fact_status::text"+
		" FROM article a LEFT JOIN village v ON v.id = a.village_id AND "+s.vis("v")+" WHERE "+s.vis("a")+" AND "+where+" ORDER BY a.published_at DESC, a.id", args...)
}

func (s *Site) Articles(ctx context.Context, lang, section string) ([]ArticleRef, error) {
	return s.articles(ctx, lang, "($1 = '' OR a.section = $1)", section)
}

type Article struct {
	ArticleRef
	Body       string   `json:"body"`
	Translated bool     `json:"translated"` // false на ru и en: перевода ещё нет, показан оригинал
	Person     string   `json:"person"`
	PersonSlug string   `json:"person_slug"`
	Cover      *Media   `json:"cover"`
	Sources    []Source `json:"sources"`
}

func (s *Site) Article(ctx context.Context, lang, slug string) (Article, error) {
	var out Article
	list, err := s.articles(ctx, lang, "a.slug = $1", slug)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, postgres.ErrNotFound
	}
	out.ArticleRef = list[0]
	var id int64
	var cover *int64
	var original string
	if err := s.q().QueryRow(ctx, "SELECT a.id, a.body, "+tr("article", "a", "body", lang)+", a.cover_id, coalesce(p.name_az, ''), coalesce(p.slug, '') FROM article a LEFT JOIN person p ON p.id = a.person_id AND "+s.vis("p")+" WHERE a.slug = $1", slug).
		Scan(&id, &original, &out.Body, &cover, &out.Person, &out.PersonSlug); err != nil {
		return out, err
	}
	out.Translated = lang == "az" || original != out.Body
	if out.Cover, err = s.mediaByID(ctx, lang, cover); err != nil {
		return out, err
	}
	out.Sources, err = s.sources(ctx, "article", id)
	return out, err
}

type Event struct {
	ID       int64    `json:"id"`
	Title    string   `json:"title"`
	Label    string   `json:"date_label"`
	From     int      `json:"year_from"`
	To       *int     `json:"year_to"`
	Body     string   `json:"body"`
	Featured bool     `json:"featured"`
	Fact     string   `json:"fact"`
	Sources  []Source `json:"sources" db:"-"`
}

type History struct {
	Events     []Event       `json:"events"`
	Migrations []Move        `json:"migrations"`
	Documents  []DocumentRef `json:"documents"`
	Articles   []ArticleRef  `json:"articles"`
}

func (s *Site) Events(ctx context.Context, lang string) ([]Event, error) {
	list, err := collect[Event](ctx, s.q(), "SELECT e.id, "+tr("event", "e", "title_az", lang)+", e.date_label, e.year_from, e.year_to, "+tr("event", "e", "body", lang)+", e.featured, e.fact_status::text FROM event e WHERE "+s.vis("e")+" ORDER BY e.year_from, e.id")
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].Sources, err = s.sources(ctx, "event", list[i].ID); err != nil {
			return nil, err
		}
	}
	return list, nil
}

func (s *Site) History(ctx context.Context, lang string) (History, error) {
	var out History
	var err error
	if out.Events, err = s.Events(ctx, lang); err != nil {
		return out, err
	}
	if out.Migrations, err = s.moves(ctx, lang, "true"); err != nil {
		return out, err
	}
	if out.Documents, err = s.Documents(ctx, lang); err != nil {
		return out, err
	}
	out.Articles, err = s.Articles(ctx, lang, "history")
	return out, err
}

type DocumentRef struct {
	Slug        string `json:"slug"`
	Title       string `json:"title"`
	Label       string `json:"date_label"`
	Year        *int   `json:"year"`
	Village     string `json:"village"`
	VillageSlug string `json:"village_slug"`
	Fact        string `json:"fact"`
}

func (s *Site) Documents(ctx context.Context, lang string) ([]DocumentRef, error) {
	return s.documents(ctx, lang, "true")
}

func (s *Site) documents(ctx context.Context, lang, where string, args ...any) ([]DocumentRef, error) {
	return collect[DocumentRef](ctx, s.q(), "SELECT d.slug, "+tr("document", "d", "title_az", lang)+", d.date_label, d.year, coalesce(v.name_az, ''), coalesce(v.slug, ''), d.fact_status::text FROM document d LEFT JOIN village v ON v.id = d.village_id AND "+s.vis("v")+" WHERE "+s.vis("d")+" AND "+where+" ORDER BY d.year NULLS LAST, d.id", args...)
}

type Document struct {
	DocumentRef
	Body    string   `json:"body"`
	File    *Media   `json:"file"`
	Sources []Source `json:"sources"`
}

func (s *Site) Document(ctx context.Context, lang, slug string) (Document, error) {
	var out Document
	list, err := s.documents(ctx, lang, "d.slug = $1", slug)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, postgres.ErrNotFound
	}
	out.DocumentRef = list[0]
	var id int64
	var file *int64
	if err := s.q().QueryRow(ctx, "SELECT d.id, "+tr("document", "d", "body", lang)+", d.media_id FROM document d WHERE d.slug = $1", slug).Scan(&id, &out.Body, &file); err != nil {
		return out, err
	}
	if out.File, err = s.mediaByID(ctx, lang, file); err != nil {
		return out, err
	}
	out.Sources, err = s.sources(ctx, "document", id)
	return out, err
}

type Word struct {
	Word        string `json:"word"`
	Meaning     string `json:"meaning"`
	Example     string `json:"example"`
	Village     string `json:"village"`
	VillageSlug string `json:"village_slug"`
	Audio       string `json:"audio"`
	Fact        string `json:"fact"`
}

func (s *Site) Words(ctx context.Context, lang string) ([]Word, error) {
	list, err := collect[Word](ctx, s.q(), "SELECT w.word, "+tr("dialect_word", "w", "meaning", lang)+`, w.example, coalesce(v.name_az, ''), coalesce(v.slug, ''),
		coalesce((SELECT '/media/p/' || x.key FROM media m JOIN media_variant x ON x.media_id = m.id AND x.is_public WHERE m.id = w.audio_id AND m.rights = 'open' AND `+s.vis("m")+` LIMIT 1), ''), w.fact_status::text
		FROM dialect_word w LEFT JOIN village v ON v.id = w.village_id AND `+s.vis("v")+" WHERE "+s.vis("w"))
	sortAz(list, func(w Word) string { return w.Word })
	return list, err
}

func (s *Site) Media(ctx context.Context, lang, kind string) ([]Media, error) {
	return s.media(ctx, lang, "($1 = '' OR m.kind = $1)", kind)
}

// Bibliography: книги и статьи, на которые опирается сайт.
func (s *Site) Bibliography(ctx context.Context) ([]Source, error) {
	return collect[Source](ctx, s.q(), "SELECT kind, title, author, year, publisher, url, archive_ref, license, '', '', '' FROM source WHERE status = 'published' ORDER BY kind, author, title")
}

type Page struct {
	Slug    string `json:"slug"`
	Title   string `json:"title"`
	Summary string `json:"summary"`
	Body    string `json:"body"`
}

func (s *Site) Page(ctx context.Context, lang, slug string) (Page, error) {
	list, err := collect[Page](ctx, s.q(), "SELECT g.slug, "+tr("page", "g", "title_az", lang)+", "+tr("page", "g", "summary", lang)+", "+tr("page", "g", "body", lang)+" FROM page g WHERE g.status = 'published' AND g.slug = $1", slug)
	if err != nil {
		return Page{}, err
	}
	if len(list) == 0 {
		return Page{}, postgres.ErrNotFound
	}
	return list[0], nil
}

type Redirect struct {
	To        string `json:"to"`
	Permanent bool   `json:"permanent"`
}

func (s *Site) Redirect(ctx context.Context, path string) (Redirect, error) {
	var r Redirect
	err := s.q().QueryRow(ctx, "SELECT to_path, permanent FROM redirect WHERE from_path = $1", path).Scan(&r.To, &r.Permanent)
	return r, postgres.NotFound(err)
}

type SitemapEntry struct {
	Path    string
	Changed time.Time
}

func (s *Site) Sitemap(ctx context.Context) ([]SitemapEntry, error) {
	sql := "SELECT '/' || g.slug, g.updated_at FROM page g WHERE g.status = 'published'"
	for _, x := range [][2]string{{"rayon", "rayon"}, {"village", "kend"}, {"person", "insan"}, {"family", "nesil"}, {"article", "yazi"}, {"place", "yer"}, {"document", "sened"}} {
		sql += " UNION ALL SELECT '/" + x[1] + "/' || t.slug, t.updated_at FROM " + x[0] + " t WHERE " + s.vis("t")
		if x[0] == "family" {
			sql += " AND t.id IN (SELECT f.id FROM family f WHERE " + s.familyVis() + ")"
		}
	}
	return collect[SitemapEntry](ctx, s.q(), sql+" ORDER BY 1")
}
