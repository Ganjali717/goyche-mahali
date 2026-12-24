package httpapi

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/scanner"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
)

func picture(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 900, 600))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func (a *agent) upload(status int, name string, file []byte, data m) *httptest.ResponseRecorder {
	a.b.t.Helper()
	u := body[app.Upload](a.b.t, a.want(200, "POST", "/uploads", uploadIn{name, int64(len(file))}))
	for n := range u.Parts {
		part := file[n*u.PartSize : min(len(file), (n+1)*u.PartSize)]
		if w := a.raw("PUT", cmsPrefix+"/uploads/"+u.ID+"/parts/"+itoa(int64(n)), part, nil); w.Code != 200 {
			a.b.t.Fatalf("часть %d: %d %s", n, w.Code, w.Body)
		}
	}
	return a.want(status, "POST", "/uploads/"+u.ID+"/finish", app.SaveInput{Data: data})
}

func (b *bench) fetch(path string, header map[string]string) *httptest.ResponseRecorder {
	return b.anonymous().raw("GET", path, nil, header)
}

func TestPublicCopyFollowsRights(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	out := body[finishOut](t, a.upload(200, "kənd.png", picture(t), nil))
	it := out.Item
	if it.Title != "kənd" || it.Data["kind"] != "photo" || it.Data["rights"] != "unknown" {
		t.Fatalf("новый файл: %+v", it.Data)
	}
	files := func() []app.File {
		return body[map[string][]app.File](t, a.want(200, "GET", "/media-files?ids="+itoa(it.ID), nil))[itoa(it.ID)]
	}
	if len(files()) != 3 {
		t.Fatalf("копий %d", len(files()))
	}
	signed := files()[0].URL
	key, _, _ := strings.Cut(strings.TrimPrefix(signed, "/media/s/"), "?")
	open := "/media/p/" + key
	see := func(when string, want int) {
		t.Helper()
		if w := b.fetch(open, nil); w.Code != want {
			t.Errorf("%s: публичная копия %d, ждали %d", when, w.Code, want)
		}
		o, err := b.server.Media.Files.Get(t.Context(), "public", key)
		if (err == nil) != (want == 200) {
			t.Errorf("%s: файл в публичном хранилище: %v", when, err)
		}
		if err == nil {
			_ = o.Close()
		}
		if n := len(site[[]public.Media](b, 200, "/media")); n != map[bool]int{true: 1, false: 0}[want == 200] {
			t.Errorf("%s: в медиатеке сайта %d", when, n)
		}
	}
	it = a.status("media", it, domain.StatusPublished)
	see("права неизвестны", 404)
	it, _ = a.save(200, "media", it, m{"rights": "open"})
	see("права открыли", 200)
	it, _ = a.save(200, "media", it, m{"rights": "closed"})
	see("права закрыли", 404)
	it, _ = a.save(200, "media", it, m{"rights": "open"})
	see("права открыли снова", 200)
	a.status("media", it, domain.StatusDraft)
	see("сняли с публикации", 404)

	// закрытый файл открывается только по подписи и только 15 минут
	w := b.fetch(signed, map[string]string{"Range": "bytes=0-1"})
	if w.Code != 206 || w.Body.Len() != 2 || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Errorf("подписанная ссылка: %d", w.Code)
	}
	for _, bad := range []string{"/media/s/" + key, signed + "0", strings.Replace(signed, "w480", "w1200", 1)} {
		if w := b.fetch(bad, nil); w.Code != 403 {
			t.Errorf("%s: %d", bad, w.Code)
		}
	}
	b.now = b.now.Add(21 * time.Minute)
	if w := b.fetch(signed, nil); w.Code != 403 {
		t.Errorf("просроченная ссылка: %d", w.Code)
	}
}

