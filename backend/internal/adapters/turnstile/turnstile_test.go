package turnstile

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTurnstile(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("secret") != "key" {
			http.Error(w, "", http.StatusForbidden)
			return
		}
		body := `{"success":false}`
		if r.FormValue("response") == "good" {
			body = `{"success":true}`
		}
		_, _ = w.Write([]byte(body))
	}))
	defer s.Close()
	c := Turnstile{Secret: "key", URL: s.URL}
	for token, want := range map[string]bool{"good": true, "bad": false, "": false} {
		if got, err := c.Human(t.Context(), token, "::1"); got != want || err != nil {
			t.Errorf("%q: %v %v", token, got, err)
		}
	}
	if ok, err := (Turnstile{Secret: "x", URL: s.URL}).Human(t.Context(), "good", ""); ok || err == nil {
		t.Error("ошибка сервера принята за человека")
	}
}
