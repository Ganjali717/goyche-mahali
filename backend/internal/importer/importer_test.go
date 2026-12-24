package importer_test

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/importer"
	"github.com/Ganjali717/goyche-mahali/backend/internal/testdb"
)

func load(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile("../../../data/goyce-db.json")
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func run(t *testing.T, s *postgres.Store, data string) *importer.Report {
	t.Helper()
	r, err := importer.Run(context.Background(), s, strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func one[T any](t *testing.T, s *postgres.Store, sql string, args ...any) T {
	t.Helper()
	var v T
	if err := s.Pool.QueryRow(context.Background(), sql, args...).Scan(&v); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return v
}

func TestImportLoadsEverythingAndIsIdempotent(t *testing.T) {
	s, data := testdb.New(t), load(t)
	r := run(t, s, data)
	if len(r.Errors) > 0 {
		t.Fatalf("ошибки импорта: %v", r.Errors)
	}
	for entity, want := range map[string]int{"rayon": 5, "village": 104, "population": 700, "person": 222, "family": 17, "kinship": 27} {
		if got := one[int](t, s, "SELECT count(*) FROM "+entity); got != want {
			t.Errorf("%s: %d, ждали %d", entity, got, want)
		}
	}
	if n := one[int](t, s, "SELECT count(*) FROM person WHERE fact_status <> 'yoxlanilir'"); n != 0 {
		t.Errorf("импорт отметил проверенными %d человек", n)
	}
	if n := one[int](t, s, "SELECT count(*) FROM village v WHERE NOT EXISTS (SELECT 1 FROM citation c WHERE c.entity_type = 'village' AND c.entity_id = v.id)"); n != 0 {
		t.Errorf("сёл без источника: %d", n)
	}
	if n := one[int](t, s, "SELECT count(*) FROM person WHERE living = 'yes' AND born_year IS NOT NULL"); n != 0 {
		t.Errorf("у живых записан год рождения: %d", n)
	}
	for entity, c := range run(t, s, data).Counts {
		if c.Created+c.Updated+c.Kept != 0 {
			t.Errorf("повторный импорт изменил %s: %+v", entity, *c)
		}
	}
}

func TestImportKeepsEditorsWork(t *testing.T) {
	ctx := context.Background()
	s, data := testdb.New(t), load(t)
	run(t, s, data)
	e, _ := domain.FindEntity("village")
	id := one[int64](t, s, "SELECT id FROM village WHERE wikidata = 'Q2635853'")
	it, err := postgres.GetItem(ctx, s.Pool, e, id, false)
	if err != nil {
		t.Fatal(err)
	}
	it.Data["name_current"] = "Redaktorun adı"
	content := &app.Content{Store: s}
	if _, err := content.Save(ctx, domain.System("Redaktor"), e, id, app.SaveInput{Version: it.Version, Data: it.Data}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Pool.Exec(ctx, "UPDATE population SET total = 97 WHERE village_id = $1 AND year = 1831", id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Pool.Exec(ctx, "DELETE FROM population WHERE village_id = $1 AND year = 1873", id); err != nil {
		t.Fatal(err)
	}

	// в источнике поменялись и поле, которое правил редактор, и поле, которого он не касался
	changed := strings.Replace(data, `"Vaghashen"`, `"Vagashen"`, 1)
	changed = strings.Replace(changed, `"lat": 40.13664`, `"lat": 40.13665`, 1)
	if changed == data {
		t.Fatal("данные теста не изменились")
	}
	run(t, s, changed)

	if got := one[string](t, s, "SELECT name_current FROM village WHERE id = $1", id); got != "Redaktorun adı" {
		t.Errorf("правка редактора затёрта: %q", got)
	}
	if got := one[float64](t, s, "SELECT lat FROM village WHERE id = $1", id); got != 40.13665 {
		t.Errorf("нетронутое поле не обновилось: %v", got)
	}
	if got := one[int](t, s, "SELECT total FROM population WHERE village_id = $1 AND year = 1831", id); got != 97 {
		t.Errorf("население затёрто: %d", got)
	}
	if got := one[int](t, s, "SELECT count(*) FROM population WHERE village_id = $1 AND year = 1873", id); got != 0 {
		t.Error("импорт вернул строку, которую удалил редактор")
	}
}

func TestBadRecordDoesNotStopTheRest(t *testing.T) {
	s := testdb.New(t)
	r := run(t, s, `{"rayons":[{"slug":"kever","name_az":"Kəvər"}],"villages":[
		{"wikidata":"Q1","name_az":"Yaxşı","lon":45.1,"lat":40.3,"rayon":"kever","population":[{"year":1897,"total":10}]},
		{"wikidata":"Q2","name_az":"Rayonsuz","lon":45.1,"lat":40.3,"rayon":"yoxdur"},
		{"wikidata":"Q3","name_az":"Uzaqda","lon":10,"lat":40.3,"rayon":"kever"},
		{"wikidata":"Q4","name_az":"Mənfi","lon":45.1,"lat":40.3,"rayon":"kever","population":[{"year":1897,"total":-5}]}]}`)
	if len(r.Errors) != 3 {
		t.Errorf("ошибок %d, ждали 3: %v", len(r.Errors), r.Errors)
	}
	if n := one[int](t, s, "SELECT count(*) FROM village"); n != 1 {
		t.Errorf("сёл %d, ждали 1", n)
	}
}
