package app

import (
	"context"
	"encoding/base64"
	"errors"
	"net/mail"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"rsc.io/qr"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
)

const (
	stagePassword = "password" // пароль верный, кода ещё не было
	StageFull     = "full"

	passwordStage = 10 * time.Minute
	fullStage     = 7 * 24 * time.Hour // и не дольше 12 часов без действий
)

var (
	ErrBadLogin = errors.New("неверный адрес или пароль")
	ErrBadCode  = errors.New("неверный код")
	ErrLocked   = errors.New("слишком много попыток")
	ErrBadLink  = errors.New("ссылка недействительна")
)

type Auth struct {
	Store      *postgres.Store
	SessionKey []byte
	TOTPKey    []byte
	PublicURL  string
	Now        func() time.Time
	Attempts   *Limiter
}

type Client struct{ IP, UserAgent string }

func (a *Auth) now() time.Time {
	if a.Now != nil {
		return a.Now()
	}
	return time.Now()
}

func (a *Auth) q() *gen.Queries { return gen.New(a.Store.Pool) }

func actorOf(u gen.AppUser) domain.Actor {
	return domain.Actor{ID: u.ID, Name: u.Name, Role: domain.Role(u.Role)}
}

// Login проверяет пароль и открывает сеанс первой ступени. Работать с ним нельзя, пока не введён код.
func (a *Auth) Login(ctx context.Context, email, password string, c Client) (string, error) {
	if !a.Attempts.Allow("login:"+c.IP, 10, time.Minute) {
		return "", ErrLocked
	}
	// Ошибки считаем и для незнакомых адресов: иначе отказ «слишком много попыток» выдал бы, кто зарегистрирован.
	key := "failed:" + strings.ToLower(strings.TrimSpace(email))
	if a.Attempts.Blocked(key, 5, 15*time.Minute) {
		return "", ErrLocked
	}
	u, err := a.q().UserByEmail(ctx, strings.TrimSpace(email))
	if errors.Is(err, pgx.ErrNoRows) {
		secure.CheckPassword("", password)
		a.Attempts.Hit(key)
		return "", ErrBadLogin
	}
	if err != nil {
		return "", err
	}
	if !secure.CheckPassword(u.PasswordHash, password) || !u.Active {
		a.Attempts.Hit(key)
		if err := a.q().LoginFailed(ctx, u.ID); err != nil {
			return "", err
		}
		return "", errors.Join(ErrBadLogin, postgres.Audit(ctx, a.Store.Pool, actorOf(u), "login_failed", "user", u.ID, u.Name, nil))
	}
	if u.LockedUntil != nil && u.LockedUntil.After(a.now()) {
		return "", ErrLocked // об этом узнаёт только тот, кто знает пароль
	}
	return a.open(ctx, a.q(), u.ID, stagePassword, c)
}

func (a *Auth) open(ctx context.Context, q *gen.Queries, user int64, stage string, c Client) (string, error) {
	token, life := secure.Token(), passwordStage
	if stage == StageFull {
		life = fullStage
	}
	_, err := q.CreateSession(ctx, gen.CreateSessionParams{
		TokenHash: secure.Digest(a.SessionKey, "session", token), UserID: user, Stage: stage, Csrf: secure.Token(),
		UserAgent: cut(c.UserAgent, 300), Ip: c.IP, ExpiresAt: a.now().Add(life),
	})
	return token, err
}

func cut(s string, n int) string {
	r := []rune(s)
	return string(r[:min(len(r), n)])
}

type Session struct {
	ID      int64
	Stage   string
	CSRF    string
	Email   string
	Lang    string
	HasTOTP bool
	Actor   domain.Actor
}

func (a *Auth) Session(ctx context.Context, token string) (Session, error) {
	if token == "" {
		return Session{}, postgres.ErrNotFound
	}
	s, err := a.q().SessionByToken(ctx, secure.Digest(a.SessionKey, "session", token))
	if errors.Is(err, pgx.ErrNoRows) {
		return Session{}, postgres.ErrNotFound
	}
	if err != nil {
		return Session{}, err
	}
	out := Session{ID: s.ID, Stage: s.Stage, CSRF: s.Csrf, Email: s.Email, Lang: s.Lang, HasTOTP: s.HasTotp,
		Actor: domain.Actor{ID: s.UserID, Name: s.Name, Role: domain.Role(s.Role)}}
	return out, a.q().TouchSession(ctx, s.ID)
}

// upgrade закрывает сеанс первой ступени и открывает полный с новым токеном.
func (a *Auth) upgrade(ctx context.Context, q *gen.Queries, s Session, c Client) (string, error) {
	if _, err := q.RevokeSession(ctx, gen.RevokeSessionParams{ID: s.ID, UserID: s.Actor.ID}); err != nil {
		return "", err
	}
	if err := q.LoginSucceeded(ctx, s.Actor.ID); err != nil {
		return "", err
	}
	return a.open(ctx, q, s.Actor.ID, StageFull, c)
}

