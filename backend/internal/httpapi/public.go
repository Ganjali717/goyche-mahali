package httpapi

import (
	"context"
	"encoding/xml"
	"fmt"
	"net/http"

	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
)

func lang(r *http.Request) string {
	if l := r.URL.Query().Get("lang"); l == "ru" || l == "en" {
		return l
	}
	return "az"
}

// get описывает чтение для публичного сайта.
func get[T any](path, summary string, f func(ctx context.Context, lang string, r *http.Request) (T, error), query ...string) route {
	var zero T
	return route{Method: "GET", Path: "/api/v1" + path, Summary: summary, Query: append([]string{"lang"}, query...), Out: zero, Handle: func(w http.ResponseWriter, r *http.Request) error {
		v, err := f(r.Context(), lang(r), r)
		if err != nil {
			return err
		}
		return sendCached(w, r, v)
	}}
}

func bySlug[T any](f func(ctx context.Context, lang, slug string) (T, error)) func(context.Context, string, *http.Request) (T, error) {
	return func(ctx context.Context, l string, r *http.Request) (T, error) { return f(ctx, l, r.PathValue("slug")) }
}

func all[T any](f func(ctx context.Context, lang string) (T, error)) func(context.Context, string, *http.Request) (T, error) {
	return func(ctx context.Context, l string, _ *http.Request) (T, error) { return f(ctx, l) }
}

func (s *Server) publicRoutes() []route {
	p := s.Site
	return []route{
		get("/site", "Меню, тема, тексты, районы и сёла: всё, что нужно каждой странице", all(p.Bootstrap)),
		get("/rayons/{slug}", "Район", bySlug(p.Rayon)),
		get("/villages/{slug}", "Село", bySlug(p.Village)),
		get("/people", "Все люди", all(p.People)),
		get("/people/{slug}", "Человек", bySlug(p.Person)),
		get("/families", "Роды", all(p.Families)),
		get("/families/{slug}", "Родословное дерево", bySlug(p.Family)),
		get("/history", "Хронология, переселения, документы", all(p.History)),
		get("/articles", "Статьи и воспоминания", func(ctx context.Context, l string, r *http.Request) ([]public.ArticleRef, error) {
			return p.Articles(ctx, l, r.URL.Query().Get("section"))
		}, "section"),
		get("/articles/{slug}", "Статья", bySlug(p.Article)),
		get("/places/{slug}", "Место", bySlug(p.Place)),
		get("/documents/{slug}", "Документ", bySlug(p.Document)),
		get("/dialect", "Словарь говора", all(p.Words)),
		get("/media", "Медиатека", func(ctx context.Context, l string, r *http.Request) ([]public.Media, error) {
			return p.Media(ctx, l, r.URL.Query().Get("kind"))
		}, "kind"),
		get("/bibliography", "Книги, статьи и сайты", func(ctx context.Context, _ string, _ *http.Request) ([]public.Source, error) {
			return p.Bibliography(ctx)
		}),
		get("/pages/{slug}", "Страница из CMS", bySlug(p.Page)),
		get("/redirect", "Куда переехал адрес", func(ctx context.Context, _ string, r *http.Request) (public.Redirect, error) {
			return p.Redirect(ctx, r.URL.Query().Get("path"))
		}, "path"),
		get("/search", "Поиск по сайту", func(ctx context.Context, l string, r *http.Request) ([]public.Hit, error) {
			return p.Search(ctx, l, r.URL.Query().Get("q"))
		}, "q"),
	}
}

type sitemapURL struct {
	Loc     string `xml:"loc"`
	LastMod string `xml:"lastmod,omitempty"`
}

func (s *Server) sitemap(w http.ResponseWriter, r *http.Request) error {
	list, err := s.Site.Sitemap(r.Context())
	if err != nil {
		return err
	}
	out := struct {
		XMLName xml.Name     `xml:"urlset"`
		NS      string       `xml:"xmlns,attr"`
		URLs    []sitemapURL `xml:"url"`
	}{NS: "http://www.sitemaps.org/schemas/sitemap/0.9"}
	for _, p := range []string{"/", "/insanlar", "/nesiller", "/tarix", "/medeniyyet", "/medeniyyet/sive", "/medeniyyet/adetler", "/medeniyyet/metbex",
		"/medeniyyet/senetkarliq", "/medeniyyet/folklor", "/mediateka", "/mediateka/biblioqrafiya", "/xatire"} {
		out.URLs = append(out.URLs, sitemapURL{Loc: s.Config.PublicURL + p})
	}
	for _, e := range list {
		out.URLs = append(out.URLs, sitemapURL{Loc: s.Config.PublicURL + e.Path, LastMod: e.Changed.Format("2006-01-02")})
	}
	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	if _, err := fmt.Fprint(w, xml.Header); err != nil {
		return err
	}
	return xml.NewEncoder(w).Encode(out)
}

// robots: staging не должен попасть в поиск раньше настоящего сайта.
func (s *Server) robots(w http.ResponseWriter, _ *http.Request) error {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	body := "User-agent: *\nDisallow: /cms\nDisallow: /api/\nSitemap: " + s.Config.PublicURL + "/sitemap.xml\n"
	if s.Config.Env != "production" {
		body = "User-agent: *\nDisallow: /\n"
	}
	_, err := fmt.Fprint(w, body)
	return err
}
