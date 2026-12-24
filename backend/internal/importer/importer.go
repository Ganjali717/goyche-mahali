package importer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"reflect"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

type Count struct {
	Created   int `json:"created"`
	Updated   int `json:"updated"`
	Unchanged int `json:"unchanged"`
	Kept      int `json:"kept"` // поле изменил редактор, импорт его не тронул
}

type Report struct {
	Counts   map[string]*Count `json:"counts"`
	Warnings []string          `json:"warnings"`
	Errors   []string          `json:"errors"`
}

func (r *Report) count(entity string) *Count {
	if r.Counts[entity] == nil {
		r.Counts[entity] = &Count{}
	}
	return r.Counts[entity]
}

type run struct {
	tx     pgx.Tx
	report *Report
	actor  domain.Actor

	source   map[string]int64 // ключ источника → id
	rayon    map[string]int64
	village  map[string]int64
	person   map[string]int64 // wikidata или ключ узла дерева → id
	byName   map[string][]personIn
	thisYear int
}

type cite struct{ source, field, page string }

// Run импортирует файл одной транзакцией. Ошибка в одной записи не мешает остальным и попадает в отчёт.
func Run(ctx context.Context, store *postgres.Store, r io.Reader) (*Report, error) {
	f, err := read(r)
	if err != nil {
		return nil, err
	}
	report := &Report{Counts: map[string]*Count{}, Warnings: []string{}, Errors: []string{}}
	err = store.Tx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext('goyce.import'))"); err != nil {
			return err
		}
		x := &run{tx: tx, report: report, actor: domain.System("İdxal"), source: map[string]int64{}, rayon: map[string]int64{}, village: map[string]int64{},
			person: map[string]int64{}, byName: map[string][]personIn{}, thisYear: time.Now().Year()}
		return x.all(ctx, f)
	})
	return report, err
}

func (x *run) all(ctx context.Context, f file) error {
	steps := []func() error{
		func() error { return x.sources(ctx) },
		func() error { return x.rayons(ctx, f.Rayons) },
		func() error { return x.villages(ctx, f.Villages) },
		func() error { return x.people(ctx, f.People) },
		func() error { return x.trees(ctx, f.Trees) },
		func() error { return x.history(ctx) },
	}
	for _, step := range steps {
		if err := step(); err != nil {
			return err
		}
	}
	return nil
}

// try выполняет запись отдельно от остальных: плохая строка попадает в отчёт, хорошие сохраняются.
func (x *run) try(ctx context.Context, what string, f func() error) error {
	if _, err := x.tx.Exec(ctx, "SAVEPOINT rec"); err != nil {
		return err
	}
	if err := f(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		x.report.Errors = append(x.report.Errors, what+": "+err.Error())
		_, err = x.tx.Exec(ctx, "ROLLBACK TO SAVEPOINT rec")
		return err
	}
	_, err := x.tx.Exec(ctx, "RELEASE SAVEPOINT rec")
	return err
}

func entity(name string) domain.Entity {
	e, ok := domain.FindEntity(name)
	if !ok {
		panic("нет сущности " + name)
	}
	return e
}

// normalise приводит данные импорта к тому виду, в котором их хранит база,
// иначе лишний пробел в источнике выглядел бы как правка редактора.
func normalise(e domain.Entity, want map[string]any) (map[string]any, error) {
	clean, err := e.Clean(maps.Clone(want), func(s string) string { return s })
	if err != nil {
		return nil, err
	}
	out := map[string]any{}
	for k, v := range want { // Clean дополняет пустые поля, импорт отвечает только за свои
		if c, ok := clean[k]; ok {
			v = c
		}
		out[k] = v
	}
	b, err := json.Marshal(out)
	if err != nil {
		return nil, err
	}
	out = map[string]any{}
	return out, json.Unmarshal(b, &out)
}

