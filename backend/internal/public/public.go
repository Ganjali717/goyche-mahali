// Package public собирает данные публичного сайта. Всё, что нельзя показывать читателю, отсекается здесь.
package public

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

type Site struct {
	Store          *postgres.Store
	ShowUnreviewed bool
	CaptchaKey     string
	Now            func() time.Time
}

func (s *Site) q() postgres.Q { return s.Store.Pool }

func (s *Site) year() int {
	if s.Now != nil {
		return s.Now().Year()
	}
	return time.Now().Year()
}

// vis: условие видимости материала на сайте. t — имя таблицы в запросе.
func (s *Site) vis(t string) string {
	return "(" + t + ".status = 'published'" + s.fact(t) + ")"
}

func (s *Site) fact(t string) string {
	if s.ShowUnreviewed {
		return ""
	}
	return " AND " + t + ".fact_status <> 'yoxlanilir'"
}

// protected: у человека нельзя показывать год рождения и родственников. То же правило в domain.Life.Protected.
// Таблица person в запросе называется p.
func (s *Site) protected() string {
	return fmt.Sprintf("(p.consent_on IS NULL AND p.living <> 'no' AND p.died_year IS NULL AND (p.living = 'yes' OR p.born_year IS NULL OR %d - p.born_year < %d))",
		s.year(), domain.LongestLife)
}

// tr подставляет опубликованный перевод поля; без перевода остаётся азербайджанский текст.
func tr(entity, t, field, lang string) string {
	col := t + "." + field
	if lang != "ru" && lang != "en" {
		return col
	}
	return fmt.Sprintf("coalesce((SELECT tr.value FROM translation tr WHERE tr.entity_type = '%s' AND tr.entity_id = %s.id AND tr.field = '%s' AND tr.lang = '%s' AND tr.status = 'published' AND tr.value <> ''), %s)",
		entity, t, field, lang, col)
}

func collect[T any](ctx context.Context, q postgres.Q, sql string, args ...any) ([]T, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[T])
	if out == nil {
		out = []T{}
	}
	return out, err
}

func sortAz[T any](list []T, key func(T) string) {
	c := collate.New(language.Azerbaijani)
	slices.SortStableFunc(list, func(a, b T) int { return c.CompareString(key(a), key(b)) })
}

type Source struct {
	Kind       string `json:"kind"`
	Title      string `json:"title"`
	Author     string `json:"author"`
	Year       *int   `json:"year"`
	Publisher  string `json:"publisher"`
	URL        string `json:"url"`
	ArchiveRef string `json:"archive_ref"`
	License    string `json:"license"`
	Field      string `json:"field"`
	Page       string `json:"page"`
	Claim      string `json:"claim"`
}

func (s *Site) sources(ctx context.Context, entity string, id int64) ([]Source, error) {
	return collect[Source](ctx, s.q(), `SELECT s.kind, s.title, s.author, s.year, s.publisher, s.url, s.archive_ref, s.license, c.field, c.page, c.claim
		FROM citation c JOIN source s ON s.id = c.source_id WHERE c.entity_type = $1 AND c.entity_id = $2 AND s.status = 'published' ORDER BY c.id`, entity, id)
}

// Version это слова одного источника о спорном факте.
type Version struct {
	Claim string `json:"claim"`
	Title string `json:"title"`
	Page  string `json:"page"`
}

// versions собирает версии спорного факта для строк, у которых нет своей страницы с источниками. У остальных список пуст.
func versions(entity, t string) string {
	return `CASE WHEN ` + t + `.fact_status = 'disputed' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('claim', c.claim, 'title', s.title, 'page', c.page) ORDER BY c.id)
		FROM citation c JOIN source s ON s.id = c.source_id WHERE c.entity_type = '` + entity + `' AND c.entity_id = ` + t + `.id AND s.status = 'published'), '[]') ELSE '[]' END`
}

type Variant struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	Mime   string `json:"mime"`
	Width  *int   `json:"width"`
	Height *int   `json:"height"`
}

type Media struct {
	ID          int64     `json:"id"`
	Kind        string    `json:"kind"`
	Title       string    `json:"title"`
	Description string    `json:"description"`
	YouTubeID   string    `json:"youtube_id"`
	Year        *int      `json:"year"`
	DateLabel   string    `json:"date_label"`
	ThenNow     string    `json:"then_now"`
	Owner       string    `json:"owner"`
	License     string    `json:"license"`
	Duration    *int      `json:"duration_s"`
	Village     string    `json:"village"`
	VillageSlug string    `json:"village_slug"`
	Fact        string    `json:"fact"`
	Variants    []Variant `json:"variants"`
}

