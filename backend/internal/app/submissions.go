package app

import (
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/scanner"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/storage"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
	"github.com/Ganjali717/goyche-mahali/backend/internal/filetype"
	"github.com/Ganjali717/goyche-mahali/backend/internal/secure"
)

const MaxSubmissionFile = 25 << 20

var submissionKinds = map[string]bool{"memory": true, "photo": true, "document": true, "person": true, "family": true}

type Submission struct {
	Kind, Name, Contact, Village, Body, Lang string
	Consent                                  bool
	FileName                                 string
	File                                     io.Reader
}

// Submit принимает заявку читателя. Файл ложится в карантин; если антивирус не ответил, заявка не теряется.
func (s *Media) Submit(ctx context.Context, in Submission) (int64, error) {
	errs := domain.FieldErrors{}
	limit := func(field string, v *string, n int) {
		*v = strings.TrimSpace(strings.ToValidUTF8(strings.ReplaceAll(*v, "\x00", ""), ""))
		if len([]rune(*v)) > n {
			errs[field] = "too_long"
		}
	}
	limit("name", &in.Name, 200)
	limit("contact", &in.Contact, 200)
	limit("village", &in.Village, 200)
	limit("body", &in.Body, 50_000)
	if !submissionKinds[in.Kind] {
		errs["kind"] = "not_an_option"
	}
	if !in.Consent {
		errs["consent"] = "required"
	}
	if in.Body == "" && in.File == nil {
		errs["body"] = "required"
	}
	if in.Lang != "ru" && in.Lang != "en" {
		in.Lang = "az"
	}
	row := gen.CreateSubmissionParams{Kind: in.Kind, SenderName: in.Name, Contact: in.Contact, VillageText: in.Village, Body: in.Body, Lang: in.Lang, Scan: "skipped"}
	if in.File != nil && len(errs) == 0 {
		if err := s.quarantine(ctx, in, &row, errs); err != nil {
			return 0, err
		}
	}
	if len(errs) > 0 {
		return 0, errs
	}
	if in.Village != "" {
		id, err := s.q().FindVillage(ctx, in.Village)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return 0, err
		}
		if err == nil {
			row.VillageID = &id
		}
	}
	return s.q().CreateSubmission(ctx, row)
}

func (s *Media) quarantine(ctx context.Context, in Submission, row *gen.CreateSubmissionParams, errs domain.FieldErrors) error {
	tmp, err := tempFile()
	if err != nil {
		return err
	}
	defer tmp.remove()
	size, err := io.Copy(tmp, io.LimitReader(in.File, MaxSubmissionFile+1))
	if err != nil {
		return err
	}
	if size > MaxSubmissionFile {
		errs["file"] = "file_too_large"
		return nil
	}
	head := make([]byte, filetype.HeadSize)
	n, err := tmp.ReadAt(head, 0)
	if err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	kind, ok := filetype.Detect(head[:n])
	if !ok {
		errs["file"] = "bad_file_type"
		return nil
	}
	switch row.Scan, err = s.scan(ctx, tmp); {
	case errors.Is(err, scanner.ErrInfected):
		errs["file"] = "infected"
		return nil
	case err != nil:
		row.Scan = "pending"
	}
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		return err
	}
	row.FileName, row.FileMime, row.FileSize = cleanName(in.FileName), kind.Mime, size
	row.FileKey = "submission/" + secure.Token() + "." + kind.Ext
	return s.Files.Put(ctx, storage.Quarantine, row.FileKey, tmp, size, kind.Mime)
}

// rescan проверяет файлы, присланные, пока антивирус не работал.
func (s *Media) rescan(ctx context.Context) error {
	list, err := s.q().PendingScans(ctx)
	if err != nil {
		return err
	}
	for _, x := range list {
		tmp, err := tempFile()
		if err != nil {
			return err
		}
		if err = s.fetch(ctx, storage.Quarantine, x.FileKey, tmp); err != nil {
			tmp.remove()
			return err
		}
		res, err := s.scan(ctx, tmp)
		tmp.remove()
		if errors.Is(err, scanner.ErrInfected) {
			res, err = "infected", s.Files.Delete(ctx, storage.Quarantine, x.FileKey)
		}
		if err != nil {
			return err
		}
		if err := s.q().SetSubmissionScan(ctx, gen.SetSubmissionScanParams{ID: x.ID, Scan: res}); err != nil {
			return err
		}
		slog.Info("файл заявки проверен", "submission", x.ID, "result", res)
	}
	return nil
}

