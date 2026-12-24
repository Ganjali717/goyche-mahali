package public

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
)

type PersonRef struct {
	Slug         string `json:"slug"`
	Name         string `json:"name"`
	Occupation   string `json:"occupation"`
	OccupationAz string `json:"occupation_az"` // ключ фильтра, одинаковый на всех языках
	Born         *int   `json:"born"`          // у защищённых всегда null
	Died         *int   `json:"died"`
	Village      string `json:"village"`
	VillageSlug  string `json:"village_slug"`
	Rayon        string `json:"rayon"`
	Fact         string `json:"fact"`
}

func (s *Site) personCols(lang string) string {
	return "p.slug, " + tr("person", "p", "name_az", lang) + ", " + tr("person", "p", "occupation", lang) + ", p.occupation, CASE WHEN " + s.protected() + " THEN NULL ELSE p.born_year END, p.died_year, coalesce(" +
		tr("village", "v", "name_az", lang) + ", ''), coalesce(v.slug, ''), coalesce(r.slug, ''), p.fact_status::text"
}

func (s *Site) personFrom() string {
	return " FROM person p LEFT JOIN village v ON v.id = p.village_id AND " + s.vis("v") + " LEFT JOIN rayon r ON r.id = v.rayon_id "
}

func (s *Site) persons(ctx context.Context, lang, where string, args ...any) ([]PersonRef, error) {
	list, err := collect[PersonRef](ctx, s.q(), "SELECT "+s.personCols(lang)+s.personFrom()+"WHERE "+s.vis("p")+" AND "+where, args...)
	sortAz(list, func(p PersonRef) string { return p.Name })
	return list, err
}

func (s *Site) People(ctx context.Context, lang string) ([]PersonRef, error) {
	return s.persons(ctx, lang, "true")
}

// Dispute это родство, о котором источники говорят разное. A для родителя, B для ребёнка; у супругов порядок не важен.
type Dispute struct {
	Kind     string    `json:"kind"`
	A        string    `json:"a"`
	B        string    `json:"b"`
	Versions []Version `json:"versions"`
}

// Kin говорит, насколько надёжны показанные связи родства.
type Kin struct {
	Unchecked bool      `json:"unchecked"` // среди связей есть непроверенные
	Disputes  []Dispute `json:"disputes"`
}

// kin смотрит только на связи, оба человека которых видны на сайте.
func (s *Site) kin(ctx context.Context, lang, where string, arg any) (Kin, error) {
	open := func(col string) string {
		return "(SELECT " + tr("person", "p", "name_az", lang) + " FROM person p WHERE p.id = k." + col + " AND " + s.vis("p") + " AND NOT " + s.protected() + ")"
	}
	links := "SELECT k.id, k.kind, k.fact_status, " + open("person_a") + " AS a, " + open("person_b") + " AS b, " + versions("kinship", "k") + " AS versions FROM kinship k WHERE " + s.vis("k") + " AND " + where
	out := Kin{}
	var err error
	if out.Disputes, err = collect[Dispute](ctx, s.q(), "SELECT kind, a, b, versions FROM ("+links+") x WHERE a IS NOT NULL AND b IS NOT NULL AND fact_status = 'disputed' ORDER BY id", arg); err != nil {
		return out, err
	}
	err = s.q().QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM ("+links+") x WHERE a IS NOT NULL AND b IS NOT NULL AND fact_status = 'yoxlanilir')", arg).Scan(&out.Unchecked)
	return out, err
}

type Person struct {
	PersonRef
	Biography string       `json:"biography"`
	Private   bool         `json:"private"` // год и родственники скрыты: нет согласия
	Family    *FamilyRef   `json:"family"`
	Portrait  *Media       `json:"portrait"`
	Parents   []PersonRef  `json:"parents"`
	Spouses   []PersonRef  `json:"spouses"`
	Children  []PersonRef  `json:"children"`
	Kin       Kin          `json:"kin"`
	Media     []Media      `json:"media"`
	Articles  []ArticleRef `json:"articles"`
	Sources   []Source     `json:"sources"`
}

