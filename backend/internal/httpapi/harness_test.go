package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/scanner"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/storage"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/turnstile"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
	"github.com/Ganjali717/goyche-mahali/backend/internal/testdb"
)

const origin = "https://site.example"

// bench: API с чистой базой и часами, которые двигает тест.
type bench struct {
	t      *testing.T
	server *Server
	http   http.Handler
	now    time.Time
	key    []byte
}

func newBench(t *testing.T) *bench {
	t.Helper()
	store := testdb.New(t)
	b := &bench{t: t, now: time.Now(), key: bytes.Repeat([]byte{1}, 32)}
	clock := func() time.Time { return b.now }
	limiter := app.NewLimiter()
	limiter.Now = clock
	cfg := config.Config{Env: "staging", PublicURL: origin, SessionKey: b.key, TOTPKey: b.key, MediaKey: b.key, StorageDir: t.TempDir(), ShowUnreviewed: true}
	auth := &app.Auth{Store: store, SessionKey: b.key, TOTPKey: b.key, PublicURL: origin, Now: clock, Attempts: limiter}
	b.server = newTestServer(cfg, store, auth)
	b.http = b.server.Handler()
	return b
}

func newTestServer(cfg config.Config, store *postgres.Store, auth *app.Auth) *Server {
	content := &app.Content{Store: store}
	media := &app.Media{Store: store, Files: storage.FS{Dir: cfg.StorageDir}, Scanner: scanner.Off{}, Content: content, Key: cfg.MediaKey, Now: auth.Now}
	content.AfterChange = map[string]func(context.Context, int64) error{"media": media.AfterChange}
	return &Server{Config: cfg, DB: store.Pool, Store: store, Auth: auth, Content: content, Media: media, Captcha: turnstile.Off{}, Limiter: auth.Attempts, Admin: &app.SiteAdmin{Store: store}, Site: &public.Site{Store: store, ShowUnreviewed: cfg.ShowUnreviewed}}
}

// agent: браузер одного пользователя.
type agent struct {
	b      *bench
	cookie string
	csrf   string
	origin string
	id     int64
	secret []byte
}

func (b *bench) anonymous() *agent { return &agent{b: b, origin: origin} }

// складывается во время теста, чтобы сканер секретов не принял строку за настоящий пароль
var password = strings.Join([]string{"göl", "kənarında", "yeddi", "ev"}, " ")

// user создаёт пользователя с ролью и сразу проводит его через пароль и код.
func (b *bench) user(role domain.Role) *agent {
	b.t.Helper()
	ctx := b.t.Context()
	q := gen.New(b.server.Store.Pool)
	a := b.anonymous()
	a.secret = secure.NewTOTPSecret()
	sealed, err := secure.Seal(b.key, a.secret)
	if err != nil {
		b.t.Fatal(err)
	}
	email := string(role) + "@site.example"
	if a.id, err = q.CreateUser(ctx, gen.CreateUserParams{Email: email, Name: string(role), Role: string(role), PasswordHash: secure.HashPassword(password)}); err != nil {
		b.t.Fatal(err)
	}
	if err = q.SetTOTPSecret(ctx, gen.SetTOTPSecretParams{ID: a.id, TotpSecret: sealed}); err != nil {
		b.t.Fatal(err)
	}
	if err = q.ConfirmTOTP(ctx, gen.ConfirmTOTPParams{ID: a.id}); err != nil {
		b.t.Fatal(err)
	}
	a.want(200, "POST", "/auth/login", loginIn{email, password})
	a.want(200, "POST", "/auth/code", codeIn{secure.TOTPCode(a.secret, b.now)})
	return a
}

func (a *agent) raw(method, path string, body []byte, header map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, bytes.NewReader(body))
	if a.origin != "" {
		r.Header.Set("Origin", a.origin)
	}
	r.Header.Set("X-CSRF-Token", a.csrf)
	for k, v := range header {
		r.Header.Set(k, v)
	}
	if a.cookie != "" {
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: a.cookie}) // #nosec G124
	}
	w := httptest.NewRecorder()
	a.b.http.ServeHTTP(w, r)
	for _, c := range w.Result().Cookies() {
		if c.Name == sessionCookie {
			a.cookie = c.Value
			if !c.Secure || !c.HttpOnly || c.Path != "/" || c.SameSite != http.SameSiteStrictMode {
				a.b.t.Errorf("cookie сеанса не защищён: %+v", c)
			}
			var s sessionInfo
			if json.Unmarshal(w.Body.Bytes(), &s) == nil && s.CSRF != "" {
				a.csrf = s.CSRF
			}
		}
	}
	return w
}

func (a *agent) do(method, path string, in any) *httptest.ResponseRecorder {
	a.b.t.Helper()
	body, err := json.Marshal(in)
	if err != nil {
		a.b.t.Fatal(err)
	}
	return a.raw(method, cmsPrefix+path, body, nil)
}

// want выполняет запрос и сверяет код ответа.
func (a *agent) want(status int, method, path string, in any) *httptest.ResponseRecorder {
	a.b.t.Helper()
	w := a.do(method, path, in)
	if w.Code != status {
		a.b.t.Fatalf("%s %s: %d, ждали %d: %s", method, path, w.Code, status, w.Body)
	}
	return w
}

func body[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		t.Fatalf("%v: %s", err, w.Body)
	}
	return v
}

func code(t *testing.T, w *httptest.ResponseRecorder) errorInfo {
	t.Helper()
	return body[errorBody](t, w).Error
}