// media отбирает файлы. Права проверяются здесь и ещё раз при выдаче самого файла.
func (s *Site) media(ctx context.Context, lang, where string, args ...any) ([]Media, error) {
	list, err := collect[Media](ctx, s.q(), `SELECT m.id, m.kind, `+tr("media", "m", "title_az", lang)+`, `+tr("media", "m", "description", lang)+`, m.youtube_id, m.year, m.date_label, m.then_now,
		m.owner_name, m.license, m.duration_s, coalesce(v.name_az, ''), coalesce(v.slug, ''), m.fact_status::text,
		coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.name, 'url', '/media/p/' || x.key, 'mime', x.mime, 'width', x.width, 'height', x.height) ORDER BY x.width NULLS LAST)
			FROM media_variant x WHERE x.media_id = m.id AND x.is_public), '[]')
		FROM media m LEFT JOIN village v ON v.id = m.village_id AND `+s.vis("v")+`
		WHERE `+s.vis("m")+` AND m.rights = 'open' AND `+where+` ORDER BY m.year NULLS LAST, m.id LIMIT 500`, args...)
	return list, err
}

func (s *Site) mediaByID(ctx context.Context, lang string, id *int64) (*Media, error) {
	if id == nil {
		return nil, nil
	}
	list, err := s.media(ctx, lang, "m.id = $1", *id)
	if err != nil || len(list) == 0 {
		return nil, err
	}
	return &list[0], nil
}

type VillageRef struct {
	Slug      string   `json:"slug"`
	Name      string   `json:"name"`
	Current   string   `json:"current"`
	Aliases   []string `json:"aliases"`
	Rayon     string   `json:"rayon"`
	Lon       float64  `json:"lon"`
	Lat       float64  `json:"lat"`
	Elevation *int     `json:"elevation_m"`
	Lake      *float64 `json:"lake_distance_km"`
	Scene     string   `json:"scene"`
	People    int      `json:"people"`
	Fact      string   `json:"fact"`
}

type RayonRef struct {
	Slug   string `json:"slug"`
	Name   string `json:"name"`
	Center string `json:"center_now"`
	Fact   string `json:"fact"`
	People int    `json:"people"`
}

func (s *Site) villages(ctx context.Context, lang string) ([]VillageRef, error) {
	list, err := collect[VillageRef](ctx, s.q(), `SELECT v.slug, `+tr("village", "v", "name_az", lang)+`, v.name_current, v.aliases, r.slug, v.lon, v.lat, v.elevation_m, v.lake_distance_km, v.scene,
		(SELECT count(*) FROM person p WHERE p.village_id = v.id AND `+s.vis("p")+`), v.fact_status::text
		FROM village v JOIN rayon r ON r.id = v.rayon_id WHERE `+s.vis("v")+` AND `+s.vis("r"))
	sortAz(list, func(v VillageRef) string { return v.Name })
	return list, err
}

func (s *Site) rayons(ctx context.Context, lang string) ([]RayonRef, error) {
	return collect[RayonRef](ctx, s.q(), `SELECT r.slug, `+tr("rayon", "r", "name_az", lang)+`, r.center_now, r.fact_status::text,
		(SELECT count(*) FROM person p JOIN village v ON v.id = p.village_id WHERE v.rayon_id = r.id AND `+s.vis("p")+` AND `+s.vis("v")+`)
		FROM rayon r WHERE `+s.vis("r")+` ORDER BY r.sort, r.id`)
}

type MenuItem struct {
	Place string `json:"place"`
	Label string `json:"label"`
	Href  string `json:"href"`
}

type Bootstrap struct {
	Menu     []MenuItem        `json:"menu"`
	Texts    map[string]string `json:"texts"` // только то, что редактор поменял; остальное в коде сайта
	Theme    map[string]string `json:"theme"`
	Contact  map[string]string `json:"contact"`
	Rayons   []RayonRef        `json:"rayons"`
	Villages []VillageRef      `json:"villages"`
	People   int               `json:"people"`
	Captcha  string            `json:"turnstile_site_key"`
}