func (s *Site) Person(ctx context.Context, lang, slug string) (Person, error) {
	out := Person{Parents: []PersonRef{}, Spouses: []PersonRef{}, Children: []PersonRef{}}
	list, err := s.persons(ctx, lang, "p.slug = $1", slug)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, postgres.ErrNotFound
	}
	out.PersonRef = list[0]
	var id int64
	var family, portrait *int64
	if err := s.q().QueryRow(ctx, "SELECT p.id, "+tr("person", "p", "biography", lang)+", "+s.protected()+", p.family_id, p.portrait_id FROM person p WHERE p.slug = $1", slug).
		Scan(&id, &out.Biography, &out.Private, &family, &portrait); err != nil {
		return out, err
	}
	if out.Portrait, err = s.mediaByID(ctx, lang, portrait); err != nil {
		return out, err
	}
	if out.Media, err = s.media(ctx, lang, "m.person_id = $1", id); err != nil {
		return out, err
	}
	if out.Articles, err = s.articles(ctx, lang, "a.person_id = $1", id); err != nil {
		return out, err
	}
	if out.Sources, err = s.sources(ctx, "person", id); err != nil {
		return out, err
	}
	out.Kin.Disputes = []Dispute{}
	if out.Private {
		out.Sources = withoutDetails(out.Sources)
		return out, nil
	}
	if family != nil {
		families, err := s.families(ctx, lang, "f.id = $1", *family)
		if err != nil {
			return out, err
		}
		if len(families) > 0 {
			out.Family = &families[0]
		}
	}
	// родственник без согласия тоже не показывается
	open := "NOT " + s.protected() + " AND EXISTS (SELECT 1 FROM kinship k WHERE " + s.vis("k") + " AND "
	if out.Parents, err = s.persons(ctx, lang, open+"k.kind = 'parent' AND k.person_b = $1 AND k.person_a = p.id)", id); err != nil {
		return out, err
	}
	if out.Children, err = s.persons(ctx, lang, open+"k.kind = 'parent' AND k.person_a = $1 AND k.person_b = p.id)", id); err != nil {
		return out, err
	}
	if out.Kin, err = s.kin(ctx, lang, "$1 IN (k.person_a, k.person_b)", id); err != nil {
		return out, err
	}
	out.Spouses, err = s.persons(ctx, lang, open+"k.kind = 'spouse' AND ((k.person_a = $1 AND k.person_b = p.id) OR (k.person_b = $1 AND k.person_a = p.id)))", id)
	return out, err
}

// withoutDetails убирает из источников всё, что могло бы выдать скрытое: версию факта, страницу и поле.
// Источник, приложенный к скрытому полю, не показываем совсем.
func withoutDetails(list []Source) []Source {
	out := []Source{}
	for _, s := range list {
		if s.Field != "" && s.Field != "name_az" && s.Field != "occupation" && s.Field != "village_id" && s.Field != "biography" {
			continue
		}
		s.Field, s.Page, s.Claim = "", "", ""
		out = append(out, s)
	}
	return out
}

type FamilyRef struct {
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	Village     string `json:"village"`
	VillageSlug string `json:"village_slug"`
	Rayon       string `json:"rayon"`
	Founder     string `json:"founder"`
	Members     int    `json:"members"`
	Fact        string `json:"fact"`
}

