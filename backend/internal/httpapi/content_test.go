package httpapi

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
)

type m = map[string]any

// create создаёт материал и, если надо, публикует его.
func (a *agent) create(entity string, data m, publish bool, cites ...postgres.Citation) itemOut {
	a.b.t.Helper()
	it := body[itemOut](a.b.t, a.want(200, "POST", "/content/"+entity, app.SaveInput{Data: data, Fact: domain.FactVerified, Citations: cites}))
	if publish {
		it = a.status(entity, it, domain.StatusPublished)
	}
	return it
}

func (a *agent) status(entity string, it itemOut, to domain.Status) itemOut {
	a.b.t.Helper()
	return body[itemOut](a.b.t, a.want(200, "POST", "/content/"+entity+"/"+itoa(it.ID)+"/status", statusIn{it.Version, to}))
}

func (a *agent) save(status int, entity string, it itemOut, set m) (itemOut, errorInfo) {
	a.b.t.Helper()
	data := m{}
	for k, v := range it.Data {
		data[k] = v
	}
	for k, v := range set {
		data[k] = v
	}
	w := a.want(status, "PUT", "/content/"+entity+"/"+itoa(it.ID), app.SaveInput{Version: it.Version, Data: data, Fact: it.Fact, Citations: it.Citations})
	if status != 200 {
		return itemOut{}, code(a.b.t, w)
	}
	return body[itemOut](a.b.t, w), errorInfo{}
}

// site читает публичное API: так проверяется, что правка дошла до сайта.
func site[T any](b *bench, status int, path string) T {
	b.t.Helper()
	w := b.anonymous().raw("GET", "/api/v1"+path, nil, nil)
	if w.Code != status {
		b.t.Fatalf("сайт %s: %d, ждали %d: %s", path, w.Code, status, w.Body)
	}
	return body[T](b.t, w)
}

func village(rayon int64, name string) m {
	return m{"name_az": name, "rayon_id": rayon, "lon": 45.7, "lat": 40.2}
}

func TestVillageLifeCycle(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	src := a.create("source", m{"title": "Kitab", "kind": "book"}, true)
	r := a.create("rayon", m{"name_az": "Kəvər"}, true)
	v := a.create("village", village(r.ID, "Yeni Kənd"), false, postgres.Citation{SourceID: src.ID, Page: "s. 12"})
	if v.Data["slug"] != "yeni-kend" || v.Status != domain.StatusDraft || v.Fact != domain.FactVerified {
		t.Fatalf("новое село: %+v", v)
	}
	site[errorBody](b, 404, "/villages/yeni-kend") // черновик не виден
	v = a.status("village", v, domain.StatusPublished)
	if got := site[public.Village](b, 200, "/villages/yeni-kend"); got.Name != "Yeni Kənd" || len(got.Sources) != 1 || got.Sources[0].Page != "s. 12" {
		t.Errorf("село на сайте: %+v", got)
	}

	first := v
	v, _ = a.save(200, "village", v, m{"name_az": "Düzəliş", "description": `<p onclick="x()">Mətn</p><script>alert(1)</script><a href="javascript:x">l</a>`})
	got := site[public.Village](b, 200, "/villages/yeni-kend")
	if got.Name != "Düzəliş" || strings.Contains(got.Description, "script") || strings.Contains(got.Description, "onclick") || !strings.Contains(got.Description, "<p>Mətn</p>") {
		t.Errorf("правка на сайте: %q %q", got.Name, got.Description)
	}
	if _, e := a.save(409, "village", first, m{"name_az": "Köhnə"}); e.Code != "conflict" || e.Version != v.Version || e.By != "editor" {
		t.Errorf("сохранение поверх чужой версии: %+v", e)
	}

	revs := body[[]postgres.Revision](t, a.want(200, "GET", "/content/village/"+itoa(v.ID)+"/revisions", nil))
	i := slices.IndexFunc(revs, func(r postgres.Revision) bool { return r.Version == first.Version })
	v = body[itemOut](t, a.want(200, "POST", "/content/village/"+itoa(v.ID)+"/restore", restoreIn{revs[i].ID, v.Version}))
	if v.Status != domain.StatusPublished || len(v.Citations) != 1 {
		t.Errorf("после отката: %s, источников %d", v.Status, len(v.Citations))
	}
	if got := site[public.Village](b, 200, "/villages/yeni-kend"); got.Name != "Yeni Kənd" || got.Description != "" {
		t.Errorf("откат не дошёл до сайта: %+v", got)
	}

	// сменился адрес: старый ведёт на новый, даже после второй смены
	v, _ = a.save(200, "village", v, m{"slug": "birinci"})
	v, _ = a.save(200, "village", v, m{"slug": "ikinci"})
	for _, old := range []string{"yeni-kend", "birinci"} {
		if to := site[public.Redirect](b, 200, "/redirect?path=/kend/"+old); to.To != "/kend/ikinci" {
			t.Errorf("%s ведёт на %s", old, to.To)
		}
	}
	a.status("village", v, domain.StatusArchived)
	site[errorBody](b, 404, "/villages/ikinci")
}