func (s *Site) Bootstrap(ctx context.Context, lang string) (Bootstrap, error) {
	b := Bootstrap{Captcha: s.CaptchaKey, Texts: map[string]string{}, Theme: map[string]string{}, Contact: map[string]string{}}
	var err error
	label := "label_az"
	if lang == "ru" || lang == "en" {
		label = "coalesce(nullif(label_" + lang + ", ''), label_az)"
	}
	if b.Menu, err = collect[MenuItem](ctx, s.q(), "SELECT place, "+label+", href FROM menu_item WHERE visible ORDER BY sort, id"); err != nil {
		return b, err
	}
	rows, err := s.q().Query(ctx, "SELECT key, value FROM ui_text WHERE lang = $1", lang)
	if err != nil {
		return b, err
	}
	var k, v string
	if _, err = pgx.ForEachRow(rows, []any{&k, &v}, func() error { b.Texts[k] = v; return nil }); err != nil {
		return b, err
	}
	for key, dst := range map[string]*map[string]string{"theme": &b.Theme, "contact": &b.Contact} {
		if err := s.q().QueryRow(ctx, "SELECT coalesce((SELECT value FROM setting WHERE key = $1), '{}')", key).Scan(dst); err != nil {
			return b, err
		}
	}
	if b.Rayons, err = s.rayons(ctx, lang); err != nil {
		return b, err
	}
	if b.Villages, err = s.villages(ctx, lang); err != nil {
		return b, err
	}
	return b, s.q().QueryRow(ctx, "SELECT count(*) FROM person p WHERE "+s.vis("p")).Scan(&b.People)
}

type Rayon struct {
	RayonRef
	Description string       `json:"description"`
	Villages    []VillageRef `json:"villages"`
	Sources     []Source     `json:"sources"`
}

func (s *Site) Rayon(ctx context.Context, lang, slug string) (Rayon, error) {
	var out Rayon
	var id int64
	err := s.q().QueryRow(ctx, "SELECT r.id, "+tr("rayon", "r", "description", lang)+" FROM rayon r WHERE r.slug = $1 AND "+s.vis("r"), slug).Scan(&id, &out.Description)
	if err != nil {
		return out, postgres.NotFound(err)
	}
	rayons, err := s.rayons(ctx, lang)
	if err != nil {
		return out, err
	}
	for _, r := range rayons {
		if r.Slug == slug {
			out.RayonRef = r
		}
	}
	all, err := s.villages(ctx, lang)
	if err != nil {
		return out, err
	}
	out.Villages = slices.DeleteFunc(all, func(v VillageRef) bool { return v.Rayon != slug })
	out.Sources, err = s.sources(ctx, "rayon", id)
	return out, err
}

type NameRow struct {
	Name string `json:"name"`
	Era  string `json:"era"`
	From *int   `json:"year_from"`
	To   *int   `json:"year_to"`
	Note string `json:"note"`
	Fact string `json:"fact"`

	Versions []Version `json:"versions"`
}

type PopRow struct {
	Year       int    `json:"year"`
	Total      int    `json:"total"`
	Male       *int   `json:"male"`
	Female     *int   `json:"female"`
	Households *int   `json:"households"`
	Source     string `json:"source"`
	Page       string `json:"page"`
	Fact       string `json:"fact"`
}

type PlaceRef struct {
	Slug        string   `json:"slug"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"`
	Description string   `json:"description"`
	Lon         *float64 `json:"lon"`
	Lat         *float64 `json:"lat"`
	Fact        string   `json:"fact"`
}

type Move struct {
	Village     string `json:"village"`
	VillageSlug string `json:"village_slug"`
	Destination string `json:"destination"`
	Year        *int   `json:"year"`
	Households  *int   `json:"households"`
	Note        string `json:"note"`
	Fact        string `json:"fact"`

	Versions []Version `json:"versions"`
}

type Village struct {
	VillageRef
	RayonName   string       `json:"rayon_name"`
	Description string       `json:"description"`
	Resettled   string       `json:"resettled"`
	Wikipedia   string       `json:"wikipedia_az"`
	Names       []NameRow    `json:"names"`
	Population  []PopRow     `json:"population"`
	Persons     []PersonRef  `json:"persons"`
	Families    []FamilyRef  `json:"families"`
	Places      []PlaceRef   `json:"places"`
	Media       []Media      `json:"media"`
	Articles    []ArticleRef `json:"articles"`
	Migrations  []Move       `json:"migrations"`
	Sources     []Source     `json:"sources"`
}

