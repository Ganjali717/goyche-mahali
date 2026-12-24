package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

type ping struct{ err error }

func (p ping) Ping(context.Context) error { return p.err }

func TestHealth(t *testing.T) {
	for _, c := range []struct {
		path string
		err  error
		want int
	}{
		{"/healthz", errors.New("нет базы"), http.StatusOK},
		{"/readyz", nil, http.StatusOK},
		{"/readyz", errors.New("нет базы"), http.StatusServiceUnavailable},
	} {
		w := httptest.NewRecorder()
		mux := http.NewServeMux()
		(&Server{DB: ping{c.err}}).health(mux)
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, c.path, nil))
		if w.Code != c.want {
			t.Errorf("%s при %v: %d, ждали %d", c.path, c.err, w.Code, c.want)
		}
	}
}
