package httpapi

import (
	"net/http"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

func setCookie(w http.ResponseWriter, token string, life time.Duration) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: token, Path: "/", MaxAge: int(life.Seconds()), Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode})
}

type sessionInfo struct {
	Stage   string        `json:"stage"` // code: ввести код, enroll: настроить приложение, full: вход выполнен
	CSRF    string        `json:"csrf"`
	ID      int64         `json:"id"`
	Session int64         `json:"session_id"`
	Name    string        `json:"name"`
	Email   string        `json:"email"`
	Role    domain.Role   `json:"role"`
	Lang    string        `json:"lang"`
	Perms   []domain.Perm `json:"perms"`
}

func info(s app.Session) sessionInfo {
	out := sessionInfo{CSRF: s.CSRF, Name: s.Actor.Name, Email: s.Email, Lang: s.Lang, Perms: []domain.Perm{}}
	switch {
	case s.Stage == app.StageFull && s.HasTOTP:
		out.Stage, out.ID, out.Session, out.Role, out.Perms = "full", s.Actor.ID, s.ID, s.Actor.Role, s.Actor.Role.Perms()
	case s.HasTOTP:
		out.Stage = "code"
	default:
		out.Stage = "enroll"
	}
	return out
}

type loginIn struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type codeIn struct {
	Code string `json:"code"`
}

type inviteIn struct {
	Token    string `json:"token"`
	Password string `json:"password"`
}

type enrollOut struct {
	sessionInfo
	RecoveryCodes []string `json:"recovery_codes"`
}

type passwordIn struct {
	Old string `json:"old_password"`
	New string `json:"password"`
}

type langIn struct {
	Lang string `json:"lang"`
}

func at(stage string, r route) route {
	r.Stage = stage
	return r
}

// signIn ставит cookie и отдаёт сведения о новом сеансе.
func (s *Server) signIn(w http.ResponseWriter, r *http.Request, token string) (sessionInfo, error) {
	sess, err := s.Auth.Session(r.Context(), token)
	if err != nil {
		return sessionInfo{}, err
	}
	setCookie(w, token, 7*24*time.Hour)
	return info(sess), nil
}

func (s *Server) authRoutes() []route {
	return []route{
		at(stageLogin, write("POST", "/auth/login", "", "Адрес и пароль", func(w http.ResponseWriter, r *http.Request, in loginIn) (sessionInfo, error) {
			token, err := s.Auth.Login(r.Context(), in.Email, in.Password, client(r))
			if err != nil {
				return sessionInfo{}, err
			}
			return s.signIn(w, r, token)
		})),
		at(stageLogin, write("POST", "/auth/invite", "", "Задать пароль по ссылке", func(_ http.ResponseWriter, r *http.Request, in inviteIn) (okBody, error) {
			return done(s.Auth.AcceptInvite(r.Context(), in.Token, in.Password, client(r)))
		})),
		at(stagePasswd, read("/auth/session", "", "Кто вошёл", func(r *http.Request) (sessionInfo, error) { return info(sessionOf(r)), nil })),
		at(stagePasswd, write("POST", "/auth/code", "", "Код из приложения или запасной код", func(w http.ResponseWriter, r *http.Request, in codeIn) (sessionInfo, error) {
			token, err := s.Auth.Verify(r.Context(), sessionOf(r), in.Code, client(r))
			if err != nil {
				return sessionInfo{}, err
			}
			return s.signIn(w, r, token)
		})),
		at(stagePasswd, read("/auth/enroll", "", "QR-код для приложения", func(r *http.Request) (app.Enrollment, error) {
			return s.Auth.Enroll(r.Context(), sessionOf(r))
		})),
		at(stagePasswd, write("POST", "/auth/enroll", "", "Включить код и получить запасные", func(w http.ResponseWriter, r *http.Request, in codeIn) (enrollOut, error) {
			token, codes, err := s.Auth.ConfirmEnroll(r.Context(), sessionOf(r), in.Code, client(r))
			if err != nil {
				return enrollOut{}, err
			}
			i, err := s.signIn(w, r, token)
			return enrollOut{sessionInfo: i, RecoveryCodes: codes}, err
		})),
		at(stagePasswd, write("POST", "/auth/logout", "", "Выйти", func(w http.ResponseWriter, r *http.Request, _ none) (okBody, error) {
			setCookie(w, "", -time.Second)
			return done(s.Auth.Logout(r.Context(), sessionOf(r)))
		})),
		write("POST", "/me/password", domain.PermSelf, "Сменить свой пароль", func(_ http.ResponseWriter, r *http.Request, in passwordIn) (okBody, error) {
			return done(s.Auth.ChangePassword(r.Context(), sessionOf(r), in.Old, in.New))
		}),
		write("POST", "/me/lang", domain.PermSelf, "Язык интерфейса", func(_ http.ResponseWriter, r *http.Request, in langIn) (okBody, error) {
			if in.Lang != "az" && in.Lang != "ru" && in.Lang != "en" {
				return okBody{}, domain.FieldErrors{"lang": "not_an_option"}
			}
			return done(s.queries().SetLang(r.Context(), gen.SetLangParams{ID: actorOf(r).ID, Lang: in.Lang}))
		}),
		read("/me/sessions", domain.PermSelf, "Мои сеансы", func(r *http.Request) ([]gen.UserSessionsRow, error) {
			return s.queries().UserSessions(r.Context(), actorOf(r).ID)
		}),
		write("DELETE", "/me/sessions/{id}", domain.PermSelf, "Закрыть свой сеанс", func(_ http.ResponseWriter, r *http.Request, _ none) (okBody, error) {
			id, err := pathID(r)
			if err != nil {
				return okBody{}, err
			}
			_, err = s.queries().RevokeSession(r.Context(), gen.RevokeSessionParams{ID: id, UserID: actorOf(r).ID})
			return done(err)
		}),
	}
}

