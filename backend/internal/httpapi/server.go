// Package httpapi: HTTP-вход платформы.
package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"runtime/debug"
	"slices"
	"strings"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/turnstile"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
)

const sessionCookie = "__Host-goyce"

type Pinger interface{ Ping(context.Context) error }

type Server struct {
	Config  config.Config
	DB      Pinger
	Site    *public.Site
	Store   *postgres.Store
	Auth    *app.Auth
	Content *app.Content
	Media   *app.Media
	Captcha turnstile.Checker
	Limiter *app.Limiter
	Admin   *app.SiteAdmin
}

func (s *Server) queries() *gen.Queries { return gen.New(s.Store.Pool) }

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Warn("ответ не отправлен", "err", err)
	}
}

func (s *Server) health(mux *http.ServeMux) {
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := s.DB.Ping(ctx); err != nil {
			slog.Error("база недоступна", "err", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "no database"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
}

func (s *Server) routes() []route {
	return slices.Concat(s.publicRoutes(), s.authRoutes(), s.userRoutes(), s.contentRoutes(), s.workRoutes(), s.mediaRoutes(), s.submissionRoutes(), s.siteRoutes())
}

func (s *Server) handle(r route) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		err := error(nil)
		if strings.ContainsRune(req.URL.Path, 0) || strings.Contains(req.URL.RawQuery, "%00") { // PostgreSQL такой байт не принимает
			err = fail(http.StatusBadRequest, "bad_request")
		} else {
			if strings.HasPrefix(r.Path, cmsPrefix) {
				req, err = s.guard(r, w, req)
			}
			if err == nil {
				err = r.Handle(w, req)
			}
		}
		if err != nil {
			writeError(w, req, err)
		}
	})
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.health(mux)
	for _, r := range s.routes() {
		mux.Handle(r.Method+" "+r.Path, s.handle(r))
	}
	mux.Handle("GET /media/p/{key...}", s.handle(route{Handle: s.publicFile}))
	mux.Handle("GET /media/s/{key...}", s.handle(route{Handle: s.signedFile}))
	mux.Handle("GET /sitemap.xml", s.handle(route{Handle: s.sitemap}))
	mux.Handle("GET /robots.txt", s.handle(route{Handle: s.robots}))
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusNotFound, errorBody{errorInfo{Code: "not_found"}})
	})
	return recoverPanics(mux)
}

func recoverPanics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				slog.Error("паника", "path", r.URL.Path, "err", v, "stack", string(debug.Stack()))
				writeJSON(w, http.StatusInternalServerError, errorBody{errorInfo{Code: "internal"}})
			}
		}()
		w.Header().Set("X-Content-Type-Options", "nosniff")
		next.ServeHTTP(w, r)
	})
}
