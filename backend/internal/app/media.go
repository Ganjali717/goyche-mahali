package app

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/scanner"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/storage"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/filetype"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
)

const (
	PartSize   = 8 << 20
	MaxFile    = 500 << 20
	linkLife   = 15 * time.Minute
	maxNameLen = 200
)

var ErrScanner = errors.New("файл не удалось проверить на вирусы")

type Media struct {
	Store   *postgres.Store
	Files   storage.Storage
	Scanner scanner.Scanner
	Content *Content
	Key     []byte // MEDIA_SIGNING_KEY
	Now     func() time.Time

	// снимки обрабатываются по одному: распакованный кадр занимает десятки мегабайт
	one sync.Mutex
}

func (s *Media) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Media) q() *gen.Queries { return gen.New(s.Store.Pool) }

type Upload struct {
	ID       string  `json:"id"`
	PartSize int     `json:"part_size"`
	Parts    int     `json:"parts"`
	Have     []int32 `json:"have"` // уже принятые части: после обрыва досылаются остальные
}

func partCount(size int64) int { return int((size + PartSize - 1) / PartSize) }

func (s *Media) StartUpload(ctx context.Context, actor domain.Actor, name string, size int64) (Upload, error) {
	name = cleanName(name)
	switch {
	case name == "":
		return Upload{}, domain.FieldErrors{"file_name": "required"}
	case size <= 0:
		return Upload{}, domain.FieldErrors{"size": "empty_file"}
	case size > MaxFile:
		return Upload{}, domain.FieldErrors{"size": "file_too_large"}
	}
	id, err := s.q().CreateUpload(ctx, gen.CreateUploadParams{UserID: actor.ID, FileName: name, SizeBytes: size, PartSize: PartSize})
	return Upload{ID: id, PartSize: PartSize, Parts: partCount(size), Have: []int32{}}, err
}