// put создаёт или обновляет материал. want содержит только поля, которые знает импорт.
// Поле обновляется, если его значение с прошлого импорта никто не менял.
func (x *run) put(ctx context.Context, e domain.Entity, key, keyCol string, want map[string]any, cites []cite) (int64, error) {
	want, err := normalise(e, want)
	if err != nil {
		return 0, err
	}
	var id int64
	var raw []byte
	err = x.tx.QueryRow(ctx, "SELECT entity_id, snapshot FROM import_state WHERE entity_type = $1 AND key = $2", e.Name, key).Scan(&id, &raw)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		id, err = x.create(ctx, e, key, keyCol, want, cites)
	case err == nil:
		var last map[string]any
		if err := json.Unmarshal(raw, &last); err != nil {
			return 0, err
		}
		err = x.refresh(ctx, e, id, want, last)
	}
	if err != nil {
		return 0, err
	}
	_, err = x.tx.Exec(ctx, `INSERT INTO import_state (entity_type, key, entity_id, snapshot) VALUES ($1, $2, $3, $4)
		ON CONFLICT (entity_type, key) DO UPDATE SET snapshot = excluded.snapshot, imported_at = now()`, e.Name, key, id, want)
	return id, err
}

func (x *run) create(ctx context.Context, e domain.Entity, key, keyCol string, want map[string]any, cites []cite) (int64, error) {
	data := maps.Clone(want)
	var err error
	if e.Slug != "" {
		title, _ := data[e.Slug].(string)
		base, _ := data["slug"].(string)
		if base == "" {
			base = domain.Slug(title)
		}
		if data["slug"], err = postgres.FreeSlug(ctx, x.tx, e, base, 0); err != nil {
			return 0, err
		}
	}
	id, err := postgres.InsertItem(ctx, x.tx, e, data, domain.StatusPublished, domain.FactYoxlanilir, x.actor, keyCol, key)
	if err != nil {
		return 0, err
	}
	list := make([]postgres.Citation, len(cites))
	for i, c := range cites {
		list[i] = postgres.Citation{SourceID: x.source[c.source], Field: c.field, Page: c.page}
	}
	if err := postgres.ReplaceCitations(ctx, x.tx, e.Name, id, list, x.actor); err != nil {
		return 0, err
	}
	x.report.count(e.Name).Created++
	return id, x.revision(ctx, e, id)
}

func (x *run) refresh(ctx context.Context, e domain.Entity, id int64, want, last map[string]any) error {
	it, err := postgres.GetItem(ctx, x.tx, e, id, true)
	if err != nil {
		return err
	}
	set := map[string]any{}
	kept := false
	for k, v := range want {
		now := it.Data[k]
		if reflect.DeepEqual(now, v) || (now == nil && v == "") || (now == "" && v == nil) {
			continue
		}
		if old, known := last[k]; known && reflect.DeepEqual(old, v) {
			kept = true // источник не изменился, значит расхождение внёс редактор
			continue
		} else if known && !reflect.DeepEqual(old, now) {
			kept = true
			x.report.Warnings = append(x.report.Warnings, fmt.Sprintf("%s «%s»: поле %s изменилось и в источнике, и у редактора; оставлена версия редактора", e.Name, it.Title, k))
			continue
		}
		set[k] = v
	}
	c := x.report.count(e.Name)
	switch {
	case len(set) > 0:
		c.Updated++
		if _, err := postgres.UpdateItem(ctx, x.tx, e, id, set, it.Status, it.Fact, x.actor); err != nil {
			return err
		}
		return x.revision(ctx, e, id)
	case kept:
		c.Kept++
	default:
		c.Unchanged++
	}
	return nil
}

func (x *run) revision(ctx context.Context, e domain.Entity, id int64) error {
	it, err := postgres.GetItem(ctx, x.tx, e, id, false)
	if err != nil {
		return err
	}
	cites, err := postgres.Citations(ctx, x.tx, e.Name, id)
	if err != nil {
		return err
	}
	return postgres.SaveRevision(ctx, x.tx, e.Name, id, it.Version, "import", postgres.Snapshot{Data: it.Data, Status: it.Status, Fact: it.Fact, Citations: cites}, x.actor)
}

