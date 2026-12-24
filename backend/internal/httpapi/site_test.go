package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
)

func TestTranslationWorkflow(t *testing.T) {
	b := newBench(t)
	editor, tr := b.user(domain.Editor), b.user(domain.Translator)
	r := editor.create("rayon", m{"name_az": "Kəvər"}, true)
	v := editor.create("village", village(r.ID, "Ağkilsə"), true)
	path := "/translations/village/" + itoa(v.ID) + "/ru"
	name := func(value string, machine bool) []app.TranslationInput {
		return []app.TranslationInput{{Field: "name_az", Value: value, Machine: machine}}
	}
	onSite := func(want string) {
		t.Helper()
		if got := site[public.Village](b, 200, "/villages/agkilse?lang=ru").Name; got != want {
			t.Errorf("на русской странице %q, ждали %q", got, want)
		}
	}
	tr.want(200, "PUT", path, translateIn{name("Агкилса", true), false})
	onSite("Ağkilsə")
	tr.want(403, "PUT", path, translateIn{name("Агкилса", false), true})
	if e := code(t, editor.want(422, "PUT", path, translateIn{name("Агкилса", true), true})); e.Fields["name_az"] != "machine_unreviewed" {
		t.Errorf("машинный перевод опубликован: %+v", e)
	}
	editor.want(200, "PUT", path, translateIn{name("Агкилиса", false), true})
	onSite("Агкилиса")

	// правка переводчика не снимает с сайта прежний перевод
	got := body[app.Translations](t, tr.want(200, "PUT", path, translateIn{name("Ахкилиса", false), false})).Langs["ru"][0]
	onSite("Агкилиса")
	if got.Pending == nil || *got.Pending != "Ахкилиса" || got.Value != "Агкилиса" {
		t.Errorf("правка не ждёт редактора: %+v", got)
	}
	if l := body[translationList](t, editor.want(200, "GET", "/translations/village?lang=ru&state=waiting", nil)); len(l.Items) != 1 {
		t.Errorf("список ожидающих: %+v", l)
	}
	editor.want(200, "PUT", path, translateIn{name("Ахкилиса", false), true})
	onSite("Ахкилиса")

	v, _ = editor.save(200, "village", v, m{"name_az": "Ağ Kilsə"})
	if got := body[app.Translations](t, tr.want(200, "GET", "/translations/village/"+itoa(v.ID), nil)); !got.Langs["ru"][0].Stale || got.Langs["en"][0].Status != "missing" {
		t.Errorf("устаревший перевод не замечен: %+v", got.Langs)
	}
	if l := body[translationList](t, tr.want(200, "GET", "/translations/village?lang=ru&state=stale", nil)); l.Total != 1 {
		t.Errorf("список устаревших: %+v", l)
	}
	if e := code(t, tr.want(422, "PUT", path, translateIn{[]app.TranslationInput{{Field: "lon", Value: "1"}}, false})); e.Fields["lon"] != "unknown_field" {
		t.Errorf("перевод координат: %+v", e)
	}

	poem := editor.create("article", m{"title_az": "Bayatı", "section": "folklore", "body": "<p>x</p>", "is_verbatim": true}, true)
	if e := code(t, tr.want(422, "PUT", "/translations/article/"+itoa(poem.ID)+"/ru", translateIn{[]app.TranslationInput{{Field: "body", Value: "<p>y</p>", Machine: true}}, false})); e.Fields["body"] != "machine_forbidden" {
		t.Errorf("стихи переведены машиной: %+v", e)
	}
	tr.want(403, "PUT", "/content/village/"+itoa(v.ID), app.SaveInput{Version: v.Version, Data: v.Data})
}