func (s *Site) families(ctx context.Context, lang, where string, args ...any) ([]FamilyRef, error) {
	return collect[FamilyRef](ctx, s.q(), "SELECT f.slug, "+tr("family", "f", "name_az", lang)+", coalesce("+tr("village", "v", "name_az", lang)+", ''), coalesce(v.slug, ''), coalesce("+tr("rayon", "r", "name_az", lang)+
		", ''), coalesce((SELECT p.name_az FROM person p WHERE p.id = f.root_person_id AND "+s.vis("p")+"), ''), (SELECT count(*) FROM person p WHERE p.family_id = f.id AND "+s.vis("p")+" AND NOT "+s.protected()+
		"), f.fact_status::text FROM family f LEFT JOIN village v ON v.id = f.village_id AND "+s.vis("v")+" LEFT JOIN rayon r ON r.id = v.rayon_id WHERE "+s.familyVis()+" AND "+where+" ORDER BY f.id", args...)
}

func (s *Site) Families(ctx context.Context, lang string) ([]FamilyRef, error) {
	return s.families(ctx, lang, "true")
}

// familyVis: род назван по основателю, поэтому без согласия живого основателя весь род скрыт.
func (s *Site) familyVis() string {
	return "(" + s.vis("f") + " AND NOT EXISTS (SELECT 1 FROM person p WHERE p.id = f.root_person_id AND " + s.protected() + "))"
}

type TreeNode struct {
	ID   int64  `json:"id"`
	Slug string `json:"slug"`
	Name string `json:"name"`
	Born *int   `json:"born"`
	Died *int   `json:"died"`
	Fact string `json:"fact"`
}

type TreeLink struct {
	Kind string `json:"kind"`
	A    int64  `json:"a"`
	B    int64  `json:"b"`
	Fact string `json:"fact"`
}

type Family struct {
	FamilyRef
	Description string     `json:"description"`
	Root        int64      `json:"root"`
	Nodes       []TreeNode `json:"nodes"`
	Links       []TreeLink `json:"links"`
	Kin         Kin        `json:"kin"`
	Hidden      int        `json:"hidden"` // сколько родственников скрыто без согласия
	Sources     []Source   `json:"sources"`
}

// Family строит дерево из связей: род это основатель, его потомки, их супруги и все записанные в род.
func (s *Site) Family(ctx context.Context, lang, slug string) (Family, error) {
	var out Family
	list, err := s.families(ctx, lang, "f.slug = $1", slug)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, postgres.ErrNotFound
	}
	out.FamilyRef = list[0]
	var id int64
	var root *int64
	if err := s.q().QueryRow(ctx, "SELECT f.id, "+tr("family", "f", "description", lang)+", f.root_person_id FROM family f WHERE f.slug = $1", slug).Scan(&id, &out.Description, &root); err != nil {
		return out, err
	}
	rows, err := s.q().Query(ctx, `WITH RECURSIVE kin AS (SELECT * FROM kinship k WHERE `+s.vis("k")+`),
		line(id) AS (
			SELECT p.id FROM person p WHERE p.family_id = $1 OR p.id = $2
			UNION SELECT k.person_b FROM kin k JOIN line ON k.kind = 'parent' AND k.person_a = line.id
		), member(id) AS (
			SELECT id FROM line
			UNION SELECT CASE WHEN k.person_a = line.id THEN k.person_b ELSE k.person_a END FROM kin k JOIN line ON k.kind = 'spouse' AND line.id IN (k.person_a, k.person_b)
		)
		SELECT p.id, p.slug, `+tr("person", "p", "name_az", lang)+`, p.born_year, p.died_year, p.fact_status::text, `+s.protected()+`
		FROM person p JOIN member ON member.id = p.id WHERE `+s.vis("p")+` ORDER BY p.born_year NULLS LAST, p.id`, id, root)
	if err != nil {
		return out, err
	}
	shown := []int64{}
	out.Nodes = []TreeNode{}
	var n TreeNode
	var hidden bool
	if _, err := pgx.ForEachRow(rows, []any{&n.ID, &n.Slug, &n.Name, &n.Born, &n.Died, &n.Fact, &hidden}, func() error {
		if hidden {
			out.Hidden++
			return nil
		}
		if root != nil && n.ID == *root {
			out.Root = n.ID
		}
		shown = append(shown, n.ID)
		out.Nodes = append(out.Nodes, TreeNode{ID: n.ID, Slug: n.Slug, Name: n.Name, Born: clone(n.Born), Died: clone(n.Died), Fact: n.Fact})
		return nil
	}); err != nil {
		return out, err
	}
	if out.Links, err = collect[TreeLink](ctx, s.q(), "SELECT k.kind, k.person_a, k.person_b, k.fact_status::text FROM kinship k WHERE "+s.vis("k")+" AND k.person_a = ANY($1) AND k.person_b = ANY($1) ORDER BY k.id", shown); err != nil {
		return out, err
	}
	if out.Kin, err = s.kin(ctx, lang, "k.person_a = ANY($1) AND k.person_b = ANY($1)", shown); err != nil {
		return out, err
	}
	out.Sources, err = s.sources(ctx, "family", id)
	return out, err
}