func fileReady(scan string) bool { return scan == "clean" || scan == "skipped" }

// SubmissionFile отдаёт файл заявки модератору, если он проверен.
func (s *Media) SubmissionFile(ctx context.Context, id int64) (storage.Object, string, error) {
	x, err := s.q().GetSubmission(ctx, id)
	if err != nil {
		return nil, "", postgres.NotFound(err)
	}
	if x.Submission.FileKey == "" || !fileReady(x.Submission.Scan) {
		return nil, "", postgres.ErrNotFound
	}
	o, err := s.Files.Get(ctx, storage.Quarantine, x.Submission.FileKey)
	return o, x.Submission.FileMime, err
}

type Decision struct {
	Note          string `json:"note"`
	RightsChecked bool   `json:"rights_checked"`
	Title         string `json:"title"`
	VillageID     *int64 `json:"village_id"`
	Body          string `json:"body"` // текст после правки модератора; пусто: как прислали
}

type Accepted struct {
	Entity string `json:"entity"`
	ID     int64  `json:"id"`
}

func (s *Media) decide(ctx context.Context, actor domain.Actor, id int64, state string, d Decision, f func(tx pgx.Tx, x gen.Submission) (Accepted, error)) error {
	return s.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		x, err := q.LockSubmission(ctx, id)
		if err != nil {
			return postgres.NotFound(err)
		}
		if x.State == "accepted" { // материал уже создан, второй раз решать нечего
			return &ConflictError{By: x.State}
		}
		if x.State == "in_work" && state == "in_work" && x.HandledBy != nil && *x.HandledBy != actor.ID {
			u, err := q.UserByID(ctx, *x.HandledBy)
			if err != nil {
				return err
			}
			return &ConflictError{By: u.Name} // заявку уже разбирает другой модератор
		}
		out := Accepted{}
		if f != nil {
			if out, err = f(tx, x); err != nil {
				return err
			}
		}
		if err := q.HandleSubmission(ctx, gen.HandleSubmissionParams{ID: id, State: state, ModeratorNote: strings.TrimSpace(d.Note), RightsChecked: d.RightsChecked,
			ResultType: out.Entity, ResultID: optional(out.ID), HandledBy: &actor.ID}); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, "submission_"+state, "submission", id, submissionTitle(x), map[string]any{"entity": out.Entity, "entity_id": out.ID})
	})
}

func optional(id int64) *int64 {
	if id == 0 {
		return nil
	}
	return &id
}

func submissionTitle(x gen.Submission) string {
	name := x.SenderName
	if name == "" {
		name = "Adsız"
	}
	return fmt.Sprintf("№ %d, %s", x.ID, name)
}

// Take и Reject меняют только состояние заявки. Отклонённую можно принять позже: файл и текст остаются.
func (s *Media) Take(ctx context.Context, actor domain.Actor, id int64, note string) error {
	return s.decide(ctx, actor, id, "in_work", Decision{Note: note}, nil)
}

func (s *Media) Reject(ctx context.Context, actor domain.Actor, id int64, note string) error {
	if strings.TrimSpace(note) == "" {
		return domain.FieldErrors{"note": "required"}
	}
	return s.decide(ctx, actor, id, "rejected", Decision{Note: note}, nil)
}

// Accept превращает заявку в материал одним действием. Материал ждёт проверки редактором,
// а сама заявка становится его источником: видно, кто и когда это рассказал.
func (s *Media) Accept(ctx context.Context, actor domain.Actor, id int64, d Decision) (Accepted, error) {
	if !d.RightsChecked {
		return Accepted{}, domain.FieldErrors{"rights_checked": "required"}
	}
	// файл обрабатывается до транзакции: снимок режется секунды, держать строку заявки всё это время нельзя
	x, err := s.q().GetSubmission(ctx, id)
	if err != nil {
		return Accepted{}, postgres.NotFound(err)
	}
	sub := x.Submission
	if sub.State == "accepted" {
		return Accepted{}, &ConflictError{By: sub.State}
	}
	if sub.FileKey != "" && !fileReady(sub.Scan) {
		return Accepted{}, domain.FieldErrors{"file": "not_scanned"}
	}
	if strings.TrimSpace(d.Title) == "" && sub.Kind != "photo" && sub.Kind != "document" {
		return Accepted{}, domain.FieldErrors{"title": "required"}
	}
	if d.VillageID == nil {
		d.VillageID = sub.VillageID
	}
	if d.Body == "" {
		d.Body = sub.Body
	}
	var out Accepted
	var file int64
	err = s.withFile(ctx, actor, sub, d, func(media int64) error {
		file = media
		return s.decide(ctx, actor, id, "accepted", d, func(tx pgx.Tx, x gen.Submission) (Accepted, error) {
			var err error
			out, err = s.material(ctx, tx, actor, x, d, media)
			return out, err
		})
	})
	if err != nil && file != 0 { // заявку успел принять кто-то другой: лишний файл уходит в архив
		slog.Warn("заявка не принята, файл остался черновиком", "submission", id, "media", file, "err", err)
	}
	return out, explain(err)
}

