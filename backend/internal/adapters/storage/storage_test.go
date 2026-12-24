package storage

import (
	"bytes"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/johannesboyne/gofakes3"
	"github.com/johannesboyne/gofakes3/backend/s3mem"

	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
)

// Оба драйвера обязаны вести себя одинаково.
func TestDrivers(t *testing.T) {
	backend := s3mem.New()
	for _, b := range []string{"pub", "prot", "mast", "quar"} {
		if err := backend.CreateBucket(b); err != nil {
			t.Fatal(err)
		}
	}
	srv := httptest.NewServer(gofakes3.New(backend).Server())
	defer srv.Close()
	s3, err := Open(config.Config{StorageDriver: "r2", R2: config.R2{Endpoint: srv.URL, AccessKey: "a", SecretKey: "b", Public: "pub", Protected: "prot", Masters: "mast", Quarantine: "quar"}})
	if err != nil {
		t.Fatal(err)
	}
	for name, s := range map[string]Storage{"fs": FS{Dir: t.TempDir()}, "r2": s3} {
		t.Run(name, func(t *testing.T) {
			ctx, body := t.Context(), bytes.Repeat([]byte("göl"), 100_000)
			if err := s.Put(ctx, Protected, "2026/12/a.jpg", bytes.NewReader(body), int64(len(body)), "image/jpeg"); err != nil {
				t.Fatal(err)
			}
			o, err := s.Get(ctx, Protected, "2026/12/a.jpg")
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = o.Close() }()
			if _, err := o.Seek(-4, io.SeekEnd); err != nil {
				t.Fatal(err)
			}
			if tail, err := io.ReadAll(o); err != nil || !bytes.Equal(tail, body[len(body)-4:]) {
				t.Errorf("перемотка: %q %v", tail, err)
			}
			if _, err := s.Get(ctx, Public, "2026/12/a.jpg"); !errors.Is(err, ErrNotFound) {
				t.Errorf("файл виден в чужом хранилище: %v", err)
			}
			for range 2 {
				if err := s.Delete(ctx, Protected, "2026/12/a.jpg"); err != nil {
					t.Errorf("удаление: %v", err)
				}
			}
			if _, err := s.Get(ctx, Protected, "2026/12/a.jpg"); !errors.Is(err, ErrNotFound) {
				t.Errorf("файл не удалён: %v", err)
			}
		})
	}
	for _, key := range []string{"../../etc/passwd", "/etc/passwd", ""} {
		if err := (FS{Dir: t.TempDir()}).Put(t.Context(), Public, key, strings.NewReader("x"), 1, ""); err == nil {
			t.Errorf("ключ %q вышел за пределы каталога", key)
		}
	}
}