func TestFactWithoutSourceIsNotVerified(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	p := a.create("person", m{"name_az": "Aşıq Test", "living": "no"}, true)
	if p.Fact != domain.FactYoxlanilir {
		t.Errorf("факт без источника отмечен как %s", p.Fact)
	}
	src := a.create("source", m{"title": "Arxiv", "kind": "archive"}, true)
	p.Fact, p.Citations = domain.FactVerified, []postgres.Citation{{SourceID: src.ID}}
	p, _ = a.save(200, "person", p, nil)
	if p.Fact != domain.FactVerified {
		t.Errorf("с источником: %s", p.Fact)
	}
	p.Citations = nil // источник убрали
	p, _ = a.save(200, "person", p, nil)
	if p.Fact != domain.FactYoxlanilir {
		t.Errorf("источник убран, а факт остался %s", p.Fact)
	}
}

func TestPopulationTable(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	src := a.create("source", m{"title": "Siyahıyaalma", "kind": "book"}, true)
	r := a.create("rayon", m{"name_az": "Kəvər"}, true)
	v := a.create("village", village(r.ID, "Kənd"), true)
	path := "/villages/" + itoa(v.ID) + "/population"
	p := body[app.Population](t, a.want(200, "PUT", path, populationIn{0, []postgres.PopRow{
		{Year: 1897, Total: 100, SourceID: &src.ID, Fact: domain.FactVerified}, {Year: 1926, Total: 200, Fact: domain.FactVerified}}}))
	if p.Version != 1 || p.Rows[0].Fact != domain.FactVerified || p.Rows[1].Fact != domain.FactYoxlanilir {
		t.Fatalf("таблица: %+v", p)
	}
	if got := site[public.Village](b, 200, "/villages/kend"); len(got.Population) != 2 {
		t.Errorf("на сайте строк %d", len(got.Population))
	}
	a.want(409, "PUT", path, populationIn{0, nil})
	bad := code(t, a.want(422, "PUT", path, populationIn{1, []postgres.PopRow{{Year: 1897, Total: 1}, {Year: 1897, Total: -1}, {Year: 3000, Total: 1}}}))
	if bad.Fields["1.year"] != "duplicate_year" || bad.Fields["1.total"] != "out_of_range" || bad.Fields["2.year"] != "out_of_range" {
		t.Errorf("ошибки таблицы: %v", bad.Fields)
	}
	a.want(200, "PUT", path, populationIn{1, []postgres.PopRow{{Year: 1897, Total: 999}}})
	revs := body[[]postgres.Revision](t, a.want(200, "GET", path+"/revisions", nil))
	p = body[app.Population](t, a.want(200, "POST", path+"/restore", restoreIn{revs[len(revs)-1].ID, 2}))
	if p.Version != 3 || len(p.Rows) != 2 || p.Rows[0].Total != 100 || p.Rows[0].SourceID == nil {
		t.Errorf("откат таблицы: %+v", p)
	}
}