func (x *run) sources(ctx context.Context) error {
	for _, s := range []struct {
		key  string
		data map[string]any
	}{
		{"wikidata", map[string]any{"title": "Vikidata", "kind": "site", "url": "https://www.wikidata.org", "license": "CC0"}},
		{"geonames", map[string]any{"title": "GeoNames", "kind": "site", "url": "https://www.geonames.org", "license": "CC BY 4.0"}},
		{"aliyeva-2024", map[string]any{"title": "«Filologiya məsələləri», 2024, № 6", "kind": "article", "author": "S. Əliyeva", "year": 2024, "publisher": "Filologiya məsələləri"}},
		{"dede-alesker", map[string]any{"title": "dede-alesker.com, «Həyatı və yaradıcılığı»", "kind": "site", "url": "https://dede-alesker.com"}},
	} {
		id, err := x.put(ctx, entity("source"), s.key, "key", s.data, nil)
		if err != nil {
			return fmt.Errorf("источник %s: %w", s.key, err)
		}
		x.source[s.key] = id
	}
	return nil
}

// Нынешние центры районов взяты из макета.
var centres = map[string]string{"basarkecer": "Vardenis", "qaranliq": "Martuni", "kever": "Qavar", "sevan": "Sevan", "cemberek": "Çambarak"}

