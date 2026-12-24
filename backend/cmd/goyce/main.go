// goyce: один бинарник платформы. Команды: serve, migrate, admin create, import.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
	"github.com/Ganjali717/goyche-mahali/backend/internal/httpapi"
)

const usage = `goyce <команда>

  serve                     запустить API
  migrate up|down|status    миграции базы
`

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "ошибка:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		fmt.Fprint(os.Stderr, usage)
		return errors.New("команда не указана")
	}
	switch args[0] {
	case "serve":
		return serve(ctx)
	case "migrate":
		command := "up"
		if len(args) > 1 {
			command = args[1]
		}
		url, err := config.Database()
		if err != nil {
			return err
		}
		return postgres.Migrate(ctx, url, command)
	default:
		fmt.Fprint(os.Stderr, usage)
		return fmt.Errorf("неизвестная команда %q", args[0])
	}
}

func serve(ctx context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	db, err := postgres.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	srv := &http.Server{
		Addr: cfg.Addr, Handler: httpapi.New(db),
		ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute,
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	slog.Info("API запущен", "addr", cfg.Addr, "env", cfg.Env)
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	stopCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return srv.Shutdown(stopCtx)
}