func TestFamilyTree(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	person := func(name string, born int) int64 {
		return a.create("person", m{"name_az": name, "living": "no", "born_year": born}, true).ID
	}
	father := person("Ata", 1850)
	add := func(status int, in app.RelativeInput) *app.Relative {
		w := a.want(status, "POST", "/tree/relative", in)
		if status != 200 {
			return nil
		}
		out := body[app.Relative](t, w)
		return &out
	}
	son := add(200, app.RelativeInput{PersonID: father, Relation: "child", New: m{"name_az": "Oğul", "born_year": 1880, "living": "no"}})
	grandson := add(200, app.RelativeInput{PersonID: son.PersonID, Relation: "child", New: m{"name_az": "Nəvə", "born_year": 1910, "living": "no"}})
	add(200, app.RelativeInput{PersonID: father, Relation: "spouse", ExistingID: person("Ana", 1855)})

	// связи уже видны на сайте
	if got := site[public.Person](b, 200, "/people/ogul"); len(got.Parents) != 1 || len(got.Children) != 1 {
		t.Errorf("родня на сайте: %+v", got)
	}
	cycle := func(in app.RelativeInput, want string) {
		t.Helper()
		if e := code(t, a.want(422, "POST", "/tree/relative", in)); e.Fields["person_b"] != want {
			t.Errorf("%+v: %v, ждали %s", in, e.Fields, want)
		}
	}
	noYear := a.create("person", m{"name_az": "İlsiz", "living": "no"}, true).ID
	add(200, app.RelativeInput{PersonID: grandson.PersonID, Relation: "child", ExistingID: noYear})
	cycle(app.RelativeInput{PersonID: noYear, Relation: "child", ExistingID: father}, "cycle")
	cycle(app.RelativeInput{PersonID: father, Relation: "child", ExistingID: son.PersonID}, "already_linked")
	cycle(app.RelativeInput{PersonID: father, Relation: "child", New: m{"name_az": "Babadan böyük", "born_year": 1800, "living": "no"}}, "born_before_parent")
	if n := len(body[listOut](t, a.want(200, "GET", "/content/person?q=Babadan", nil)).Items); n != 0 {
		t.Error("связь не создана, а лишний человек остался")
	}

	// ребёнок, о котором неизвестно, жив ли он, на сайт сам не попадает
	kid := add(200, app.RelativeInput{PersonID: father, Relation: "child", New: m{"name_az": "Uşaq", "born_year": 2015}})
	site[errorBody](b, 404, "/people/usaq")
	k := body[itemOut](t, a.want(200, "GET", "/content/person/"+itoa(kid.PersonID), nil))
	if k.Status != domain.StatusDraft {
		t.Errorf("карточка живого человека: %s", k.Status)
	}
	k, _ = a.save(200, "person", k, m{"consent_by": "atası", "consent_on": "2026-12-01"})
	a.status("person", a.status("person", k, domain.StatusPublished), domain.StatusArchived)

	tree := body[app.Tree](t, a.want(200, "GET", "/tree?person="+itoa(noYear), nil))
	if len(tree.Persons) != 5 || len(tree.Links) != 4 {
		t.Fatalf("дерево: людей %d, связей %d", len(tree.Persons), len(tree.Links))
	}
	// связь можно убрать, вернуть к прошлой версии и добавить снова
	link := body[itemOut](t, a.want(200, "GET", "/content/kinship/"+itoa(son.LinkID), nil))
	a.status("kinship", link, domain.StatusArchived)
	if got := site[public.Person](b, 200, "/people/ogul"); len(got.Parents) != 0 {
		t.Error("убранная связь видна на сайте")
	}
	if again := add(200, app.RelativeInput{PersonID: father, Relation: "child", ExistingID: son.PersonID}); again.LinkID != son.LinkID {
		t.Error("убранная связь не вернулась")
	}
}

// Цикл нельзя собрать и через архив: пока связь в архиве, строится обратная, потом архивная возвращается.
func TestCycleThroughArchive(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	x := a.create("person", m{"name_az": "X", "living": "no"}, true).ID
	y := a.create("person", m{"name_az": "Y", "living": "no"}, true).ID
	l := a.status("kinship", a.create("kinship", m{"kind": "parent", "person_a": x, "person_b": y}, true), domain.StatusArchived)
	a.create("kinship", m{"kind": "parent", "person_a": y, "person_b": x}, true)
	if e := code(t, a.want(422, "POST", "/content/kinship/"+itoa(l.ID)+"/status", statusIn{l.Version, domain.StatusPublished})); e.Fields["person_b"] != "cycle" {
		t.Errorf("цикл через архив: %+v", e)
	}
}