func (x *run) rayons(ctx context.Context, list []rayonIn) error {
	for i, r := range list {
		if err := x.try(ctx, "район "+r.Slug, func() error {
			id, err := x.put(ctx, entity("rayon"), r.Slug, "", map[string]any{"name_az": r.Name, "slug": r.Slug, "center_now": centres[r.Slug], "sort": i + 1}, nil)
			x.rayon[r.Slug] = id
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

func (x *run) villages(ctx context.Context, list []villageIn) error {
	twins := map[string]int{}
	for _, v := range list {
		twins[domain.Norm(v.Name)]++
	}
	for _, v := range list {
		if err := x.try(ctx, fmt.Sprintf("село %s (%s)", v.Name, v.Wikidata), func() error {
			rayon, ok := x.rayon[v.Rayon]
			if !ok {
				return fmt.Errorf("неизвестный район %q", v.Rayon)
			}
			slug := domain.Slug(v.Name)
			if twins[domain.Norm(v.Name)] > 1 { // два Başkənd: адреса должны различаться понятно
				slug += "-" + v.Rayon
			}
			id, err := x.put(ctx, entity("village"), v.Wikidata, "wikidata", map[string]any{
				"name_az": v.Name, "slug": slug, "rayon_id": rayon, "name_current": v.Current, "aliases": v.Aliases, "lon": v.Lon, "lat": v.Lat,
				"elevation_m": v.Elevation, "lake_distance_km": v.Lake, "wikipedia_az": v.Wikipedia, "scene": v.Wikidata,
			}, []cite{{"wikidata", "", v.Wikidata}, {"geonames", "aliases", ""}})
			if err != nil {
				return err
			}
			x.village[v.Wikidata] = id
			return x.population(ctx, id, v)
		}); err != nil {
			return err
		}
	}
	return nil
}

func (x *run) population(ctx context.Context, village int64, v villageIn) error {
	changed := false
	c := x.report.count("population")
	for _, p := range v.Pop {
		key := fmt.Sprintf("%s:%d", v.Wikidata, p.Year)
		var last struct {
			Total int `json:"total"`
		}
		var raw []byte
		err := x.tx.QueryRow(ctx, "SELECT snapshot FROM import_state WHERE entity_type = 'population' AND key = $1", key).Scan(&raw)
		if errors.Is(err, pgx.ErrNoRows) {
			tag, err := x.tx.Exec(ctx, `INSERT INTO population (village_id, year, total, source_id, page, imported) VALUES ($1, $2, $3, $4, $5, true) ON CONFLICT (village_id, year) DO NOTHING`,
				village, p.Year, p.Total, x.source["wikidata"], v.Wikidata)
			if err != nil {
				return fmt.Errorf("население %d: %w", p.Year, err)
			}
			if tag.RowsAffected() == 1 {
				c.Created++
				changed = true
			} else {
				c.Kept++
			}
		} else if err != nil {
			return err
		} else {
			if err := json.Unmarshal(raw, &last); err != nil {
				return err
			}
			if last.Total == p.Total {
				c.Unchanged++
				continue
			}
			tag, err := x.tx.Exec(ctx, "UPDATE population SET total = $3 WHERE village_id = $1 AND year = $2 AND total = $4", village, p.Year, p.Total, last.Total)
			if err != nil {
				return fmt.Errorf("население %d: %w", p.Year, err)
			}
			if tag.RowsAffected() == 1 {
				c.Updated++
				changed = true
			} else {
				c.Kept++
			}
		}
		if _, err := x.tx.Exec(ctx, `INSERT INTO import_state (entity_type, key, entity_id, snapshot) VALUES ('population', $1, $2, $3)
			ON CONFLICT (entity_type, key) DO UPDATE SET snapshot = excluded.snapshot, imported_at = now()`, key, village, map[string]int{"total": p.Total}); err != nil {
			return err
		}
	}
	if !changed {
		return nil
	}
	_, err := postgres.BumpPopulation(ctx, x.tx, village, "import", x.actor)
	return err
}

func (x *run) people(ctx context.Context, list []personIn) error {
	for _, p := range list {
		x.byName[p.Name] = append(x.byName[p.Name], p)
		if err := x.try(ctx, fmt.Sprintf("человек %s (%s)", p.Name, p.Wikidata), func() error {
			village, ok := x.village[p.Village]
			if !ok {
				return fmt.Errorf("неизвестное село %q", p.Village)
			}
			living := "no"
			switch {
			case p.Living:
				living = "yes"
			case p.DeathUnknown && x.thisYear-int(p.Born) < domain.LongestLife:
				living = "unknown"
			}
			id, err := x.put(ctx, entity("person"), p.Wikidata, "wikidata", map[string]any{
				"name_az": p.Name, "born_year": p.Born.value(), "died_year": p.Died.value(), "living": living, "occupation": p.Occupation, "village_id": village,
			}, []cite{{"wikidata", "", p.Wikidata}})
			x.person[p.Wikidata] = id
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

// history: тексты о выселениях из макета. Они тоже ждут проверки редактором.
func (x *run) history(ctx context.Context) error {
	for _, h := range []struct {
		key, title, body string
		from, to         any
		label            string
		cites            []cite
	}{
		{"1918", "Birinci köç", "<p>Mahalın azərbaycanlı əhalisi yurdunu tərk etməyə məcbur olur. Aşıq Ələsgər iki ilə yaxın Kəlbəcərdə yaşayır.</p>", 1918, 1920, "1918–1920", []cite{{"dede-alesker", "", ""}}},
		{"1948", "Köçürmə", "<p>Köçürmə haqqında mətn arxiv sənədləri ilə təsdiqlənəndən sonra dərc olunacaq.</p>", 1948, 1953, "1948–1953", nil},
		{"1988", "Son köç", "<p>Son köç haqqında mətn sənədlər və şahid xatirələri ilə təsdiqlənəndən sonra dərc olunacaq.</p>", 1988, nil, "1988", nil},
	} {
		if err := x.try(ctx, "событие "+h.key, func() error {
			_, err := x.put(ctx, entity("event"), h.key, "key", map[string]any{"title_az": h.title, "body": h.body, "date_label": h.label, "year_from": h.from, "year_to": h.to, "featured": true}, h.cites)
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// Print выводит отчёт для человека.
func (r *Report) Print(w io.Writer) {
	for _, k := range sortedKeys(r.Counts) {
		c := r.Counts[k]
		_, _ = fmt.Fprintf(w, "%-12s создано %d, обновлено %d, без изменений %d, оставлена версия редактора %d\n", k, c.Created, c.Updated, c.Unchanged, c.Kept)
	}
	for _, s := range r.Warnings {
		_, _ = fmt.Fprintln(w, "предупреждение:", s)
	}
	for _, s := range r.Errors {
		_, _ = fmt.Fprintln(w, "ошибка:", s)
	}
}
