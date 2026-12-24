package public_test

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/importer"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
	"github.com/Ganjali717/goyche-mahali/backend/internal/testdb"
)

var ctx = context.Background()

func site(t *testing.T, show bool) *public.Site {
	t.Helper()
	s := testdb.New(t)
	f, err := os.Open("../../../data/goyce-db.json")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	if _, err := importer.Run(ctx, s, f); err != nil {
		t.Fatal(err)
	}
	return &public.Site{Store: s, ShowUnreviewed: show, Now: func() time.Time { return time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC) }}
}

func exec(t *testing.T, s *public.Site, sql string, args ...any) {
	t.Helper()
	if _, err := s.Store.Pool.Exec(ctx, sql, args...); err != nil {
		t.Fatal(err)
	}
}

func must[T any](t *testing.T) func(v T, err error) T {
	return func(v T, err error) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
}

func TestSiteShowsImportedData(t *testing.T) {
	s := site(t, true)
	b := must[public.Bootstrap](t)(s.Bootstrap(ctx, "az"))
	if len(b.Rayons) != 5 || len(b.Villages) != 104 || b.People != 222 {
		t.Fatalf("районов %d, сёл %d, людей %d", len(b.Rayons), len(b.Villages), b.People)
	}
	for _, v := range b.Villages { // страница каждого села должна открываться
		full := must[public.Village](t)(s.Village(ctx, "az", v.Slug))
		if full.Name != v.Name || full.RayonName == "" || len(full.Persons) != v.People {
			t.Errorf("%s: страница неполная", v.Slug)
		}
	}
	for _, f := range must[[]public.FamilyRef](t)(s.Families(ctx, "az")) {
		must[public.Family](t)(s.Family(ctx, "az", f.Slug))
	}
}

func TestUnreviewedIsHiddenWhenSwitchedOff(t *testing.T) {
	s := site(t, false)
	b := must[public.Bootstrap](t)(s.Bootstrap(ctx, "az"))
	if len(b.Villages) != 0 || b.People != 0 {
		t.Fatalf("непроверенное видно: сёл %d, людей %d", len(b.Villages), b.People)
	}
	if _, err := s.Village(ctx, "az", "agkilse"); !errors.Is(err, postgres.ErrNotFound) {
		t.Errorf("страница непроверенного села: %v", err)
	}
	if hits := must[[]public.Hit](t)(s.Search(ctx, "az", "Ağkilsə")); len(hits) != 0 {
		t.Errorf("поиск выдал непроверенное: %v", hits)
	}
	exec(t, s, "UPDATE rayon SET fact_status = 'verified'")
	exec(t, s, "UPDATE village SET fact_status = 'verified' WHERE slug = 'agkilse'")
	v := must[public.Village](t)(s.Village(ctx, "az", "agkilse"))
	if len(v.Population) != 0 || len(v.Persons) != 0 {
		t.Error("у проверенного села видны непроверенные цифры или люди")
	}
}

func TestDraftsNeverLeak(t *testing.T) {
	s := site(t, true)
	exec(t, s, "UPDATE village SET status = 'archived' WHERE slug = 'agkilse'")
	exec(t, s, "UPDATE person SET status = 'draft' WHERE slug = 'asiq-elesger'")
	if _, err := s.Village(ctx, "az", "agkilse"); !errors.Is(err, postgres.ErrNotFound) {
		t.Errorf("архивное село открылось: %v", err)
	}
	p := must[public.Person](t)(s.Person(ctx, "az", "coban-mehemmed"))
	if p.Village != "" || p.VillageSlug != "" {
		t.Error("ссылка на архивное село осталась у человека")
	}
	father := must[public.Person](t)(s.Person(ctx, "az", "sair-almemmed"))
	if slices.ContainsFunc(father.Children, func(c public.PersonRef) bool { return c.Slug == "asiq-elesger" }) {
		t.Error("черновик виден среди детей")
	}
	for _, h := range must[[]public.Hit](t)(s.Search(ctx, "az", "Ələsgər")) {
		if h.Path == "/insan/asiq-elesger" {
			t.Error("черновик найден поиском")
		}
	}
}

