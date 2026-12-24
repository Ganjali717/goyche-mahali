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
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/scanner"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/storage"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/turnstile"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
	"github.com/Ganjali717/goyche-mahali/backend/internal/httpapi"
	"github.com/Ganjali717/goyche-mahali/backend/internal/importer"
	"github.com/Ganjali717/goyche-mahali/backend/internal/public"
)

const usage = `goyce <команда>

  serve                     запустить API
  migrate up|down|status    миграции базы
  admin create              создать владельца, а если он есть, администратора
  import [файл]             загрузить data/goyce-db.json; повторный запуск не затирает правки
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
		return postgres.Migrate(ctx, url, command, false)
	case "admin":
		return adminCommand(ctx, args[1:])
	case "demo-users":
		return demoUsers(ctx, args[1:])
	case "import":
		return importData(ctx, args[1:])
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
	store := &postgres.Store{Pool: db}
	auth := &app.Auth{Store: store, SessionKey: cfg.SessionKey, TOTPKey: cfg.TOTPKey, PublicURL: cfg.PublicURL, Attempts: app.NewLimiter()}
	files, err := storage.Open(cfg)
	if err != nil {
		return err
	}
	content := &app.Content{Store: store}
	media := &app.Media{Store: store, Files: files, Scanner: antivirus(cfg), Content: content, Key: cfg.MediaKey}
	content.AfterChange = map[string]func(context.Context, int64) error{"media": media.AfterChange}
	go every(ctx, 5*time.Minute, "медиатека", media.Reconcile)
	api := &httpapi.Server{Config: cfg, DB: db, Store: store, Auth: auth, Content: content, Media: media, Captcha: captcha(cfg), Limiter: app.NewLimiter(), Admin: &app.SiteAdmin{Store: store}, Site: &public.Site{Store: store, ShowUnreviewed: cfg.ShowUnreviewed, CaptchaKey: cfg.TurnstileSiteKey}}
	srv := &http.Server{
		Addr: cfg.Addr, Handler: api.Handler(),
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

func antivirus(cfg config.Config) scanner.Scanner {
	switch {
	case cfg.ClamAVAddr != "":
		return scanner.ClamAV{Addr: cfg.ClamAVAddr}
	case cfg.Dev():
		return scanner.Off{}
	}
	slog.Warn("CLAMAV_ADDR не задан: файлы не принимаются")
	return scanner.Missing{}
}

func captcha(cfg config.Config) turnstile.Checker {
	if cfg.TurnstileSecretKey != "" {
		return turnstile.Turnstile{Secret: cfg.TurnstileSecretKey}
	}
	if !cfg.Dev() {
		slog.Warn("TURNSTILE_SECRET_KEY не задан: форму защищает только ограничение частоты")
	}
	return turnstile.Off{}
}

// every повторяет фоновую работу, пока процесс жив. Сбой не останавливает следующие попытки.
func every(ctx context.Context, pause time.Duration, name string, f func(context.Context) error) {
	for {
		if err := f(ctx); err != nil && ctx.Err() == nil {
			slog.Error("фоновая работа не выполнена", "name", name, "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(pause):
		}
	}
}

func importData(ctx context.Context, args []string) error {
	path := ""
	if len(args) > 0 {
		path = args[0]
	}
	for _, p := range []string{"data/goyce-db.json", "../data/goyce-db.json", "/data/goyce-db.json"} {
		if _, err := os.Stat(p); path == "" && err == nil {
			path = p
		}
	}
	f, err := os.Open(path) // #nosec G304 G703 -- путь задаёт администратор в командной строке
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	url, err := config.Database()
	if err != nil {
		return err
	}
	db, err := postgres.Open(ctx, url)
	if err != nil {
		return err
	}
	defer db.Close()
	report, err := importer.Run(ctx, &postgres.Store{Pool: db}, f)
	if err != nil {
		return err
	}
	report.Print(os.Stdout)
	if n := len(report.Errors); n > 0 {
		return fmt.Errorf("не загружено записей: %d", n)
	}
	return nil
}