func TestSiteSettingsReachTheSite(t *testing.T) {
	b := newBench(t)
	a, editor := b.user(domain.Admin), b.user(domain.Editor)
	a.want(200, "PUT", "/menu", menuBody{[]gen.MenuRow{{Place: "header", LabelAz: "Kəndlər", LabelRu: "Сёла", Href: "/#kendler", Visible: true}, {Place: "header", LabelAz: "Gizli", Href: "/x", Visible: false}}})
	editor.want(200, "PUT", "/texts", textIn{"hero.title", "ru", "Гёйча"})
	a.want(200, "PUT", "/settings/theme", m{"lake": "#0A4A70"})
	a.want(200, "PUT", "/settings/contact", m{"email": "info@site.example"})
	got := site[public.Bootstrap](b, 200, "/site?lang=ru")
	if len(got.Menu) != 1 || got.Menu[0].Label != "Сёла" || got.Texts["hero.title"] != "Гёйча" || got.Theme["lake"] != "#0a4a70" || got.Contact["email"] == "" {
		t.Errorf("настройки не дошли до сайта: %+v %v %v %v", got.Menu, got.Texts, got.Theme, got.Contact)
	}
	editor.want(200, "PUT", "/texts", textIn{"hero.title", "ru", ""})
	if got := site[public.Bootstrap](b, 200, "/site?lang=ru"); len(got.Texts) != 0 {
		t.Error("исходный текст не вернулся")
	}
	// версии: прежнее меню можно вернуть, правка поверх чужой не проходит
	revs := body[[]postgres.Revision](t, a.want(200, "GET", "/site-history/menu", nil))
	if len(revs) != 2 || revs[0].Version != 2 || !strings.Contains(string(revs[1].Snapshot), "Mədəniyyət") {
		t.Fatalf("история меню: %+v", revs)
	}
	var first []gen.MenuRow
	if err := json.Unmarshal(revs[1].Snapshot, &first); err != nil {
		t.Fatal(err)
	}
	if e := code(t, a.want(409, "PUT", "/menu?version=1", menuBody{first})); e.Version != 2 || e.By != "admin" {
		t.Errorf("конфликт меню: %+v", e)
	}
	a.want(200, "PUT", "/menu?version=2", menuBody{first})
	if got := site[public.Bootstrap](b, 200, "/site"); len(got.Menu) != 8 {
		t.Errorf("меню не вернулось: %d", len(got.Menu))
	}
	a.want(409, "PUT", "/settings/theme?version=1", m{"lake": "#0a4a70"})
	a.want(200, "PUT", "/settings/theme?version=2", m{})
	a.want(404, "GET", "/site-history/village", nil)
	a.want(422, "PUT", "/menu", menuBody{[]gen.MenuRow{{Place: "header", LabelAz: "x", Href: "javascript:alert(1)"}}})
	for _, theme := range []m{{"lake": "#eeeeee"}, {"lake": "red;} body{display:none"}, {"x": "#000000"}} {
		a.want(422, "PUT", "/settings/theme", theme)
	}
}

func TestRedirects(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Admin)
	a.want(200, "POST", "/redirects", redirectIn{"/kohne/", "/yeni", true})
	a.want(200, "POST", "/redirects", redirectIn{"/yeni", "/insanlar", false})
	if got := site[public.Redirect](b, 200, "/redirect?path=/kohne"); got.To != "/yeni" {
		t.Errorf("переезд: %+v", got)
	}
	for _, r := range []redirectIn{{"/insanlar", "/kohne", true}, {"/a", "/a", true}, {"/cms/x", "/a", true}, {"/a", "//evil.example", true}, {"/a", "javascript:x", true}, {"/", "/a", true}} {
		if e := code(t, a.want(422, "POST", "/redirects", r)); len(e.Fields) == 0 {
			t.Errorf("%+v: %+v", r, e)
		}
	}
	list := body[[]gen.Redirect](t, a.want(200, "GET", "/redirects", nil))
	a.want(200, "DELETE", "/redirects/"+itoa(list[0].ID), m{})
	a.want(404, "DELETE", "/redirects/"+itoa(list[0].ID), m{})
}

func TestExport(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	r := a.create("rayon", m{"name_az": "Kəvər"}, true)
	a.create("village", village(r.ID, "Ağkilsə"), true)
	a.create("village", village(r.ID, "Şorca"), true)
	w := a.want(200, "GET", "/export/village/csv?q=agkilse&lang=ru", nil)
	if s := w.Body.String(); !strings.Contains(s, "Ağkilsə") || strings.Contains(s, "Şorca") || !strings.Contains(s, "Историческое название") || !strings.Contains(s, "Kəvər") {
		t.Errorf("CSV: %s", s)
	}
	if !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment") {
		t.Error("файл откроется, а не скачается")
	}
	for _, path := range []string{"village/xlsx", "village/pdf", "population/csv", "population/pdf", "person/xlsx"} {
		a.want(200, "GET", "/export/"+path, nil)
	}
	a.want(404, "GET", "/export/village/exe", nil)
	a.want(404, "GET", "/export/app_user/csv", nil)
}