func TestLivingPeopleNeedConsent(t *testing.T) {
	s := site(t, true)
	// у живого человека есть год рождения и отец
	exec(t, s, "UPDATE person SET born_year = 1950 WHERE slug = 'azer-kerimov'")
	son := must[public.Person](t)(s.Person(ctx, "az", "azer-kerimov"))
	if !son.Private || son.Born != nil || len(son.Parents) != 0 || son.Family != nil {
		t.Fatalf("данные живого человека открыты: %+v", son)
	}
	hasSon := func(l []public.PersonRef) bool {
		return slices.ContainsFunc(l, func(p public.PersonRef) bool { return p.Slug == "azer-kerimov" })
	}
	if father := must[public.Person](t)(s.Person(ctx, "az", "qemgin-fezi")); hasSon(father.Children) {
		t.Error("живой сын виден на странице отца")
	}
	tree := must[public.Family](t)(s.Family(ctx, "az", "mesedi-qasim-nesli"))
	if slices.ContainsFunc(tree.Nodes, func(n public.TreeNode) bool { return n.Slug == "azer-kerimov" }) || tree.Hidden != 1 {
		t.Errorf("живой человек в дереве, скрыто %d", tree.Hidden)
	}
	// источник не должен выдать то, что скрыто
	exec(t, s, `INSERT INTO citation (source_id, entity_type, entity_id, field, page, claim)
		SELECT (SELECT min(id) FROM source), 'person', p.id, f, 's. 5', 'təvəllüdü 1950' FROM person p, unnest(ARRAY['', 'born_year', 'family_id']) f WHERE p.slug = 'azer-kerimov'`)
	for _, src := range must[public.Person](t)(s.Person(ctx, "az", "azer-kerimov")).Sources {
		if src.Claim != "" || src.Page != "" || src.Field != "" {
			t.Errorf("источник выдаёт скрытое: %+v", src)
		}
	}
	// род назван по живому основателю: без согласия его нет нигде
	const slug = "qelender-canbaxisov-nesli"
	seen := func() (out []string) {
		for _, f := range must[[]public.FamilyRef](t)(s.Families(ctx, "az")) {
			out = append(out, "/nesil/"+f.Slug)
		}
		for _, f := range must[public.Village](t)(s.Village(ctx, "az", "daskend")).Families {
			out = append(out, "/nesil/"+f.Slug)
		}
		for _, h := range must[[]public.Hit](t)(s.Search(ctx, "az", "Canbaxışov nəsli")) {
			out = append(out, h.Path)
		}
		for _, e := range must[[]public.SitemapEntry](t)(s.Sitemap(ctx)) {
			out = append(out, e.Path)
		}
		if _, err := s.Family(ctx, "az", slug); err == nil {
			out = append(out, "/nesil/"+slug)
		}
		return out
	}
	if slices.Contains(seen(), "/nesil/"+slug) {
		t.Error("род живого человека виден без согласия")
	}
	exec(t, s, "UPDATE person SET consent_by = 'özü', consent_on = '2026-12-01' WHERE slug = 'qelender-canbaxisov'")
	if !slices.Contains(seen(), "/nesil/"+slug) {
		t.Error("согласие есть, а рода нет")
	}
	exec(t, s, "UPDATE person SET consent_by = 'özü', consent_on = '2026-12-01' WHERE slug = 'azer-kerimov'")
	son = must[public.Person](t)(s.Person(ctx, "az", "azer-kerimov"))
	if son.Private || son.Born == nil || len(son.Parents) != 1 {
		t.Errorf("согласие есть, а данные скрыты: %+v", son)
	}
}

// Правило о живых записано дважды: в SQL и в domain. Они не должны разойтись.
func TestPrivacyRuleIsTheSameInSQLAndGo(t *testing.T) {
	s := site(t, true)
	type row struct {
		slug    string
		life    domain.Life
		private bool
	}
	i := 0
	var rows []row
	for _, living := range []string{"yes", "no", "unknown"} {
		for _, born := range []int{0, 1800, 1916, 1917, 1990} {
			for _, died := range []int{0, 2000} {
				for _, consent := range []bool{false, true} {
					if living == "yes" && died != 0 {
						continue
					}
					i++
					slug := "test-" + string(rune('a'+i/26)) + string(rune('a'+i%26))
					exec(t, s, `INSERT INTO person (slug, name_az, living, born_year, died_year, consent_by, consent_on, status)
						VALUES ($1, $1, $2, nullif($3, 0), nullif($4, 0), 'x', CASE WHEN $5 THEN date '2026-01-01' END, 'published')`, slug, living, min(born, 1990), died, consent)
					rows = append(rows, row{slug, domain.Life{Living: living, Born: born, Died: died, Consent: consent}, false})
				}
			}
		}
	}
	for _, r := range rows {
		p := must[public.Person](t)(s.Person(ctx, "az", r.slug))
		if want := r.life.Protected(2026); p.Private != want {
			t.Errorf("%+v: в SQL %v, в Go %v", r.life, p.Private, want)
		}
	}
}

