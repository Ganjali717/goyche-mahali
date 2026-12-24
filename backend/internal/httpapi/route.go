package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/scanner"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

// route описывает один адрес API. По этой таблице строятся роутер, openapi.yaml и тест прав.
type route struct {
	Method, Path string
	Perm         domain.Perm // пусто: доступно всем
	Summary      string
	Query        []string // параметры строки запроса
	In, Out      any      // образцы тел для openapi.yaml
	Stage        string   // ступень входа, если не нужен полный сеанс
	BigBody      int64    // предел тела, если он больше обычного
	Handle       func(w http.ResponseWriter, r *http.Request) error
}

type errorBody struct {
	Error errorInfo `json:"error"`
}

type errorInfo struct {
	Code    string            `json:"code"`
	Fields  map[string]string `json:"fields,omitempty"`
	Version int               `json:"version,omitempty"`
	By      string            `json:"by,omitempty"`
}

// httpError: ошибка с готовым кодом ответа.
type httpError struct {
	status int
	code   string
}

func (e *httpError) Error() string { return e.code }

func fail(status int, code string) error { return &httpError{status, code} }

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	var he *httpError
	var fields domain.FieldErrors
	var conflict *app.ConflictError
	var tooBig *http.MaxBytesError
	status, info := http.StatusInternalServerError, errorInfo{Code: "internal"}
	switch {
	case errors.As(err, &he):
		status, info = he.status, errorInfo{Code: he.code}
	case errors.As(err, &fields):
		status, info = http.StatusUnprocessableEntity, errorInfo{Code: "invalid", Fields: fields}
	case errors.As(err, &conflict):
		status, info = http.StatusConflict, errorInfo{Code: "conflict", Version: conflict.Version, By: conflict.By}
	case errors.Is(err, postgres.ErrNotFound):
		status, info = http.StatusNotFound, errorInfo{Code: "not_found"}
	case errors.Is(err, app.ErrForbidden):
		status, info = http.StatusForbidden, errorInfo{Code: "forbidden"}
	case errors.Is(err, app.ErrBadLogin):
		status, info = http.StatusUnauthorized, errorInfo{Code: "bad_login"}
	case errors.Is(err, app.ErrBadCode):
		status, info = http.StatusUnauthorized, errorInfo{Code: "bad_code"}
	case errors.Is(err, app.ErrBadLink):
		status, info = http.StatusGone, errorInfo{Code: "bad_link"}
	case errors.Is(err, scanner.ErrInfected):
		status, info = http.StatusUnprocessableEntity, errorInfo{Code: "invalid", Fields: map[string]string{"file": "infected"}}
	case errors.Is(err, app.ErrScanner):
		status, info = http.StatusServiceUnavailable, errorInfo{Code: "scanner_unavailable"}
	case errors.Is(err, app.ErrLocked):
		w.Header().Set("Retry-After", "60")
		status, info = http.StatusTooManyRequests, errorInfo{Code: "rate_limited"}
	case errors.As(err, &tooBig):
		status, info = http.StatusRequestEntityTooLarge, errorInfo{Code: "too_large"}
	case r.Context().Err() != nil:
		return // читатель закрыл страницу
	default:
		slog.Error("запрос не выполнен", "method", r.Method, "path", r.URL.Path, "err", err)
	}
	writeJSON(w, status, errorBody{info})
}

// sendCached отвечает с ETag: браузер переспрашивает каждый раз, но тело скачивает, только если оно изменилось.
func sendCached(w http.ResponseWriter, r *http.Request, v any) error {
	body, err := json.Marshal(v)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(body)
	tag := `"` + hex.EncodeToString(sum[:12]) + `"`
	w.Header().Set("ETag", tag)
	w.Header().Set("Cache-Control", "public, no-cache")
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return nil
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, err = w.Write(body)
	return err
}