func TestUploadInParts(t *testing.T) {
	b := newBench(t)
	a, other := b.user(domain.Editor), b.user(domain.Author)
	// PDF в две с лишним части; вторую посылаем первой, потом обрыв и продолжение
	file := append([]byte("%PDF-1.7\n"), bytes.Repeat([]byte("göl "), 4<<20)...)
	u := body[app.Upload](t, a.want(200, "POST", "/uploads", uploadIn{`C:\Sənədlər\sənəd.pdf`, int64(len(file))}))
	put := func(who *agent, n int, data []byte) int {
		return who.raw("PUT", cmsPrefix+"/uploads/"+u.ID+"/parts/"+itoa(int64(n)), data, nil).Code
	}
	size := u.PartSize
	for range 2 { // повтор той же части безвреден
		if put(a, 1, file[size:2*size]) != 200 {
			t.Fatal("часть не принята")
		}
	}
	if c := put(a, 0, file[:size-1]); c != 422 {
		t.Errorf("короткая часть: %d", c)
	}
	if c := put(other, 0, file[:size]); c != 404 {
		t.Errorf("чужая загрузка: %d", c)
	}
	a.want(422, "POST", "/uploads/"+u.ID+"/finish", app.SaveInput{})
	if s := body[app.Upload](t, a.want(200, "GET", "/uploads/"+u.ID, nil)); len(s.Have) != 1 || s.Parts != 3 {
		t.Fatalf("после обрыва: %+v", s)
	}
	put(a, 0, file[:size])
	put(a, 2, file[2*size:])
	out := body[finishOut](t, a.want(200, "POST", "/uploads/"+u.ID+"/finish", app.SaveInput{}))
	a.want(404, "POST", "/uploads/"+u.ID+"/finish", app.SaveInput{})
	if out.Item.Title != "sənəd" || out.Item.Data["kind"] != "document" {
		t.Errorf("документ: %+v", out.Item.Data)
	}
	f := body[map[string][]app.File](t, a.want(200, "GET", "/media-files?ids="+itoa(out.Item.ID), nil))[itoa(out.Item.ID)][0]
	if got := b.fetch(f.URL, nil); !bytes.Equal(got.Body.Bytes(), file) {
		t.Error("собранный файл отличается от исходного")
	}
	if same := body[finishOut](t, a.upload(200, "ikinci.pdf", file, nil)); len(same.Duplicates) != 1 || same.Duplicates[0].ID != out.Item.ID {
		t.Errorf("повтор не замечен: %+v", same.Duplicates)
	}
}

type fakeScanner struct{ err error }

func (f *fakeScanner) Scan(context.Context, io.Reader) (string, error) { return "clean", f.err }

func TestDangerousFilesAreRejected(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Editor)
	for name, file := range map[string]string{"a.jpg": "<html><script>", "a.svg": "<svg onload=alert(1)>", "a.exe": "MZ\x90"} {
		if e := code(t, a.upload(422, name, []byte(file), nil)); e.Fields["file"] != "bad_file_type" {
			t.Errorf("%s: %+v", name, e)
		}
	}
	scan := &fakeScanner{err: scanner.ErrInfected}
	b.server.Media.Scanner = scan
	if e := code(t, a.upload(422, "a.png", picture(t), nil)); e.Fields["file"] != "infected" {
		t.Errorf("вирус: %+v", e)
	}
	scan.err = errors.New("нет связи")
	a.upload(503, "a.png", picture(t), nil)
	a.want(422, "POST", "/uploads", uploadIn{"big.pdf", app.MaxFile + 1})
	a.want(422, "POST", "/content/media", app.SaveInput{Data: m{"title_az": "x", "kind": "photo", "rights": "open"}})
}