// Verify принимает код из приложения или запасной код.
func (a *Auth) Verify(ctx context.Context, s Session, code string, c Client) (string, error) {
	var token string
	var refused error
	err := a.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		u, err := q.LockUser(ctx, s.Actor.ID)
		if err != nil {
			return err
		}
		if u.LockedUntil != nil && u.LockedUntil.After(a.now()) {
			refused = ErrLocked
			return nil
		}
		if u.TotpConfirmedAt == nil {
			return ErrForbidden
		}
		how := "login"
		ok, err := a.checkCode(ctx, q, u, code)
		if err == nil && !ok {
			how = "login_recovery"
			var n int64
			n, err = q.UseRecoveryCode(ctx, gen.UseRecoveryCodeParams{UserID: u.ID, CodeHash: secure.Digest(a.TOTPKey, "recovery", secure.NormalRecoveryCode(code))})
			ok = n == 1
		}
		if err != nil {
			return err
		}
		if !ok {
			refused = ErrBadCode // неудачную попытку надо сохранить, поэтому транзакция не откатывается
			return q.LoginFailed(ctx, u.ID)
		}
		if token, err = a.upgrade(ctx, q, s, c); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, s.Actor, how, "user", u.ID, u.Name, nil)
	})
	return token, errors.Join(err, refused)
}

func (a *Auth) checkCode(ctx context.Context, q *gen.Queries, u gen.AppUser, code string) (bool, error) {
	secret, err := secure.Open(a.TOTPKey, u.TotpSecret)
	if err != nil {
		return false, err
	}
	step, ok := secure.CheckTOTP(secret, code, a.now())
	if !ok {
		return false, nil
	}
	n, err := q.UseTOTPStep(ctx, gen.UseTOTPStepParams{ID: u.ID, Step: step})
	return n == 1, err
}

type Enrollment struct {
	Secret string `json:"secret"`
	QR     string `json:"qr"` // data:image/png
}

// Enroll готовит секрет для приложения-аутентификатора. Подтверждённый секрет здесь не меняется и не показывается.
func (a *Auth) Enroll(ctx context.Context, s Session) (Enrollment, error) {
	u, err := a.q().UserByID(ctx, s.Actor.ID)
	if err != nil {
		return Enrollment{}, err
	}
	if u.TotpConfirmedAt != nil {
		return Enrollment{}, ErrForbidden
	}
	var secret []byte
	if u.TotpSecret != nil { // страницу обновили: код в приложении должен остаться прежним
		if secret, err = secure.Open(a.TOTPKey, u.TotpSecret); err != nil {
			return Enrollment{}, err
		}
	} else {
		secret = secure.NewTOTPSecret()
		sealed, err := secure.Seal(a.TOTPKey, secret)
		if err != nil {
			return Enrollment{}, err
		}
		if err := a.q().SetTOTPSecret(ctx, gen.SetTOTPSecretParams{ID: u.ID, TotpSecret: sealed}); err != nil {
			return Enrollment{}, err
		}
	}
	img, err := qr.Encode(secure.TOTPURL(secret, u.Email), qr.M)
	if err != nil {
		return Enrollment{}, err
	}
	return Enrollment{Secret: secure.TOTPText(secret), QR: "data:image/png;base64," + base64.StdEncoding.EncodeToString(img.PNG())}, nil
}

// ConfirmEnroll включает TOTP, выдаёт запасные коды и открывает полный сеанс.
func (a *Auth) ConfirmEnroll(ctx context.Context, s Session, code string, c Client) (string, []string, error) {
	if !a.Attempts.Allow("enroll:"+s.Email, 10, time.Minute) {
		return "", nil, ErrLocked
	}
	var token string
	codes := make([]string, 10)
	err := a.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		u, err := q.LockUser(ctx, s.Actor.ID)
		if err != nil {
			return err
		}
		if u.TotpConfirmedAt != nil || u.TotpSecret == nil {
			return ErrForbidden
		}
		secret, err := secure.Open(a.TOTPKey, u.TotpSecret)
		if err != nil {
			return err
		}
		step, ok := secure.CheckTOTP(secret, code, a.now())
		if !ok {
			return ErrBadCode
		}
		if err := q.ConfirmTOTP(ctx, gen.ConfirmTOTPParams{ID: u.ID, TotpLastStep: step}); err != nil {
			return err
		}
		if err := q.DeleteRecoveryCodes(ctx, u.ID); err != nil {
			return err
		}
		for i := range codes {
			codes[i] = secure.RecoveryCode()
			if err := q.AddRecoveryCode(ctx, gen.AddRecoveryCodeParams{UserID: u.ID, CodeHash: secure.Digest(a.TOTPKey, "recovery", codes[i])}); err != nil {
				return err
			}
		}
		if token, err = a.upgrade(ctx, q, s, c); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, s.Actor, "totp_enabled", "user", u.ID, u.Name, nil)
	})
	return token, codes, err
}

func (a *Auth) Logout(ctx context.Context, s Session) error {
	_, err := a.q().RevokeSession(ctx, gen.RevokeSessionParams{ID: s.ID, UserID: s.Actor.ID})
	return err
}

