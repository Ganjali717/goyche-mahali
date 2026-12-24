package config

import (
	"strings"
	"testing"
)

func TestProductionRefusesMissingKeys(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://x")
	t.Setenv("PUBLIC_URL", "https://example.org")
	for _, k := range []string{"SESSION_KEY", "TOTP_KEY", "MEDIA_SIGNING_KEY", "SHOW_UNREVIEWED"} {
		t.Setenv(k, "")
	}
	c, err := Load()
	if err == nil {
		t.Fatal("ждали ошибку: ключи не заданы")
	}
	for _, k := range []string{"SESSION_KEY", "TOTP_KEY", "MEDIA_SIGNING_KEY"} {
		if !strings.Contains(err.Error(), k) {
			t.Errorf("в ошибке нет %s: %v", k, err)
		}
	}
	if c.ShowUnreviewed {
		t.Error("в production непроверенное должно быть скрыто")
	}
}

func TestDevelopmentDefaults(t *testing.T) {
	t.Setenv("APP_ENV", "development")
	t.Setenv("DATABASE_URL", "postgres://x")
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if !c.ShowUnreviewed || c.StorageDriver != "fs" || len(c.SessionKey) != 32 {
		t.Errorf("неверные значения по умолчанию: %+v", c)
	}
}