func cleanName(name string) string {
	name = path.Base(strings.ReplaceAll(strings.TrimSpace(name), `\`, "/"))
	if name == "." || name == "/" {
		return ""
	}
	return cut(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, name), maxNameLen)
}

func partKey(id string, n int) string { return fmt.Sprintf("upload/%s/%05d", id, n) }

func (s *Media) upload(ctx context.Context, actor domain.Actor, id string) (gen.Upload, error) {
	if len(id) != 36 || strings.Trim(id, "0123456789abcdef-") != "" {
		return gen.Upload{}, postgres.ErrNotFound
	}
	u, err := s.q().GetUpload(ctx, gen.GetUploadParams{ID: id, UserID: actor.ID})
	return u, postgres.NotFound(err)
}

func (s *Media) UploadState(ctx context.Context, actor domain.Actor, id string) (Upload, error) {
	u, err := s.upload(ctx, actor, id)
	return Upload{ID: u.ID, PartSize: int(u.PartSize), Parts: partCount(u.SizeBytes), Have: u.Parts}, err
}

func (s *Media) PutPart(ctx context.Context, actor domain.Actor, id string, n int, body io.Reader) error {
	u, err := s.upload(ctx, actor, id)
	if err != nil {
		return err
	}
	parts := partCount(u.SizeBytes)
	if n < 0 || n >= parts {
		return domain.FieldErrors{"part": "out_of_range"}
	}
	want := int64(PartSize)
	if n == parts-1 {
		want = u.SizeBytes - int64(parts-1)*PartSize
	}
	data, err := io.ReadAll(io.LimitReader(body, want+1))
	if err != nil {
		return err
	}
	if int64(len(data)) != want {
		return domain.FieldErrors{"part": "wrong_size"}
	}
	if err := s.Files.Put(ctx, storage.Quarantine, partKey(id, n), bytes.NewReader(data), want, "application/octet-stream"); err != nil {
		return err
	}
	return s.q().UploadPartDone(ctx, gen.UploadPartDoneParams{ID: id, Part: int32(n)}) // #nosec G115 -- частей не больше сотни
}

func (s *Media) dropParts(ctx context.Context, id string, size int64) {
	for n := range partCount(size) {
		if err := s.Files.Delete(ctx, storage.Quarantine, partKey(id, n)); err != nil {
			slog.Warn("часть загрузки не удалена", "err", err)
		}
	}
}

// Finish собирает файл из частей, проверяет и заводит материал-черновик.
func (s *Media) Finish(ctx context.Context, actor domain.Actor, id string, in SaveInput) (postgres.Item, error) {
	var it postgres.Item
	u, err := s.upload(ctx, actor, id)
	if err != nil {
		return it, err
	}
	if len(u.Parts) != partCount(u.SizeBytes) {
		return it, domain.FieldErrors{"file": "parts_missing"}
	}
	tmp, err := tempFile()
	if err != nil {
		return it, err
	}
	defer tmp.remove()
	for n := range partCount(u.SizeBytes) {
		if err := s.fetch(ctx, storage.Quarantine, partKey(id, n), tmp); err != nil {
			return it, err
		}
	}
	it, err = s.create(ctx, actor, u.FileName, tmp, in, domain.StatusDraft, func(ctx context.Context, tx pgx.Tx, media int64) error {
		n, err := gen.New(tx).FinishUpload(ctx, gen.FinishUploadParams{ID: id, MediaID: &media})
		if err == nil && n == 0 {
			err = postgres.ErrNotFound // файл уже собрал другой запрос
		}
		return err
	})
	if err == nil || errors.Is(err, scanner.ErrInfected) {
		s.dropParts(ctx, id, u.SizeBytes)
	}
	return it, err
}

type tmpFile struct{ *os.File }

func tempFile() (tmpFile, error) {
	f, err := os.CreateTemp("", "goyce-*")
	return tmpFile{f}, err
}

func (t tmpFile) remove() {
	_ = t.Close()
	_ = os.Remove(t.Name())
}

func (s *Media) fetch(ctx context.Context, b storage.Bucket, key string, w io.Writer) error {
	o, err := s.Files.Get(ctx, b, key)
	if err != nil {
		return err
	}
	defer func() { _ = o.Close() }()
	_, err = io.Copy(w, o)
	return err
}

// create проверяет файл и записывает исходник, уменьшенные копии и материал.
func (s *Media) create(ctx context.Context, actor domain.Actor, name string, file tmpFile, in SaveInput, status domain.Status, also func(context.Context, pgx.Tx, int64) error) (postgres.Item, error) {
	var it postgres.Item
	head := make([]byte, filetype.HeadSize)
	n, err := file.ReadAt(head, 0)
	if err != nil && !errors.Is(err, io.EOF) {
		return it, err
	}
	kind, ok := filetype.Detect(head[:n])
	if !ok {
		return it, domain.FieldErrors{"file": "bad_file_type"}
	}
	scan, err := s.scan(ctx, file)
	if err != nil {
		return it, err
	}
	hash := sha256.New()
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return it, err
	}
	size, err := io.Copy(hash, file)
	if err != nil {
		return it, err
	}
	base := s.now().UTC().Format("2006/01/") + secure.Token()
	saved := map[string]storage.Bucket{}
	put := func(b storage.Bucket, key, mime string, r io.Reader, size int64) error {
		saved[key] = b
		return s.Files.Put(ctx, b, key, r, size, mime)
	}
	variants := []gen.AddVariantParams{}
	var width, height *int32
	if kind.Kind == "photo" {
		w, h, list, err := s.resize(file)
		if err != nil {
			return it, domain.FieldErrors{"file": imageProblem(err)}
		}
		width, height = i32(w), i32(h)
		for _, v := range list {
			key := base + "-" + v.Name + ".jpg"
			if err := put(storage.Protected, key, "image/jpeg", bytes.NewReader(v.JPEG), int64(len(v.JPEG))); err != nil {
				return it, err
			}
			variants = append(variants, gen.AddVariantParams{Name: v.Name, Key: key, Mime: "image/jpeg", Width: i32(v.Width), Height: i32(v.Height), SizeBytes: int64(len(v.JPEG))})
		}
	} else {
		if _, err := file.Seek(0, io.SeekStart); err != nil {
			return it, err
		}
		key := base + "." + kind.Ext
		if err := put(storage.Protected, key, kind.Mime, file, size); err != nil {
			return it, err
		}
		variants = append(variants, gen.AddVariantParams{Name: "original", Key: key, Mime: kind.Mime, SizeBytes: size})
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return it, err
	}
	master := base + "-master." + kind.Ext
	if err := put(storage.Masters, master, kind.Mime, file, size); err != nil {
		return it, err
	}
	data := map[string]any{"rights": "unknown"}
	for k, v := range in.Data {
		data[k] = v
	}
	data["kind"] = kind.Kind
	if t, _ := data["title_az"].(string); strings.TrimSpace(t) == "" {
		data["title_az"] = strings.TrimSuffix(name, path.Ext(name))
	}
	in.Data = data
	e, _ := domain.FindEntity("media")
	err = s.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		var err error
		if it, err = s.Content.CreateTx(ctx, tx, actor, e, in, status); err != nil {
			return err
		}
		if err := q.SetMediaFile(ctx, gen.SetMediaFileParams{ID: it.ID, FileName: name, Mime: kind.Mime, SizeBytes: size, Sha256: hex.EncodeToString(hash.Sum(nil)),
			Width: width, Height: height, MasterKey: master, Scan: scan}); err != nil {
			return err
		}
		for _, v := range variants {
			v.MediaID = it.ID
			if err := q.AddVariant(ctx, v); err != nil {
				return err
			}
		}
		if also != nil {
			return also(ctx, tx, it.ID)
		}
		return nil
	})
	if err != nil {
		for key, b := range saved { // материала нет, файлы никому не нужны
			if derr := s.Files.Delete(ctx, b, key); derr != nil {
				slog.Warn("лишний файл не удалён", "err", derr)
			}
		}
	}
	return it, explain(err)
}

func (s *Media) resize(file tmpFile) (int, int, []filetype.Resized, error) {
	s.one.Lock()
	defer s.one.Unlock()
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return 0, 0, nil, err
	}
	return filetype.Resize(file)
}

func imageProblem(err error) string {
	if errors.Is(err, filetype.ErrTooManyPixels) {
		return "too_many_pixels"
	}
	return "broken_image"
}

func i32(n int) *int32 {
	v := int32(n) // #nosec G115 -- размеры изображения
	return &v
}

func (s *Media) scan(ctx context.Context, file tmpFile) (string, error) {
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	res, err := s.Scanner.Scan(ctx, file)
	if errors.Is(err, scanner.ErrInfected) {
		return "", err
	}
	if err != nil {
		slog.Error("антивирус не ответил", "err", err)
		return "", ErrScanner
	}
	return res, nil
}

// Sync приводит публичные копии в соответствие с правами: у открытых они есть, у остальных их нет.
func (s *Media) Sync(ctx context.Context, id int64) error {
	m, err := s.q().MediaFile(ctx, id)
	if err != nil {
		return postgres.NotFound(err)
	}
	list, err := s.q().Variants(ctx, id)
	if err != nil {
		return err
	}
	open := m.Status == gen.ContentStatusPublished && m.Rights == "open" && (m.Scan == "clean" || m.Scan == "skipped")
	if !open { // сначала перестаём отдавать, потом удаляем файл
		if err := s.q().MarkPublic(ctx, gen.MarkPublicParams{MediaID: id}); err != nil {
			return err
		}
		for _, v := range list {
			if err := s.Files.Delete(ctx, storage.Public, v.Key); err != nil {
				return err
			}
		}
		return nil
	}
	for _, v := range list {
		if v.IsPublic {
			continue
		}
		if err := s.copy(ctx, v); err != nil {
			return err
		}
	}
	return s.q().MarkPublic(ctx, gen.MarkPublicParams{MediaID: id, IsPublic: true})
}

func (s *Media) copy(ctx context.Context, v gen.MediaVariant) error {
	o, err := s.Files.Get(ctx, storage.Protected, v.Key)
	if err != nil {
		return err
	}
	defer func() { _ = o.Close() }()
	return s.Files.Put(ctx, storage.Public, v.Key, o, v.SizeBytes, v.Mime)
}

// AfterChange: материал уже сохранён. Если хранилище не ответило, копию догонит Reconcile.
func (s *Media) AfterChange(ctx context.Context, id int64) error {
	if err := s.Sync(ctx, id); err != nil {
		slog.Error("публичная копия не обновлена, повторим позже", "media", id, "err", err)
	}
	return nil
}

// Reconcile раз в несколько минут доделывает то, что не вышло сразу.
func (s *Media) Reconcile(ctx context.Context) error {
	ids, err := s.q().MediaOutOfSync(ctx)
	if err != nil {
		return err
	}
	for _, id := range ids {
		err = errors.Join(err, s.Sync(ctx, id))
	}
	stale, qerr := s.q().StaleUploads(ctx)
	if qerr != nil {
		return errors.Join(err, qerr)
	}
	for _, u := range stale {
		s.dropParts(ctx, u.ID, u.SizeBytes)
		err = errors.Join(err, s.q().DeleteUpload(ctx, u.ID))
	}
	return errors.Join(err, s.rescan(ctx))
}

// Sign даёт ссылку на закрытый файл на 15 минут. Ту же подпись проверяет Worker:
// s = hex(HMAC-SHA256(MEDIA_SIGNING_KEY, key + "\n" + e)), e — время Unix.
func (s *Media) Sign(key string) string {
	// время округлено, чтобы браузер мог взять картинку из своего кэша при обновлении страницы
	e := strconv.FormatInt(s.now().Add(linkLife).Truncate(5*time.Minute).Add(5*time.Minute).Unix(), 10)
	return "/media/s/" + key + "?e=" + e + "&s=" + s.signature(key, e)
}

func (s *Media) signature(key, e string) string {
	h := hmac.New(sha256.New, s.Key)
	h.Write([]byte(key + "\n" + e))
	return hex.EncodeToString(h.Sum(nil))
}

func (s *Media) CheckSign(key, e, sign string) bool {
	until, err := strconv.ParseInt(e, 10, 64)
	return err == nil && s.now().Unix() < until && hmac.Equal([]byte(s.signature(key, e)), []byte(sign))
}

type File struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	Mime   string `json:"mime"`
	Width  *int32 `json:"width"`
	Height *int32 `json:"height"`
	Size   int64  `json:"size"`
	Public bool   `json:"public"`
}

// Previews отдаёт подписанные ссылки на копии нескольких материалов.
func (s *Media) Previews(ctx context.Context, ids []int64) (map[string][]File, error) {
	list, err := s.q().VariantsOf(ctx, ids)
	out := map[string][]File{}
	for _, v := range list {
		id := strconv.FormatInt(v.MediaID, 10)
		out[id] = append(out[id], File{Name: v.Name, URL: s.Sign(v.Key), Mime: v.Mime, Width: v.Width, Height: v.Height, Size: v.SizeBytes, Public: v.IsPublic})
	}
	return out, err
}
