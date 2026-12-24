package httpapi

import (
	"encoding/base32"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
)

func TestInviteEnrollAndLogin(t *testing.T) {
	b := newBench(t)
	owner := b.user(domain.Owner)
	inv := body[app.Invite](t, owner.want(200, "POST", "/users", userIn{"aygun@site.example", "Aygün", domain.Editor}))
	token := inv.Link[strings.Index(inv.Link, "#")+1:]

	a := b.anonymous()
	if e := code(t, a.want(422, "POST", "/auth/invite", inviteIn{token, "qısa"})); e.Fields["password"] != "password_short" {
		t.Errorf("слабый пароль: %+v", e)
	}
	a.want(200, "POST", "/auth/invite", inviteIn{token, password})
	a.want(410, "POST", "/auth/invite", inviteIn{token, password}) // ссылка одноразовая

	s := body[sessionInfo](t, a.want(200, "POST", "/auth/login", loginIn{"AYGUN@site.example", password}))
	if s.Stage != "enroll" || len(s.Perms) != 0 {
		t.Fatalf("после пароля: %+v", s)
	}
	a.want(401, "GET", "/users", nil) // без кода в CMS не попасть
	a.want(401, "GET", "/me/sessions", nil)

	first := body[app.Enrollment](t, a.want(200, "GET", "/auth/enroll", nil))
	again := body[app.Enrollment](t, a.want(200, "GET", "/auth/enroll", nil))
	if first.Secret != again.Secret || !strings.HasPrefix(first.QR, "data:image/png;base64,") {
		t.Error("секрет сменился при обновлении страницы")
	}
	secret, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(first.Secret)
	if err != nil {
		t.Fatal(err)
	}
	a.want(401, "POST", "/auth/enroll", codeIn{"000000"})
	before := a.cookie
	out := body[enrollOut](t, a.want(200, "POST", "/auth/enroll", codeIn{secure.TOTPCode(secret, b.now)}))
	if out.Stage != "full" || len(out.RecoveryCodes) != 10 || a.cookie == before {
		t.Fatalf("настройка кода: %+v", out)
	}
	a.want(200, "GET", "/me/sessions", nil)
	a.want(403, "GET", "/auth/enroll", nil) // подтверждённый секрет больше не показывается

	// тот же код второй раз не проходит, запасной код проходит один раз
	c := b.anonymous()
	c.want(200, "POST", "/auth/login", loginIn{"aygun@site.example", password})
	c.want(401, "POST", "/auth/code", codeIn{secure.TOTPCode(secret, b.now)})
	c.want(200, "POST", "/auth/code", codeIn{strings.ToUpper(out.RecoveryCodes[0])})
	d := b.anonymous()
	d.want(200, "POST", "/auth/login", loginIn{"aygun@site.example", password})
	d.want(401, "POST", "/auth/code", codeIn{out.RecoveryCodes[0]})
}

func TestLoginIsRateLimitedAndDoesNotRevealUsers(t *testing.T) {
	b := newBench(t)
	b.user(domain.Editor)
	a := b.anonymous()
	unknown := a.do("POST", "/auth/login", loginIn{"yoxdur@site.example", "x"})
	wrong := a.do("POST", "/auth/login", loginIn{"editor@site.example", "x"})
	if unknown.Code != 401 || unknown.Body.String() != wrong.Body.String() {
		t.Errorf("ответы различаются: %s / %s", unknown.Body, wrong.Body)
	}
	for i := range 5 { // ответы совпадают на каждом шаге, в том числе когда попытки кончились
		b.now = b.now.Add(time.Minute)
		unknown, wrong := a.do("POST", "/auth/login", loginIn{"yoxdur@site.example", "x"}), a.do("POST", "/auth/login", loginIn{"editor@site.example", "x"})
		if unknown.Code != wrong.Code || unknown.Body.String() != wrong.Body.String() || (wrong.Code == 429) != (i == 4) {
			t.Errorf("попытка %d: %d %s / %d %s", i+2, unknown.Code, unknown.Body, wrong.Code, wrong.Body)
		}
	}
	if w := a.do("POST", "/auth/login", loginIn{"editor@site.example", password}); w.Code != 429 {
		t.Errorf("после пяти ошибок вход открыт: %d", w.Code)
	}
	b.now = b.now.Add(16 * time.Minute)
	a.want(200, "POST", "/auth/login", loginIn{"editor@site.example", password})
	for i := range int64(12) {
		a.do("POST", "/auth/login", loginIn{itoa(i) + "@site.example", "x"})
	}
	if w := a.do("POST", "/auth/login", loginIn{"yeni@site.example", "x"}); w.Code != 429 {
		t.Errorf("перебор адресов не ограничен: %d", w.Code)
	}
}

func TestCodeGuessingLocksAccount(t *testing.T) {
	b := newBench(t)
	b.user(domain.Editor)
	a := b.anonymous()
	a.want(200, "POST", "/auth/login", loginIn{"editor@site.example", password})
	for range 5 {
		a.want(401, "POST", "/auth/code", codeIn{"123"})
	}
	a.want(429, "POST", "/auth/code", codeIn{"123"})
}