type userIn struct {
	Email string      `json:"email"`
	Name  string      `json:"name"`
	Role  domain.Role `json:"role"`
}

type userEdit struct {
	Name   string      `json:"name"`
	Role   domain.Role `json:"role"`
	Active bool        `json:"active"`
}

type transferIn struct {
	UserID   int64  `json:"user_id"`
	Password string `json:"password"`
}

type auditOut struct {
	Items []gen.AuditPageRow `json:"items"`
	Users []userName         `json:"users"`
}

type userName struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

func (s *Server) userRoutes() []route {
	byID := func(f func(r *http.Request, id int64) error) func(http.ResponseWriter, *http.Request, none) (okBody, error) {
		return func(_ http.ResponseWriter, r *http.Request, _ none) (okBody, error) {
			id, err := pathID(r)
			if err != nil {
				return okBody{}, err
			}
			return done(f(r, id))
		}
	}
	return []route{
		read("/users", domain.PermUsers, "Пользователи", func(r *http.Request) ([]gen.UsersRow, error) { return s.queries().Users(r.Context()) }),
		write("POST", "/users", domain.PermUsers, "Пригласить пользователя", func(_ http.ResponseWriter, r *http.Request, in userIn) (app.Invite, error) {
			return s.Auth.CreateUser(r.Context(), actorOf(r), in.Email, in.Name, in.Role)
		}),
		write("PUT", "/users/{id}", domain.PermUsers, "Имя, роль, доступ", func(_ http.ResponseWriter, r *http.Request, in userEdit) (okBody, error) {
			id, err := pathID(r)
			if err != nil {
				return okBody{}, err
			}
			return done(s.Auth.UpdateUser(r.Context(), actorOf(r), id, in.Name, in.Role, in.Active))
		}),
		write("POST", "/users/{id}/invite", domain.PermUsers, "Новая ссылка для пароля", func(_ http.ResponseWriter, r *http.Request, _ none) (app.Invite, error) {
			id, err := pathID(r)
			if err != nil {
				return app.Invite{}, err
			}
			return s.Auth.Reinvite(r.Context(), actorOf(r), id)
		}),
		write("POST", "/users/{id}/reset-code", domain.PermUsers, "Телефон потерян: настроить код заново", byID(func(r *http.Request, id int64) error {
			return s.Auth.ResetTOTP(r.Context(), actorOf(r), id)
		})),
		write("POST", "/users/{id}/close-sessions", domain.PermUsers, "Закрыть все сеансы пользователя", byID(func(r *http.Request, id int64) error {
			return s.Auth.CloseSessions(r.Context(), actorOf(r), id)
		})),
		read("/users/{id}/sessions", domain.PermUsers, "Сеансы пользователя", func(r *http.Request) ([]gen.UserSessionsRow, error) {
			id, err := pathID(r)
			if err != nil {
				return nil, err
			}
			return s.queries().UserSessions(r.Context(), id)
		}),
		write("POST", "/ownership", domain.PermOwnership, "Передать владение", func(_ http.ResponseWriter, r *http.Request, in transferIn) (okBody, error) {
			return done(s.Auth.TransferOwnership(r.Context(), sessionOf(r), in.UserID, in.Password))
		}),
		read("/audit", domain.PermAudit, "Журнал действий", func(r *http.Request) (auditOut, error) {
			q := r.URL.Query()
			items, err := s.queries().AuditPage(r.Context(), gen.AuditPageParams{UserID: intQuery(r, "user"), EntityType: q.Get("entity"), Action: q.Get("action"), Before: intQuery(r, "before")})
			if err != nil {
				return auditOut{}, err
			}
			users, err := s.queries().Users(r.Context())
			out := auditOut{Items: items, Users: []userName{}}
			for _, u := range users {
				out.Users = append(out.Users, userName{u.ID, u.Name})
			}
			return out, err
		}, "user", "entity", "action", "before"),
	}
}
