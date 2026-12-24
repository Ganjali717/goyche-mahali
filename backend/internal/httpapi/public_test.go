package httpapi_test

import (
	"encoding/xml"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
	"github.com/Ganjali717/goyche-mahali/backend/internal/httpapi"
	"github.com/Ganjali717/goyche-mahali/backend/internal/importer"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
	"github.com/Ganjali717/goyche-mahali/backend/internal/testdb"
)

func TestPublicAPI(t *testing.T) {
	store := testdb.New(t)
	f, err := os.Open("../../../data/goyce-db.json")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	if _, err := importer.Run(t.Context(), store, f); err != nil {
		t.Fatal(err)
	}
	h := (&httpapi.Server{Config: config.Config{Env: "staging", PublicURL: "https://site.example"}, DB: store.Pool, Site: &public.Site{Store: store, ShowUnreviewed: true}}).Handler()
	do := func(path, etag string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("If-None-Match", etag)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	first := do("/api/v1/villages/agkilse", "")
	if first.Code != http.StatusOK || first.Header().Get("ETag") == "" {
		t.Fatalf("село: %d", first.Code)
	}
	if again := do("/api/v1/villages/agkilse", first.Header().Get("ETag")); again.Code != http.StatusNotModified {
		t.Errorf("неизменённое село скачано заново: %d", again.Code)
	}
	for path, want := range map[string]int{"/api/v1/villages/yoxdur": 404, "/api/v1/nothing": 404, "/api/v1/search?q=%00": 400, "/api/v1/people/a%00b": 400} {
		if w := do(path, ""); w.Code != want {
			t.Errorf("%s: %d, ждали %d", path, w.Code, want)
		}
	}
	sm := do("/sitemap.xml", "")
	if err := xml.Unmarshal(sm.Body.Bytes(), new(struct{})); err != nil || !strings.Contains(sm.Body.String(), "https://site.example/kend/agkilse") {
		t.Errorf("sitemap: %v", err)
	}
	if body := do("/robots.txt", "").Body.String(); body != "User-agent: *\nDisallow: /\n" {
		t.Errorf("staging открыт поисковикам: %q", body)
	}
}
