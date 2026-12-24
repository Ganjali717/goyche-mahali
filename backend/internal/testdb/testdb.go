// Package testdb даёт каждому тесту свою чистую базу.
package testdb

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
)

// New создаёт базу рядом с DATABASE_URL, выполняет миграции и удаляет базу после теста.
func New(t testing.TB) *postgres.Store {
	t.Helper()
	base := os.Getenv("DATABASE_URL")
	if base == "" {
		t.Fatal("DATABASE_URL не задан: интеграционным тестам нужна база")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	var name string
	if err := admin.QueryRow(ctx, "SELECT 'goyce_t_' || replace(gen_random_uuid()::text, '-', '')").Scan(&name); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name+" TEMPLATE template0"); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	dsn := u.String()
	if err := postgres.Migrate(ctx, dsn, "up", true); err != nil {
		t.Fatal(err)
	}
	pool, err := postgres.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		if _, err := admin.Exec(ctx, fmt.Sprintf("DROP DATABASE %s WITH (FORCE)", name)); err != nil && !strings.Contains(err.Error(), "does not exist") {
			t.Error(err)
		}
		_ = admin.Close(ctx)
	})
	return &postgres.Store{Pool: pool}
}