func TestAuthorWorksOnlyWithOwnDrafts(t *testing.T) {
	b := newBench(t)
	editor, author := b.user(domain.Editor), b.user(domain.Author)
	theirs := editor.create("person", m{"name_az": "Redaktorun", "living": "no"}, false)
	author.save(403, "person", theirs, nil)
	mine := author.create("person", m{"name_az": "Mənim", "living": "no"}, false)
	if slices.Contains(mine.Next, domain.StatusPublished) || !slices.Contains(mine.Next, domain.StatusReview) {
		t.Errorf("автору предложены статусы %v", mine.Next)
	}
	path := "/content/person/" + itoa(mine.ID)
	author.want(403, "POST", path+"/status", statusIn{mine.Version, domain.StatusPublished})
	mine = author.status("person", mine, domain.StatusReview)
	dash := body[dashboard](t, editor.want(200, "GET", "/dashboard", nil))
	if len(dash.Review) != 1 || dash.Review[0].Title != "Mənim" {
		t.Errorf("редактор не видит материал на проверке: %+v", dash.Review)
	}
	mine = editor.status("person", mine, domain.StatusPublished)
	author.save(403, "person", mine, nil)
	revs := body[[]postgres.Revision](t, author.want(200, "GET", path+"/revisions", nil))
	author.want(403, "POST", path+"/restore", restoreIn{revs[0].ID, mine.Version})
	author.want(403, "POST", "/content/page", app.SaveInput{Data: m{"title_az": "Səhifə"}})
	out := body[bulkOut](t, author.want(200, "POST", "/bulk/person", json.RawMessage(`{"items":[{"id":`+itoa(mine.ID)+`,"version":`+itoa(int64(mine.Version))+`}],"status":"archived"}`)))
	if len(out.Done) != 0 || out.Failed[itoa(mine.ID)] != "forbidden" {
		t.Errorf("массовое действие обошло права: %+v", out)
	}
}

func TestListsFilterAndSearch(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	r := a.create("rayon", m{"name_az": "Kəvər"}, true)
	v := a.create("village", village(r.ID, "Ağkilsə"), true)
	a.create("village", village(r.ID, "Şorca"), false)
	a.create("person", m{"name_az": "Aşıq", "living": "no", "village_id": v.ID}, true)
	for query, want := range map[string]int{
		"village": 2, "village?q=agkilse": 1, "village?q=%25": 0, "village?status=draft": 1, "village?f.rayon_id=" + itoa(r.ID): 2, "village?f.rayon_id=999": 0,
		"village?no_population=1": 2, "person?no_source=1": 1, "person?f.village_id=" + itoa(v.ID): 1, "person?f.village_id=none": 0, "village?sort=-name_az&per=1&page=2": 1,
	} {
		if got := body[listOut](t, a.want(200, "GET", "/content/"+query, nil)); len(got.Items) != want {
			t.Errorf("%s: %d, ждали %d", query, len(got.Items), want)
		}
	}
	a.want(404, "GET", "/content/app_user", nil)
	a.want(422, "GET", "/content/village?status=x", nil)
	if w := a.want(200, "GET", "/content/village?sort=id;drop", nil); w.Code != http.StatusOK {
		t.Error("сортировка")
	}
	if rows := body[[]lookupRow](t, a.want(200, "GET", "/lookup/person?q=asiq", nil)); len(rows) != 1 || rows[0].Note != "Ağkilsə" {
		t.Errorf("подсказка: %+v", rows)
	}
}