func (s *Site) Village(ctx context.Context, lang, slug string) (Village, error) {
	var out Village
	var id int64
	err := s.q().QueryRow(ctx, `SELECT v.id, `+tr("rayon", "r", "name_az", lang)+`, `+tr("village", "v", "description", lang)+`, `+tr("village", "v", "resettled", lang)+`, v.wikipedia_az
		FROM village v JOIN rayon r ON r.id = v.rayon_id WHERE v.slug = $1 AND `+s.vis("v")+` AND `+s.vis("r"), slug).Scan(&id, &out.RayonName, &out.Description, &out.Resettled, &out.Wikipedia)
	if err != nil {
		return out, postgres.NotFound(err)
	}
	all, err := s.villages(ctx, lang)
	if err != nil {
		return out, err
	}
	if i := slices.IndexFunc(all, func(v VillageRef) bool { return v.Slug == slug }); i >= 0 {
		out.VillageRef = all[i]
	}
	if out.Names, err = collect[NameRow](ctx, s.q(), "SELECT n.name, n.era, n.year_from, n.year_to, n.note, n.fact_status::text, "+versions("village_name", "n")+" FROM village_name n WHERE n.village_id = $1 AND "+s.vis("n")+
		" ORDER BY CASE n.era WHEN 'historical' THEN 1 WHEN 'soviet' THEN 2 ELSE 3 END, n.year_from NULLS FIRST, n.id", id); err != nil {
		return out, err
	}
	out.Names = withMainNames(out.Names, out.VillageRef)
	if out.Population, err = collect[PopRow](ctx, s.q(), `SELECT p.year, p.total, p.male, p.female, p.households, coalesce(s.title, ''), p.page, p.fact_status::text
		FROM population p LEFT JOIN source s ON s.id = p.source_id WHERE p.village_id = $1`+s.fact("p")+` ORDER BY p.year`, id); err != nil {
		return out, err
	}
	if out.Persons, err = s.persons(ctx, lang, "p.village_id = $1", id); err != nil {
		return out, err
	}
	if out.Families, err = s.families(ctx, lang, "f.village_id = $1", id); err != nil {
		return out, err
	}
	if out.Places, err = s.places(ctx, lang, "t.village_id = $1", id); err != nil {
		return out, err
	}
	if out.Media, err = s.media(ctx, lang, "m.village_id = $1", id); err != nil {
		return out, err
	}
	if out.Articles, err = s.articles(ctx, lang, "a.village_id = $1", id); err != nil {
		return out, err
	}
	if out.Migrations, err = s.moves(ctx, lang, "g.village_id = $1", id); err != nil {
		return out, err
	}
	out.Sources, err = s.sources(ctx, "village", id)
	return out, err
}

// withMainNames добавляет название из карточки села, если отдельной записи об этой эпохе нет.
func withMainNames(list []NameRow, v VillageRef) []NameRow {
	has := func(era string) bool {
		return slices.ContainsFunc(list, func(n NameRow) bool { return n.Era == era })
	}
	if !has("historical") {
		list = append([]NameRow{{Name: v.Name, Era: "historical", Fact: v.Fact, Versions: []Version{}}}, list...)
	}
	if !has("current") && v.Current != "" {
		list = append(list, NameRow{Name: v.Current, Era: "current", Fact: v.Fact, Versions: []Version{}})
	}
	return list
}

func (s *Site) places(ctx context.Context, lang, where string, args ...any) ([]PlaceRef, error) {
	return collect[PlaceRef](ctx, s.q(), "SELECT t.slug, "+tr("place", "t", "name_az", lang)+", t.kind, "+tr("place", "t", "description", lang)+", t.lon, t.lat, t.fact_status::text FROM place t WHERE "+s.vis("t")+" AND "+where+" ORDER BY t.kind, t.name_az", args...)
}

func (s *Site) moves(ctx context.Context, lang, where string, args ...any) ([]Move, error) {
	return collect[Move](ctx, s.q(), "SELECT "+tr("village", "v", "name_az", lang)+", v.slug, "+tr("migration", "g", "destination", lang)+", g.year, g.households, "+tr("migration", "g", "note", lang)+
		", g.fact_status::text, "+versions("migration", "g")+" FROM migration g JOIN village v ON v.id = g.village_id WHERE "+s.vis("g")+" AND "+s.vis("v")+" AND "+where+" ORDER BY g.year NULLS LAST, v.name_az", args...)
}

type Place struct {
	PlaceRef
	Village     string   `json:"village"`
	VillageSlug string   `json:"village_slug"`
	Sources     []Source `json:"sources"`
}

func (s *Site) Place(ctx context.Context, lang, slug string) (Place, error) {
	var out Place
	list, err := s.places(ctx, lang, "t.slug = $1", slug)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, postgres.ErrNotFound
	}
	out.PlaceRef = list[0]
	var id int64
	if err := s.q().QueryRow(ctx, "SELECT t.id, coalesce(v.name_az, ''), coalesce(v.slug, '') FROM place t LEFT JOIN village v ON v.id = t.village_id AND "+s.vis("v")+" WHERE t.slug = $1", slug).Scan(&id, &out.Village, &out.VillageSlug); err != nil {
		return out, err
	}
	out.Sources, err = s.sources(ctx, "place", id)
	return out, err
}

// clip режет слишком длинный запрос поиска.
func clip(s string) string {
	r := []rune(strings.TrimSpace(s))
	return string(r[:min(len(r), 100)])
}