func (b *bench) submit(fields map[string]string, file []byte, header map[string]string) *httptest.ResponseRecorder {
	b.t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for k, v := range fields {
		if err := w.WriteField(k, v); err != nil {
			b.t.Fatal(err)
		}
	}
	if file != nil {
		f, err := w.CreateFormFile("file", "şəkil.png")
		if err == nil {
			_, err = f.Write(file)
		}
		if err != nil {
			b.t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		b.t.Fatal(err)
	}
	h := map[string]string{"Content-Type": w.FormDataContentType()}
	for k, v := range header {
		h[k] = v
	}
	return b.anonymous().raw("POST", "/api/v1/submissions", buf.Bytes(), h)
}

func TestMemoryBecomesArticle(t *testing.T) {
	b := newBench(t)
	editor, mod, author := b.user(domain.Editor), b.user(domain.Moderator), b.user(domain.Author)
	r := editor.create("rayon", m{"name_az": "Kəvər"}, true)
	editor.create("village", village(r.ID, "Ağkilsə"), true)

	w := b.submit(map[string]string{"kind": "memory", "name": "Nənə", "contact": "050 000", "village": "agkilse", "body": "Birinci\nsətir\n\n<b>İkinci</b>", "consent": "true", "lang": "az"}, picture(t), nil)
	if w.Code != 201 {
		t.Fatalf("заявка: %d %s", w.Code, w.Body)
	}
	id := itoa(body[created](t, w).ID)
	author.want(403, "GET", "/submissions/"+id, nil) // контакт читателя видят только те, кто разбирает заявки
	if d := body[dashboard](t, author.want(200, "GET", "/dashboard", nil)); d.Submissions != nil {
		t.Error("автор видит число заявок")
	}
	if d := body[dashboard](t, mod.want(200, "GET", "/dashboard", nil)); d.Submissions == nil || *d.Submissions != 1 {
		t.Error("модератор не видит новую заявку")
	}
	s := body[submissionOut](t, mod.want(200, "GET", "/submissions/"+id, nil))
	if s.Village != "Ağkilsə" || s.Contact != "050 000" || s.FileURL == "" {
		t.Errorf("заявка: %+v", s)
	}
	if f := mod.raw("GET", s.FileURL, nil, nil); f.Code != 200 || f.Header().Get("Content-Type") != "image/png" {
		t.Errorf("файл заявки: %d", f.Code)
	}
	if e := code(t, mod.want(422, "POST", "/submissions/"+id+"/accept", app.Decision{Title: "Nənəmin xatirəsi"})); e.Fields["rights_checked"] != "required" {
		t.Errorf("права не проверены: %+v", e)
	}
	got := body[app.Accepted](t, mod.want(200, "POST", "/submissions/"+id+"/accept", app.Decision{Title: "Nənəmin xatirəsi", RightsChecked: true}))
	mod.want(409, "POST", "/submissions/"+id+"/accept", app.Decision{Title: "x", RightsChecked: true})
	mod.want(409, "POST", "/submissions/"+id+"/reject", noteIn{"x"})
	if got.Entity != "article" {
		t.Fatalf("материал: %+v", got)
	}
	it := body[itemOut](t, editor.want(200, "GET", "/content/article/"+itoa(got.ID), nil))
	if it.Status != domain.StatusReview || len(it.Citations) != 1 || it.Data["cover_id"] == nil || it.Data["body"] != "<p>Birinci<br>sətir</p><p>&lt;b&gt;İkinci&lt;/b&gt;</p>" {
		t.Errorf("статья: %s, источников %d, %v", it.Status, len(it.Citations), it.Data)
	}
	mod.want(403, "POST", "/content/article/"+itoa(got.ID)+"/status", statusIn{it.Version, domain.StatusPublished})
	cover := body[itemOut](t, editor.want(200, "GET", "/content/media/"+itoa(refInt(it.Data["cover_id"])), nil))
	editor.status("media", cover, domain.StatusPublished)
	editor.status("article", it, domain.StatusPublished)
	if a := site[public.Article](b, 200, "/articles/nenemin-xatiresi"); a.Village != "Ağkilsə" || a.Cover == nil || len(a.Cover.Variants) != 3 || len(a.Sources) != 1 {
		t.Errorf("на сайте: %+v", a)
	}
}

func refInt(v any) int64 { f, _ := v.(float64); return int64(f) }

func TestOtherSubmissions(t *testing.T) {
	b := newBench(t)
	mod := b.user(domain.Moderator)
	send := func(kind string, file []byte, body string) string {
		b.now = b.now.Add(11 * time.Minute)
		w := b.submit(map[string]string{"kind": kind, "name": "Ad", "body": body, "consent": "true"}, file, nil)
		if w.Code != 201 {
			b.t.Fatalf("%s: %d %s", kind, w.Code, w.Body)
		}
		return "/submissions/" + itoa(bodyID(b.t, w))
	}
	for kind, want := range map[string]string{"photo": "media", "person": "person", "family": "family", "document": "article"} {
		file := []byte(nil)
		if kind == "photo" {
			file = picture(t)
		}
		got := body[app.Accepted](t, mod.want(200, "POST", send(kind, file, "Mətn")+"/accept", app.Decision{Title: "Başlıq " + kind, RightsChecked: true}))
		if got.Entity != want || got.ID == 0 {
			t.Errorf("%s → %+v, ждали %s", kind, got, want)
		}
	}
	rejected := send("memory", nil, "Mətn")
	mod.want(422, "POST", rejected+"/reject", noteIn{})
	mod.want(200, "POST", rejected+"/take", noteIn{"baxıram"})
	if e := code(t, b.user(domain.Editor).want(409, "POST", rejected+"/take", noteIn{})); e.By != "moderator" {
		t.Errorf("заявку взяли двое: %+v", e)
	}
	mod.want(200, "POST", rejected+"/reject", noteIn{"Müəllif razı deyil"})
	list := body[submissionList](t, mod.want(200, "GET", "/submissions?state=rejected", nil))
	if len(list.Items) != 1 || list.Counts["accepted"] != 4 {
		t.Errorf("очередь: %+v", list.Counts)
	}
}

func bodyID(t *testing.T, w *httptest.ResponseRecorder) int64 { return body[created](t, w).ID }

func TestSubmissionFormIsGuarded(t *testing.T) {
	b := newBench(t)
	good := map[string]string{"kind": "memory", "body": "x", "consent": "true"}
	with := func(k, v string) map[string]string {
		out := map[string]string{}
		for a, b := range good {
			out[a] = b
		}
		out[k] = v
		return out
	}
	for name, c := range map[string]struct {
		fields map[string]string
		file   []byte
		header map[string]string
		want   int
	}{
		"без согласия":   {with("consent", ""), nil, nil, 422},
		"пустая":         {with("body", " "), nil, nil, 422},
		"чужой вид":      {with("kind", "x"), nil, nil, 422},
		"программа":      {good, []byte("MZ\x90"), nil, 422},
		"чужая страница": {good, nil, map[string]string{"Origin": "https://evil.example"}, 403},
		"слишком много":  {good, make([]byte, app.MaxSubmissionFile+2<<20), nil, 413},
	} {
		b.now = b.now.Add(11 * time.Minute)
		if w := b.submit(c.fields, c.file, c.header); w.Code != c.want {
			t.Errorf("%s: %d, ждали %d: %s", name, w.Code, c.want, w.Body)
		}
	}
	b.now = b.now.Add(11 * time.Minute)
	if w := b.submit(with("website", "spam"), nil, nil); w.Code != 201 || bodyID(t, w) != 0 {
		t.Error("ловушка для роботов")
	}
	for range 4 {
		b.submit(good, nil, nil)
	}
	if w := b.submit(good, nil, nil); w.Code != 429 {
		t.Errorf("частота не ограничена: %d", w.Code)
	}
	var n int
	if err := b.server.Store.Pool.QueryRow(t.Context(), "SELECT count(*) FROM submission").Scan(&n); err != nil || n != 4 {
		t.Errorf("заявок %d (%v), ждали 4", n, err)
	}
}

func TestSubmissionSurvivesScannerOutage(t *testing.T) {
	b := newBench(t)
	mod := b.user(domain.Moderator)
	scan := &fakeScanner{err: errors.New("нет связи")}
	b.server.Media.Scanner = scan
	w := b.submit(map[string]string{"kind": "photo", "consent": "true"}, picture(t), nil)
	if w.Code != 201 {
		t.Fatalf("заявка потеряна: %d", w.Code)
	}
	path := "/submissions/" + itoa(bodyID(t, w))
	if s := body[submissionOut](t, mod.want(200, "GET", path, nil)); s.Scan != "pending" || s.FileURL != "" {
		t.Errorf("непроверенный файл доступен: %+v", s)
	}
	mod.want(404, "GET", path+"/file", nil)
	mod.want(422, "POST", path+"/accept", app.Decision{RightsChecked: true})
	scan.err = nil
	if err := b.server.Media.Reconcile(t.Context()); err != nil {
		t.Fatal(err)
	}
	mod.want(200, "POST", path+"/accept", app.Decision{RightsChecked: true})
}