func (s *Media) withFile(ctx context.Context, actor domain.Actor, x gen.Submission, d Decision, f func(media int64) error) error {
	if x.FileKey == "" {
		return f(0)
	}
	tmp, err := tempFile()
	if err != nil {
		return err
	}
	defer tmp.remove()
	if err := s.fetch(ctx, storage.Quarantine, x.FileKey, tmp); err != nil {
		return err
	}
	title := d.Title
	if title == "" {
		title = submissionTitle(x)
	}
	data := map[string]any{"title_az": title, "rights": "open", "owner_name": x.SenderName, "license": "Xalq arxivi, sahibinin icazəsi ilə", "village_id": anyID(d.VillageID)}
	if x.Kind == "photo" || x.Kind == "document" {
		data["description"] = cut(d.Body, 4000)
	}
	it, err := s.create(ctx, actor, x.FileName, tmp, SaveInput{Data: data}, domain.StatusReview, nil)
	if err != nil {
		return err
	}
	return f(it.ID)
}

func anyID(id *int64) any {
	if id == nil {
		return nil
	}
	return *id
}

// material создаёт статью, человека или род; у фото и документа материалом становится сам файл.
func (s *Media) material(ctx context.Context, tx pgx.Tx, actor domain.Actor, x gen.Submission, d Decision, media int64) (Accepted, error) {
	entity := func(name string) domain.Entity { e, _ := domain.FindEntity(name); return e }
	title := strings.TrimSpace(d.Title)
	picture := media != 0 && strings.HasPrefix(x.FileMime, "image/") // запись голоса портретом не станет
	src, err := s.Content.CreateTx(ctx, tx, actor, entity("source"), SaveInput{Data: map[string]any{
		"title": "Xalq arxivi, " + submissionTitle(x), "kind": "interview", "author": x.SenderName, "year": x.CreatedAt.Year(),
	}}, domain.StatusReview)
	if err != nil {
		return Accepted{}, err
	}
	cites := []postgres.Citation{{SourceID: src.ID}}
	village, body := anyID(d.VillageID), paragraphs(d.Body)
	create := func(name string, data map[string]any) (Accepted, error) {
		it, err := s.Content.CreateTx(ctx, tx, actor, entity(name), SaveInput{Data: data, Citations: cites}, domain.StatusReview)
		return Accepted{Entity: name, ID: it.ID}, err
	}
	switch x.Kind {
	case "person":
		data := map[string]any{"name_az": title, "living": "unknown", "village_id": village, "biography": body}
		if picture {
			data["portrait_id"] = media
		}
		return create("person", data)
	case "family":
		return create("family", map[string]any{"name_az": title, "village_id": village, "description": body})
	case "memory":
		data := map[string]any{"title_az": title, "section": "memory", "author_name": x.SenderName, "body": body, "village_id": village, "is_verbatim": true}
		if picture {
			data["cover_id"] = media
		}
		return create("article", data)
	}
	if media != 0 {
		return Accepted{Entity: "media", ID: media}, postgres.ReplaceCitations(ctx, tx, "media", media, cites, actor)
	}
	if title == "" { // «фото» без файла: остаётся текст
		title = submissionTitle(x)
	}
	return create("article", map[string]any{"title_az": title, "section": "memory", "author_name": x.SenderName, "body": body, "village_id": village, "is_verbatim": true})
}

// paragraphs превращает присланный текст в абзацы. Разметка читателя становится обычным текстом.
func paragraphs(s string) string {
	var b strings.Builder
	for _, p := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n\n") {
		if p = strings.TrimSpace(p); p != "" {
			b.WriteString("<p>" + strings.ReplaceAll(html.EscapeString(p), "\n", "<br>") + "</p>")
		}
	}
	return b.String()
}