func TestAutosaveAndPresence(t *testing.T) {
	b := newBench(t)
	a, other := b.user(domain.Editor), b.user(domain.Admin)
	a.want(200, "PUT", "/drafts/village/0", m{"base_version": 0, "data": m{"name_az": "Yarımçıq"}})
	if d := body[draftOut](t, a.want(200, "GET", "/drafts/village/0", nil)); !d.Found || !strings.Contains(string(d.Data), "Yarımçıq") {
		t.Errorf("черновик потерян: %+v", d)
	}
	if d := body[draftOut](t, other.want(200, "GET", "/drafts/village/0", nil)); d.Found {
		t.Error("чужой черновик виден")
	}
	a.want(200, "DELETE", "/drafts/village/0", m{})
	if d := body[draftOut](t, a.want(200, "GET", "/drafts/village/0", nil)); d.Found {
		t.Error("черновик не удалён")
	}
	// переводчик хранит черновик перевода, но не самого материала
	tr, author := b.user(domain.Translator), b.user(domain.Author)
	tr.want(200, "PUT", "/drafts/tr.village/7", m{"base_version": 0, "data": m{"ru": m{}}})
	if d := body[draftOut](t, tr.want(200, "GET", "/drafts/tr.village/7", nil)); !d.Found {
		t.Error("черновик перевода потерян")
	}
	tr.want(403, "PUT", "/drafts/village/7", m{"base_version": 0, "data": m{"name_az": "x"}})
	author.want(403, "PUT", "/drafts/tr.village/7", m{"base_version": 0, "data": m{"ru": m{}}})
	tr.want(404, "GET", "/drafts/tr.village/0", nil)
	tr.want(404, "GET", "/drafts/tr.population/7", nil)
	a.want(200, "POST", "/presence/village/7", m{})
	if list := body[[]here](t, other.want(200, "POST", "/presence/village/7", m{})); len(list) != 1 || list[0].Name != "editor" {
		t.Errorf("не видно, кто ещё правит: %+v", list)
	}
}

// Любой материал создаётся с одними обязательными полями, публикуется, правится и возвращается к прошлой версии.
func TestEveryEntityLifeCycle(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	refs := map[string]int64{}
	for _, e := range domain.Entities {
		data := m{}
		for _, f := range e.Fields {
			if !f.Required {
				continue
			}
			switch f.Kind {
			case domain.Enum:
				data[f.Name] = f.Options[len(f.Options)-1].Value
			case domain.Int:
				data[f.Name] = 1950
			case domain.Float:
				data[f.Name] = *f.Min
			case domain.Ref:
				data[f.Name] = refs[f.Ref]
			default:
				data[f.Name] = "Ad"
			}
		}
		switch e.Name {
		case "kinship":
			data["person_b"] = a.create("person", m{"name_az": "B", "living": "no"}, false).ID
		case "media":
			data["kind"], data["youtube_id"] = "video", "dQw4w9WgXcQ"
		}
		it := a.create(e.Name, data, true)
		refs[e.Name] = it.ID
		if it.Title == "" {
			t.Errorf("%s: нет заголовка", e.Name)
		}
		// правим первое текстовое поле, потом возвращаем прошлую версию
		field := ""
		for _, f := range e.Fields {
			if f.Kind == domain.Text || f.Kind == domain.Area {
				if f.Name != "youtube_id" && f.Name != "url" && !f.ReadOnly {
					field = f.Name
					break
				}
			}
		}
		was := it.Data[field]
		next, _ := a.save(200, e.Name, it, m{field: "Dəyişdi"})
		if field == "" || next.Data[field] != "Dəyişdi" {
			t.Errorf("%s.%s не изменилось: %v", e.Name, field, next.Data[field])
		}
		path := "/content/" + e.Name + "/" + itoa(it.ID)
		for _, rev := range body[[]postgres.Revision](t, a.want(200, "GET", path+"/revisions", nil)) {
			if rev.Version == it.Version {
				next = body[itemOut](t, a.want(200, "POST", path+"/restore", restoreIn{rev.ID, next.Version}))
			}
		}
		if next.Data[field] != was || next.Version != it.Version+2 || next.Status != domain.StatusPublished {
			t.Errorf("%s: возврат версии: %v, ждали %v", e.Name, next.Data[field], was)
		}
	}
}

// Два редактора одновременно записывают друг друга родителями: пройти может только один.
func TestConcurrentCycle(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	for i := range 5 {
		x := a.create("person", m{"name_az": "X", "living": "no"}, true).ID
		y := a.create("person", m{"name_az": "Y", "living": "no"}, true).ID
		codes := make(chan int, 2)
		for _, p := range [][2]int64{{x, y}, {y, x}} {
			one := *a // у каждого запроса своё состояние
			go func() {
				codes <- one.do("POST", "/content/kinship", app.SaveInput{Data: m{"kind": "parent", "person_a": p[0], "person_b": p[1]}}).Code
			}()
		}
		if c1, c2 := <-codes, <-codes; c1+c2 != 200+422 {
			t.Errorf("попытка %d: ответы %d и %d", i, c1, c2)
		}
	}
}
