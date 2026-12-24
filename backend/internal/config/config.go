// Package config читает настройки из окружения. Список переменных закреплён в docs/PLAN.md, раздел 5.
package config

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type R2 struct {
	Endpoint, AccessKey, SecretKey         string
	Public, Protected, Masters, Quarantine string
}

type Config struct {
	Env         string
	Addr        string
	DatabaseURL string
	PublicURL   string

	SessionKey []byte
	TOTPKey    []byte
	MediaKey   []byte

	StorageDriver string
	StorageDir    string
	R2            R2

	ClamAVAddr         string
	TurnstileSiteKey   string
	TurnstileSecretKey string
	SMTPURL            string

	ShowUnreviewed bool
}

func (c Config) Dev() bool { return c.Env == "development" }

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

// key принимает 32 байта в base64. В development ключ можно не задавать.
func key(name string, dev bool) ([]byte, error) {
	v := env(name, "")
	if v == "" {
		if dev {
			return []byte((name + strings.Repeat("-development-only", 3))[:32]), nil
		}
		return nil, fmt.Errorf("%s не задан", name)
	}
	b, err := base64.StdEncoding.DecodeString(v)
	if err != nil || len(b) != 32 {
		return nil, fmt.Errorf("%s: нужны 32 байта в base64 (openssl rand -base64 32)", name)
	}
	return b, nil
}

// Database читает только то, что нужно командам migrate, import и admin.
func Database() (string, error) {
	v := env("DATABASE_URL", "")
	if v == "" {
		return "", errors.New("DATABASE_URL не задан")
	}
	return v, nil
}

// TOTPKey нужен команде admin отдельно от остальных настроек.
func TOTPKey() ([]byte, error) { return key("TOTP_KEY", env("APP_ENV", "") == "development") }

func Load() (Config, error) {
	c := Config{
		Env:           env("APP_ENV", "production"),
		Addr:          env("ADDR", ":8080"),
		PublicURL:     strings.TrimRight(env("PUBLIC_URL", ""), "/"),
		StorageDriver: env("STORAGE_DRIVER", "fs"),
		StorageDir:    env("STORAGE_DIR", "var/media"),
		R2: R2{
			Endpoint: env("R2_ENDPOINT", ""), AccessKey: env("R2_ACCESS_KEY_ID", ""), SecretKey: env("R2_SECRET_ACCESS_KEY", ""),
			Public: env("R2_BUCKET_PUBLIC", ""), Protected: env("R2_BUCKET_PROTECTED", ""),
			Masters: env("R2_BUCKET_MASTERS", ""), Quarantine: env("R2_BUCKET_QUARANTINE", ""),
		},
		ClamAVAddr:         env("CLAMAV_ADDR", ""),
		TurnstileSiteKey:   env("TURNSTILE_SITE_KEY", ""),
		TurnstileSecretKey: env("TURNSTILE_SECRET_KEY", ""),
		SMTPURL:            env("SMTP_URL", ""),
	}
	var errs []error
	fail := func(err error) {
		if err != nil {
			errs = append(errs, err)
		}
	}
	switch c.Env {
	case "development", "staging", "production":
	default:
		fail(fmt.Errorf("APP_ENV=%q: допустимо development, staging, production", c.Env))
	}
	var err error
	c.DatabaseURL, err = Database()
	fail(err)
	if c.PublicURL == "" && c.Dev() {
		c.PublicURL = "http://localhost:3000"
	}
	if u, err := url.Parse(c.PublicURL); err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		fail(errors.New("PUBLIC_URL: нужен полный адрес сайта"))
	}
	c.SessionKey, err = key("SESSION_KEY", c.Dev())
	fail(err)
	c.TOTPKey, err = key("TOTP_KEY", c.Dev())
	fail(err)
	c.MediaKey, err = key("MEDIA_SIGNING_KEY", c.Dev())
	fail(err)
	switch c.StorageDriver {
	case "fs":
	case "r2":
		for name, v := range map[string]string{
			"R2_ENDPOINT": c.R2.Endpoint, "R2_ACCESS_KEY_ID": c.R2.AccessKey, "R2_SECRET_ACCESS_KEY": c.R2.SecretKey,
			"R2_BUCKET_PUBLIC": c.R2.Public, "R2_BUCKET_PROTECTED": c.R2.Protected,
			"R2_BUCKET_MASTERS": c.R2.Masters, "R2_BUCKET_QUARANTINE": c.R2.Quarantine,
		} {
			if v == "" {
				fail(fmt.Errorf("%s не задан", name))
			}
		}
	default:
		fail(errors.New("STORAGE_DRIVER: допустимо fs или r2"))
	}
	// Непроверенное показываем, только если это явно включено. В development включено сразу.
	c.ShowUnreviewed, err = strconv.ParseBool(env("SHOW_UNREVIEWED", strconv.FormatBool(c.Dev())))
	if err != nil {
		fail(errors.New("SHOW_UNREVIEWED: true или false"))
	}
	return c, errors.Join(errs...)
}
