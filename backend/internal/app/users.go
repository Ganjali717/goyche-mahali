package app

import (
	"context"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
)

// Invite: ссылка показывается администратору один раз, он передаёт её сам.
type Invite struct {
	UserID int64  `json:"user_id"`
	Link   string `json:"link"`
}

// manage выполняет действие над другим пользователем. Владельца и самого себя так менять нельзя.
func (a *Auth) manage(ctx context.Context, actor domain.Actor, id int64, action string, f func(q *gen.Queries, tx pgx.Tx, u gen.AppUser) error) error {
	return a.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		u, err := q.LockUser(ctx, id)
		if err != nil {
			return postgres.NotFound(err)
		}
		if u.Role == string(domain.Owner) || u.ID == actor.ID {
			return ErrForbidden
		}
		if err := f(q, tx, u); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, action, "user", u.ID, u.Name, nil)
	})
}

func (a *Auth) invite(ctx context.Context, q *gen.Queries, user int64) (Invite, error) {
	token := secure.Token()
	if err := q.CancelInvites(ctx, user); err != nil {
		return Invite{}, err
	}
	err := q.CreateInvite(ctx, gen.CreateInviteParams{TokenHash: secure.Digest(a.SessionKey, "invite", token), UserID: user})
	// токен после #: он не уходит на сервер и не попадает в журналы
	return Invite{UserID: user, Link: a.PublicURL + "/cms/invite#" + token}, err
}

func (a *Auth) CreateUser(ctx context.Context, actor domain.Actor, email, name string, role domain.Role) (Invite, error) {
	var out Invite
	if role == domain.Owner {
		return out, ErrForbidden
	}
	err := a.Store.Tx(ctx, func(tx pgx.Tx) error {
		id, err := createUser(ctx, tx, email, name, role)
		if err != nil {
			return err
		}
		if out, err = a.invite(ctx, gen.New(tx), id); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, "user_created", "user", id, name, map[string]any{"role": role})
	})
	return out, err
}

// Reinvite выдаёт новую ссылку для пароля, если человек его забыл.
func (a *Auth) Reinvite(ctx context.Context, actor domain.Actor, id int64) (Invite, error) {
	var out Invite
	err := a.manage(ctx, actor, id, "user_invited", func(q *gen.Queries, _ pgx.Tx, u gen.AppUser) error {
		var err error
		out, err = a.invite(ctx, q, u.ID)
		return err
	})
	return out, err
}

func (a *Auth) UpdateUser(ctx context.Context, actor domain.Actor, id int64, name string, role domain.Role, active bool) error {
	if role == domain.Owner {
		return ErrForbidden
	}
	if !role.Valid() {
		return domain.FieldErrors{"role": "not_an_option"}
	}
	if name == "" {
		return domain.FieldErrors{"name": "required"}
	}
	return a.manage(ctx, actor, id, "user_updated", func(q *gen.Queries, _ pgx.Tx, u gen.AppUser) error {
		if err := q.UpdateUser(ctx, gen.UpdateUserParams{ID: u.ID, Name: name, Role: string(role), Active: active}); err != nil {
			return err
		}
		if active && u.Role == string(role) {
			return nil
		}
		return q.RevokeUserSessions(ctx, gen.RevokeUserSessionsParams{UserID: u.ID}) // новые права начинаются с нового входа
	})
}

// ResetTOTP: человек потерял телефон. Код не отключается: при следующем входе его надо настроить заново.
func (a *Auth) ResetTOTP(ctx context.Context, actor domain.Actor, id int64) error {
	return a.manage(ctx, actor, id, "totp_reset", func(q *gen.Queries, _ pgx.Tx, u gen.AppUser) error {
		if err := q.ResetTOTP(ctx, u.ID); err != nil {
			return err
		}
		if err := q.DeleteRecoveryCodes(ctx, u.ID); err != nil {
			return err
		}
		return q.RevokeUserSessions(ctx, gen.RevokeUserSessionsParams{UserID: u.ID})
	})
}

func (a *Auth) CloseSessions(ctx context.Context, actor domain.Actor, id int64) error {
	return a.manage(ctx, actor, id, "sessions_closed", func(q *gen.Queries, _ pgx.Tx, u gen.AppUser) error {
		return q.RevokeUserSessions(ctx, gen.RevokeUserSessionsParams{UserID: u.ID})
	})
}

// TransferOwnership отдаёт владение другому. Прежний владелец остаётся администратором.
func (a *Auth) TransferOwnership(ctx context.Context, s Session, id int64, password string) error {
	return a.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		me, err := q.LockUser(ctx, s.Actor.ID)
		if err != nil {
			return err
		}
		if me.Role != string(domain.Owner) || id == me.ID {
			return ErrForbidden
		}
		if !secure.CheckPassword(me.PasswordHash, password) {
			return domain.FieldErrors{"password": "wrong_password"}
		}
		u, err := q.LockUser(ctx, id)
		if err != nil {
			return postgres.NotFound(err)
		}
		if !u.Active || u.TotpConfirmedAt == nil {
			return domain.FieldErrors{"user": "not_ready"}
		}
		if err := q.UpdateUser(ctx, gen.UpdateUserParams{ID: me.ID, Name: me.Name, Role: string(domain.Admin), Active: true}); err != nil {
			return err
		}
		if err := q.UpdateUser(ctx, gen.UpdateUserParams{ID: u.ID, Name: u.Name, Role: string(domain.Owner), Active: true}); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, s.Actor, "ownership_transferred", "user", u.ID, u.Name, nil)
	})
}
