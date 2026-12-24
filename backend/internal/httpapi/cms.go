package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

const (
	cmsPrefix   = "/api/cms/v1"
	maxBody     = 2 << 20
	stageLogin  = "login"  // сеанс не нужен
	stagePasswd = "passwd" // хватает сеанса первой ступени
)

type sessionKey struct{}

func sessionOf(r *http.Request) app.Session {
	s, _ := r.Context().Value(sessionKey{}).(app.Session)
	return s
}

func actorOf(r *http.Request) domain.Actor { return sessionOf(r).Actor }

// guard проверяет каждый запрос CMS: откуда он пришёл, кто его прислал и что ему можно.
func (s *Server) guard(rt route, w http.ResponseWriter, r *http.Request) (*http.Request, error) {
	w.Header().Set("Cache-Control", "no-store")
	write := r.Method != http.MethodGet && r.Method != http.MethodHead
	if write && !s.sameOrigin(r) {
		return r, fail(http.StatusForbidden, "bad_origin")
	}
	if rt.BigBody == 0 {
		r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	} else {
		r.Body = http.MaxBytesReader(w, r.Body, rt.BigBody)
	}
	if rt.Stage == stageLogin {
		return r, nil
	}
	token := ""
	if c, err := r.Cookie(sessionCookie); err == nil {
		token = c.Value
	}
	sess, err := s.Auth.Session(r.Context(), token)
	if errors.Is(err, postgres.ErrNotFound) {
		return r, fail(http.StatusUnauthorized, "login_required")
	}
	if err != nil {
		return r, err
	}
	if write && r.Header.Get("X-CSRF-Token") != sess.CSRF {
		return r, fail(http.StatusForbidden, "bad_csrf")
	}
	if rt.Stage != stagePasswd {
		if sess.Stage != app.StageFull || !sess.HasTOTP {
			return r, fail(http.StatusUnauthorized, "code_required")
		}
		if !sess.Actor.Role.Can(rt.Perm) {
			return r, app.ErrForbidden
		}
	}
	return r.WithContext(context.WithValue(r.Context(), sessionKey{}, sess)), nil
}

// sameOrigin: запись принимаем только со страниц нашего сайта.
func (s *Server) sameOrigin(r *http.Request) bool {
	if o := r.Header.Get("Origin"); o != "" {
		u, err := url.Parse(s.Config.PublicURL)
		return err == nil && o == u.Scheme+"://"+u.Host
	}
	return r.Header.Get("Sec-Fetch-Site") == "same-origin"
}

func client(r *http.Request) app.Client {
	ip := r.Header.Get("X-Real-IP") // ставит Caddy; снаружи до API не достучаться
	if net.ParseIP(ip) == nil {
		ip, _, _ = net.SplitHostPort(r.RemoteAddr)
	}
	return app.Client{IP: ip, UserAgent: r.UserAgent()}
}

func decode[T any](r *http.Request) (T, error) {
	var v T
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(&v); err != nil {
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			return v, err
		}
		return v, fail(http.StatusBadRequest, "bad_json")
	}
	return v, nil
}

func pathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		return 0, postgres.ErrNotFound
	}
	return id, nil
}

type okBody struct {
	OK bool `json:"ok"`
}

// read и write описывают адреса CMS: типы тела и ответа попадают в openapi.yaml.
func read[Out any](path string, perm domain.Perm, summary string, f func(r *http.Request) (Out, error), query ...string) route {
	var out Out
	return route{Method: "GET", Path: cmsPrefix + path, Perm: perm, Summary: summary, Query: query, Out: out, Handle: func(w http.ResponseWriter, r *http.Request) error {
		v, err := f(r)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, v)
		return nil
	}}
}

func write[In, Out any](method, path string, perm domain.Perm, summary string, f func(w http.ResponseWriter, r *http.Request, in In) (Out, error)) route {
	var in In
	var out Out
	return route{Method: method, Path: cmsPrefix + path, Perm: perm, Summary: summary, In: in, Out: out, Handle: func(w http.ResponseWriter, r *http.Request) error {
		in, err := decode[In](r)
		if err != nil {
			return err
		}
		v, err := f(w, r, in)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, v)
		return nil
	}}
}

type none struct{}

func done(err error) (okBody, error) { return okBody{OK: err == nil}, err }

func intQuery(r *http.Request, name string) int64 {
	n, _ := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get(name)), 10, 64)
	return max(n, 0)
}
