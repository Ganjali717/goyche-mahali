// Package storage хранит файлы: на диске (fs) или в R2 и любом другом хранилище с S3 API.
package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/Ganjali717/goyche-mahali/backend/internal/config"
)

type Bucket string

const (
	Public     Bucket = "public"     // копии файлов, которые можно показывать всем
	Protected  Bucket = "protected"  // уменьшенные копии всех файлов; наружу только по подписанной ссылке
	Masters    Bucket = "masters"    // исходники
	Quarantine Bucket = "quarantine" // части загрузок и непроверенные файлы
)

var ErrNotFound = errors.New("файл не найден")

type Object interface {
	io.ReadSeekCloser
}

type Storage interface {
	Put(ctx context.Context, b Bucket, key string, r io.Reader, size int64, mime string) error
	Get(ctx context.Context, b Bucket, key string) (Object, error)
	Delete(ctx context.Context, b Bucket, key string) error // нет файла: не ошибка
}

func Open(c config.Config) (Storage, error) {
	if c.StorageDriver != "r2" {
		return FS{Dir: c.StorageDir}, nil
	}
	host, secure := strings.CutPrefix(c.R2.Endpoint, "https://")
	host = strings.TrimSuffix(strings.TrimPrefix(host, "http://"), "/")
	client, err := minio.New(host, &minio.Options{Creds: credentials.NewStaticV4(c.R2.AccessKey, c.R2.SecretKey, ""), Secure: secure, Region: "auto"})
	if err != nil {
		return nil, fmt.Errorf("R2: %w", err)
	}
	return &S3{client: client, names: map[Bucket]string{Public: c.R2.Public, Protected: c.R2.Protected, Masters: c.R2.Masters, Quarantine: c.R2.Quarantine}}, nil
}

type FS struct{ Dir string }

func (f FS) path(b Bucket, key string) (string, error) {
	if !filepath.IsLocal(key) || strings.Contains(key, `\`) {
		return "", ErrNotFound
	}
	return filepath.Join(f.Dir, string(b), key), nil
}

func (f FS) Put(_ context.Context, b Bucket, key string, r io.Reader, _ int64, _ string) error {
	p, err := f.path(b, key)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o750); err != nil {
		return err
	}
	// сначала рядом, потом переименование: недописанный файл никто не увидит
	tmp, err := os.CreateTemp(filepath.Dir(p), ".tmp-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(tmp.Name()) }()
	_, err = io.Copy(tmp, r)
	if err = errors.Join(err, tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), p)
}

func (f FS) Get(_ context.Context, b Bucket, key string) (Object, error) {
	p, err := f.path(b, key)
	if err != nil {
		return nil, err
	}
	file, err := os.Open(p) // #nosec G304 -- ключ проверен в path
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	return file, err
}

func (f FS) Delete(_ context.Context, b Bucket, key string) error {
	p, err := f.path(b, key)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

type S3 struct {
	client *minio.Client
	names  map[Bucket]string
}

func (s *S3) Put(ctx context.Context, b Bucket, key string, r io.Reader, size int64, mime string) error {
	_, err := s.client.PutObject(ctx, s.names[b], key, r, size, minio.PutObjectOptions{ContentType: mime, PartSize: 16 << 20})
	return err
}

func (s *S3) Get(ctx context.Context, b Bucket, key string) (Object, error) {
	o, err := s.client.GetObject(ctx, s.names[b], key, minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	if _, err := o.Stat(); err != nil {
		_ = o.Close()
		if minio.ToErrorResponse(err).Code == "NoSuchKey" {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return o, nil
}

func (s *S3) Delete(ctx context.Context, b Bucket, key string) error {
	return s.client.RemoveObject(ctx, s.names[b], key, minio.RemoveObjectOptions{})
}
