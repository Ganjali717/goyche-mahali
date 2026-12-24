package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/jackc/pgx/v5"
	"golang.org/x/term"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
)

// admin create: первый пользователь становится владельцем, следующие администраторами.
// Пароль вводится в терминале и нигде не показывается.
func adminCommand(ctx context.Context, args []string) error {
	if len(args) == 0 || args[0] != "create" {
		return errors.New("использование: goyce admin create [-email адрес] [-name имя]")
	}
	flags := flag.NewFlagSet("admin create", flag.ContinueOnError)
	email := flags.String("email", "", "адрес почты")
	name := flags.String("name", "", "имя")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	in := int(os.Stdin.Fd()) // #nosec G115 -- номер файла помещается в int
	if !term.IsTerminal(in) {
		return errors.New("нужен терминал: пароль вводится скрыто (docker compose run --rm -it api admin create)")
	}
	auth, closeDB, err := openAuth(ctx)
	if err != nil {
		return err
	}
	defer closeDB()
	reader := bufio.NewReader(os.Stdin)
	for _, f := range []struct {
		label string
		value *string
	}{{"Почта: ", email}, {"Имя: ", name}} {
		if *f.value == "" {
			fmt.Print(f.label)
			line, err := reader.ReadString('\n')
			if err != nil {
				return err
			}
			*f.value = strings.TrimSpace(line)
		}
	}
	secret := func(label string) (string, error) {
		fmt.Print(label)
		b, err := term.ReadPassword(in)
		fmt.Println()
		return string(b), err
	}
	password, err := secret("Пароль, не короче 12 знаков: ")
	if err != nil {
		return err
	}
	again, err := secret("Пароль ещё раз: ")
	if err != nil {
		return err
	}
	if password != again {
		return errors.New("пароли не совпали")
	}
	role, err := auth.CreateFirst(ctx, *email, *name, password)
	if err != nil {
		return err
	}
	fmt.Printf("Создан %s с ролью %s. Откройте /cms: при первом входе нужно подключить приложение с кодами.\n", *email, role)
	return nil
}

func openAuth(ctx context.Context) (*app.Auth, func(), error) {
	url, err := config.Database()
	if err != nil {
		return nil, nil, err
	}
	key, err := config.TOTPKey()
	if err != nil {
		return nil, nil, err
	}
	db, err := postgres.Open(ctx, url)
	if err != nil {
		return nil, nil, err
	}
	return &app.Auth{Store: &postgres.Store{Pool: db}, TOTPKey: key, Attempts: app.NewLimiter()}, db.Close, nil
}

type demoUser struct {
	Email    string      `json:"email"`
	Role     domain.Role `json:"role"`
	Password string      `json:"password"`
	TOTP     string      `json:"totp"`
}

// demoUsers создаёт по пользователю на каждую роль и пишет пароли в файл. Повторный запуск выдаёт новые пароли.
// Работает только в development: без этого e2e пришлось бы вводить коды руками.
func demoUsers(ctx context.Context, args []string) error {
	if os.Getenv("APP_ENV") != "development" {
		return errors.New("демо-пользователи бывают только при APP_ENV=development")
	}
	if len(args) != 1 {
		return errors.New("использование: goyce demo-users <файл для паролей>")
	}
	auth, closeDB, err := openAuth(ctx)
	if err != nil {
		return err
	}
	defer closeDB()
	var out []demoUser
	for _, role := range domain.Roles {
		u := demoUser{Email: string(role) + "@demo.invalid", Role: role, Password: secure.Token()}
		secret := secure.NewTOTPSecret()
		u.TOTP = secure.TOTPText(secret)
		sealed, err := secure.Seal(auth.TOTPKey, secret)
		if err != nil {
			return err
		}
		q := gen.New(auth.Store.Pool)
		var id int64
		old, err := q.UserByEmail(ctx, u.Email)
		switch {
		case err == nil:
			id, err = old.ID, q.SetPassword(ctx, gen.SetPasswordParams{ID: old.ID, PasswordHash: secure.HashPassword(u.Password)})
		case errors.Is(err, pgx.ErrNoRows):
			id, err = q.CreateUser(ctx, gen.CreateUserParams{Email: u.Email, Name: "Demo " + string(role), Role: string(role), PasswordHash: secure.HashPassword(u.Password)})
		}
		if err != nil {
			return fmt.Errorf("%s: %w", u.Email, err)
		}
		if err := q.SetTOTPSecret(ctx, gen.SetTOTPSecretParams{ID: id, TotpSecret: sealed}); err != nil {
			return err
		}
		if err := q.ConfirmTOTP(ctx, gen.ConfirmTOTPParams{ID: id}); err != nil {
			return err
		}
		out = append(out, u)
	}
	b, err := json.MarshalIndent(out, "", "  ") // #nosec G117 -- пароли демо-пользователей и нужны в файле
	if err != nil {
		return err
	}
	return os.WriteFile(args[0], b, 0o600) // #nosec G703 -- путь задаёт разработчик
}