func clone(p *int) *int {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

type Hit struct {
	Type  string `json:"type"`
	Title string `json:"title"`
	Note  string `json:"note"`
	Path  string `json:"path"`
}

// Search ищет по сёлам, людям, родам, статьям, словам, местам и документам. Опечатки прощает pg_trgm.
func (s *Site) Search(ctx context.Context, lang, query string) ([]Hit, error) {
	part := func(kind, entity, t, title, keys, note, path, from string) string {
		return fmt.Sprintf(`SELECT '%s' AS type, %s AS title, coalesce(%s, '') AS note, %s AS path, goyce_norm(%s) AS key FROM %s WHERE %s`, kind, tr(entity, t, title, lang), note, path, keys, from, s.vis(t))
	}
	village := " LEFT JOIN village v ON v.id = %s.village_id AND " + s.vis("v")
	sql := "WITH d AS (" +
		part("village", "village", "v", "name_az", "v.name_az || ' ' || v.name_current || ' ' || array_to_string(v.aliases, ' ') || ' ' || coalesce((SELECT string_agg(n.name, ' ') FROM village_name n WHERE n.village_id = v.id AND "+s.vis("n")+"), '')", "r.name_az", "'/kend/' || v.slug", "village v JOIN rayon r ON r.id = v.rayon_id") +
		" UNION ALL " + part("person", "person", "p", "name_az", "p.name_az", "concat_ws(', ', nullif(p.occupation, ''), v.name_az)", "'/insan/' || p.slug", "person p"+fmt.Sprintf(village, "p")) +
		" UNION ALL " + part("family", "family", "f", "name_az", "f.name_az", "v.name_az", "'/nesil/' || f.slug", "family f"+fmt.Sprintf(village, "f")) + " AND " + s.familyVis() +
		" UNION ALL " + part("article", "article", "a", "title_az", "a.title_az || ' ' || a.author_name", "a.author_name", "'/yazi/' || a.slug", "article a") +
		" UNION ALL " + part("place", "place", "c", "name_az", "c.name_az", "v.name_az", "'/yer/' || c.slug", "place c"+fmt.Sprintf(village, "c")) +
		" UNION ALL " + part("document", "document", "o", "title_az", "o.title_az", "o.date_label", "'/sened/' || o.slug", "document o") +
		" UNION ALL " + part("word", "dialect_word", "w", "word", "w.word", "w.meaning", "'/medeniyyet/sive?q=' || w.word", "dialect_word w") +
		`), k AS (SELECT goyce_norm($1) AS q)
		SELECT type, title, note, path FROM d, k WHERE k.q <> '' AND (position(k.q IN d.key) > 0 OR word_similarity(k.q, d.key) > 0.45)
		ORDER BY (d.key = k.q) DESC, (position(k.q IN d.key) = 1) DESC, (position(k.q IN d.key) > 0) DESC, similarity(k.q, goyce_norm(d.title)) DESC, title LIMIT 40`
	return collect[Hit](ctx, s.q(), sql, clip(query))
}