// AcceptInvite задаёт пароль по одноразовой ссылке. Вход после этого обычный, с кодом.
func (a *Auth) AcceptInvite(ctx context.Context, token, password string, c Client) error {
	if !a.Attempts.Allow("invite:"+c.IP, 10, time.Minute) {
		return ErrLocked
	}
	return a.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		id, err := q.UseInvite(ctx, secure.Digest(a.SessionKey, "invite", token))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrBadLink
		}
		if err != nil {
			return err
		}
		u, err := q.LockUser(ctx, id)
		if err != nil {
			return err
		}
		if !u.Active {
			return ErrBadLink
		}
		return setPassword(ctx, tx, u, password, 0)
	})
}

// setPassword меняет пароль и закрывает остальные сеансы.
func setPassword(ctx context.Context, tx pgx.Tx, u gen.AppUser, password string, keep int64) error {
	if code := secure.PasswordProblem(password, u.Email); code != "" {
		return domain.FieldErrors{"password": code}
	}
	q := gen.New(tx)
	if err := q.SetPassword(ctx, gen.SetPasswordParams{ID: u.ID, PasswordHash: secure.HashPassword(password)}); err != nil {
		return err
	}
	if err := q.RevokeUserSessions(ctx, gen.RevokeUserSessionsParams{UserID: u.ID, ExceptID: keep}); err != nil {
		return err
	}
	return postgres.Audit(ctx, tx, actorOf(u), "password_changed", "user", u.ID, u.Name, nil)
}

func (a *Auth) ChangePassword(ctx context.Context, s Session, old, password string) error {
	if !a.Attempts.Allow("password:"+s.Email, 5, time.Minute) {
		return ErrLocked
	}
	return a.Store.Tx(ctx, func(tx pgx.Tx) error {
		u, err := gen.New(tx).LockUser(ctx, s.Actor.ID)
		if err != nil {
			return err
		}
		if !secure.CheckPassword(u.PasswordHash, old) {
			return domain.FieldErrors{"old_password": "wrong_password"}
		}
		return setPassword(ctx, tx, u, password, s.ID)
	})
}

// CreateFirst создаёт пользователя из командной строки: владельца, а если он уже есть, администратора.
func (a *Auth) CreateFirst(ctx context.Context, email, name, password string) (domain.Role, error) {
	role := domain.Owner
	err := a.Store.Tx(ctx, func(tx pgx.Tx) error {
		var exists bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM app_user WHERE role = 'owner')").Scan(&exists); err != nil {
			return err
		}
		if exists {
			role = domain.Admin
		}
		id, err := createUser(ctx, tx, email, name, role)
		if err != nil {
			return err
		}
		u, err := gen.New(tx).LockUser(ctx, id)
		if err != nil {
			return err
		}
		return setPassword(ctx, tx, u, password, 0)
	})
	return role, err
}

func createUser(ctx context.Context, tx pgx.Tx, email, name string, role domain.Role) (int64, error) {
	errs := domain.FieldErrors{}
	email, name = strings.TrimSpace(email), strings.Join(strings.Fields(name), " ")
	if addr, err := mail.ParseAddress(email); err != nil || addr.Address != email || len(email) > 200 {
		errs["email"] = "bad_email"
	}
	if name == "" || len(name) > 200 {
		errs["name"] = "required"
	}
	if !role.Valid() {
		errs["role"] = "not_an_option"
	}
	if len(errs) > 0 {
		return 0, errs
	}
	id, err := gen.New(tx).CreateUser(ctx, gen.CreateUserParams{Email: email, Name: name, Role: string(role)})
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.ConstraintName == "app_user_email" {
		return 0, domain.FieldErrors{"email": "email_taken"}
	}
	return id, err
}

// Limiter считает попытки в памяти: процесс API один.
type Limiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
	Now  func() time.Time
}

func NewLimiter() *Limiter { return &Limiter{hits: map[string][]time.Time{}, Now: time.Now} }

// Allow разрешает не больше n событий за окно и засчитывает это событие.
func (l *Limiter) Allow(key string, n int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.full(key, n, window) {
		return false
	}
	l.add(key)
	return true
}

// Blocked проверяет, исчерпан ли предел, и ничего не засчитывает.
func (l *Limiter) Blocked(key string, n int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.full(key, n, window)
}

// Hit засчитывает событие.
func (l *Limiter) Hit(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.add(key)
}

func (l *Limiter) full(key string, n int, window time.Duration) bool {
	now, fresh := l.Now(), 0
	for _, t := range l.hits[key] {
		if now.Sub(t) < window {
			fresh++
		}
	}
	return fresh >= n
}

func (l *Limiter) add(key string) {
	now := l.Now()
	if len(l.hits) > 10_000 { // забываем старое, чтобы память не росла
		for k, v := range l.hits {
			if now.Sub(v[len(v)-1]) > time.Hour {
				delete(l.hits, k)
			}
		}
	}
	list := append(l.hits[key], now)
	l.hits[key] = list[max(0, len(list)-20):] // пределы меньше двадцати, старше помнить незачем
}