func TestTranslationsShowOnlyWhenPublished(t *testing.T) {
	s := site(t, true)
	exec(t, s, `INSERT INTO translation (entity_type, entity_id, field, lang, value, is_machine) SELECT 'village', id, 'name_az', 'ru', 'Агкилиса', true FROM village WHERE slug = 'agkilse'`)
	if v := must[public.Village](t)(s.Village(ctx, "ru", "agkilse")); v.Name != "Ağkilsə" {
		t.Errorf("машинный черновик попал на сайт: %s", v.Name)
	}
	exec(t, s, `UPDATE translation SET is_machine = false, status = 'published'`)
	if v := must[public.Village](t)(s.Village(ctx, "ru", "agkilse")); v.Name != "Агкилиса" {
		t.Errorf("перевод не показан: %s", v.Name)
	}
	if v := must[public.Village](t)(s.Village(ctx, "en", "agkilse")); v.Name != "Ağkilsə" {
		t.Errorf("английская страница показала чужой перевод: %s", v.Name)
	}
}

func TestSearchForgivesTyposAndCase(t *testing.T) {
	s := site(t, true)
	for q, want := range map[string]string{"AGKILSE": "/kend/agkilse", "ağkilsa": "/kend/agkilse", "Azat": "/kend/agkilse", "asiq elesger": "/insan/asiq-elesger", "Şorca": "/kend/sorca"} {
		hits := must[[]public.Hit](t)(s.Search(ctx, "az", q))
		if len(hits) == 0 || hits[0].Path != want {
			t.Errorf("%q: %v, ждали первым %s", q, hits, want)
		}
	}
	for _, q := range []string{"", "%", "_", "'; DROP TABLE village; --"} {
		must[[]public.Hit](t)(s.Search(ctx, "az", q))
	}
}

// Спорный факт показан вместе со словами каждого источника; о скрытых людях спор не выдаёт ничего.
func TestDisputedFactsShowEveryVersion(t *testing.T) {
	s := site(t, true)
	exec(t, s, `INSERT INTO village_name (village_id, name, era, status, fact_status) SELECT id, 'Köhnə ad', 'historical', 'published', 'disputed' FROM village WHERE slug = 'agkilse'`)
	exec(t, s, `INSERT INTO migration (village_id, destination, status, fact_status) SELECT id, 'Goranboy', 'published', 'disputed' FROM village WHERE slug = 'agkilse'`)
	exec(t, s, `UPDATE kinship SET fact_status = 'disputed' WHERE person_a = (SELECT id FROM person WHERE slug = 'qemgin-fezi')`)
	exec(t, s, `DELETE FROM citation WHERE entity_type = 'kinship'`)
	exec(t, s, `INSERT INTO citation (source_id, entity_type, entity_id, claim, page)
		SELECT src.id, x.type, x.id, 'versiya ' || src.n, '7' FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM source WHERE status = 'published' LIMIT 2) src,
		(SELECT 'village_name' AS type, id FROM village_name UNION ALL SELECT 'migration', id FROM migration UNION ALL SELECT 'kinship', id FROM kinship) x`)

	check := func(what string, got []public.Version, disputed bool) {
		t.Helper()
		if !disputed && len(got) != 0 {
			t.Errorf("%s: версии у бесспорного факта: %+v", what, got)
		}
		if disputed && (len(got) != 2 || got[0].Claim != "versiya 1" || got[1].Claim != "versiya 2" || got[0].Title == "" || got[0].Page != "7") {
			t.Errorf("%s: версии неполные: %+v", what, got)
		}
	}
	v := must[public.Village](t)(s.Village(ctx, "az", "agkilse"))
	found := 0
	for _, n := range v.Names {
		check(n.Name, n.Versions, n.Fact == "disputed")
		if n.Fact == "disputed" {
			found++
		}
	}
	for _, m := range v.Migrations {
		check(m.Destination, m.Versions, m.Fact == "disputed")
		if m.Fact == "disputed" {
			found++
		}
	}
	if found != 2 {
		t.Fatalf("спорных строк %d, ждали 2", found)
	}

	// живой сын без согласия: связь с ним не названа ни у отца, ни в дереве
	father := must[public.Person](t)(s.Person(ctx, "az", "qemgin-fezi"))
	tree := must[public.Family](t)(s.Family(ctx, "az", "mesedi-qasim-nesli"))
	for _, d := range slices.Concat(father.Kin.Disputes, tree.Kin.Disputes) {
		if strings.Contains(d.A+d.B, "Azər") {
			t.Errorf("спор выдаёт скрытого человека: %+v", d)
		}
	}
	exec(t, s, `UPDATE person SET consent_by = 'özü', consent_on = '2026-12-01' WHERE slug = 'azer-kerimov'`)
	father = must[public.Person](t)(s.Person(ctx, "az", "qemgin-fezi"))
	if len(father.Kin.Disputes) == 0 {
		t.Fatal("спор о родстве не показан")
	}
	check("родство", father.Kin.Disputes[0].Versions, true)
	tree = must[public.Family](t)(s.Family(ctx, "az", "mesedi-qasim-nesli"))
	if len(tree.Kin.Disputes) == 0 {
		t.Fatal("спор о родстве не показан в дереве")
	}
}