func TestForeignPagesCannotWrite(t *testing.T) {
	b := newBench(t)
	a := b.user(domain.Owner)
	a.origin = "https://evil.example"
	if e := code(t, a.want(403, "POST", "/me/lang", langIn{"ru"})); e.Code != "bad_origin" {
		t.Errorf("чужой Origin: %s", e.Code)
	}
	a.origin = ""
	a.want(403, "POST", "/me/lang", langIn{"ru"})
	a.origin = origin
	good := a.csrf
	a.csrf = "x"
	if e := code(t, a.want(403, "POST", "/me/lang", langIn{"ru"})); e.Code != "bad_csrf" {
		t.Errorf("без CSRF: %s", e.Code)
	}
	a.csrf = good
	a.want(200, "POST", "/me/lang", langIn{"ru"})
	c := b.anonymous()
	c.origin = "https://evil.example"
	c.want(403, "POST", "/auth/login", loginIn{"owner@site.example", password})
}

func TestLosingAccessClosesSessions(t *testing.T) {
	b := newBench(t)
	owner, editor := b.user(domain.Owner), b.user(domain.Editor)
	path := "/users/" + itoa(editor.id)
	editor.want(200, "GET", "/me/sessions", nil)
	owner.want(200, "PUT", path, userEdit{"Redaktor", domain.Author, true})
	editor.want(401, "GET", "/me/sessions", nil) // роль сменилась: войти заново

	editor.want(200, "POST", "/auth/login", loginIn{"editor@site.example", password})
	owner.want(200, "POST", path+"/reset-code", nil)
	if s := body[sessionInfo](t, editor.want(200, "POST", "/auth/login", loginIn{"editor@site.example", password})); s.Stage != "enroll" {
		t.Errorf("после сброса код должен настраиваться заново: %s", s.Stage)
	}
	owner.want(200, "PUT", path, userEdit{"Redaktor", domain.Author, false})
	editor.want(401, "GET", "/auth/session", nil)
	editor.want(401, "POST", "/auth/login", loginIn{"editor@site.example", password})

	editor.want(401, "POST", "/auth/logout", nil)
	owner.want(200, "POST", "/auth/logout", nil)
	owner.want(401, "GET", "/users", nil)
}

func TestOwnerIsProtected(t *testing.T) {
	b := newBench(t)
	owner, admin := b.user(domain.Owner), b.user(domain.Admin)
	path := "/users/" + itoa(owner.id)
	admin.want(403, "PUT", path, userEdit{"x", domain.Author, false})
	admin.want(403, "POST", path+"/reset-code", nil)
	admin.want(403, "POST", path+"/invite", nil)
	admin.want(403, "POST", "/users", userIn{"yeni@site.example", "Yeni", domain.Owner})
	admin.want(403, "PUT", "/users/"+itoa(admin.id), userEdit{"x", domain.Owner, true})
	admin.want(403, "POST", "/ownership", transferIn{admin.id, password})

	owner.want(422, "POST", "/ownership", transferIn{admin.id, "səhv parol"})
	owner.want(200, "POST", "/ownership", transferIn{admin.id, password})
	if s := body[sessionInfo](t, admin.want(200, "GET", "/auth/session", nil)); s.Role != domain.Owner {
		t.Errorf("владение не передано: %s", s.Role)
	}
	owner.want(403, "POST", "/ownership", transferIn{admin.id, password})
}

// Каждый адрес CMS проверяется для каждой роли: запрещённое должно отвечать 403 ещё до разбора тела.
func TestEveryRouteForEveryRole(t *testing.T) {
	b := newBench(t)
	agents := map[domain.Role]*agent{}
	for _, r := range domain.Roles {
		agents[r] = b.user(r)
	}
	denied := map[domain.Role]int{}
	for _, rt := range b.server.routes() {
		if !strings.HasPrefix(rt.Path, cmsPrefix) {
			continue
		}
		path := strings.NewReplacer("{entity}", "village", "{id}", "999999", "{rev}", "999999", "{n}", "1", "{lang}", "ru", "{key}", "x", "{format}", "csv").Replace(rt.Path)
		if rt.Perm == "" {
			if rt.Stage == "" {
				t.Errorf("%s %s: не указано право", rt.Method, rt.Path)
			}
			continue
		}
		if w := b.anonymous().raw(rt.Method, path, []byte("{"), nil); w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s без входа: %d", rt.Method, rt.Path, w.Code)
		}
		for role, a := range agents {
			if role.Can(rt.Perm) {
				continue
			}
			denied[role]++
			if w := a.raw(rt.Method, path, []byte("{"), nil); w.Code != http.StatusForbidden {
				t.Errorf("%s %s для %s: %d, ждали 403", rt.Method, rt.Path, role, w.Code)
			}
		}
	}
	for _, r := range []domain.Role{domain.Admin, domain.Editor, domain.Author, domain.Moderator, domain.Translator} {
		if denied[r] == 0 {
			t.Errorf("для роли %s ничего не запрещено", r)
		}
	}
}
