package httpapi

import (
	"errors"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/storage"
	"github.com/Ganjali717/goyche-mahali/backend/internal/app"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

// sendFile отдаёт файл с поддержкой перемотки. Песочница не даёт файлу выполнить код на нашем адресе.
// Для PDF её нет: в песочнице Chrome не открывает просмотр, а скрипты PDF до страницы сайта не дотягиваются.
func sendFile(w http.ResponseWriter, r *http.Request, o storage.Object, kind, name string) {
	defer func() { _ = o.Close() }()
	h := w.Header()
	h.Set("Content-Type", kind)
	if kind != "application/pdf" {
		h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	}
	h.Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": name}))
	http.ServeContent(w, r, "", time.Time{}, o)
}

func (s *Server) publicFile(w http.ResponseWriter, r *http.Request) error {
	key := r.PathValue("key")
	v, err := s.queries().PublicVariant(r.Context(), key)
	if err != nil {
		return postgres.NotFound(err)
	}
	o, err := s.Media.Files.Get(r.Context(), storage.Public, key)
	if errors.Is(err, storage.ErrNotFound) {
		return postgres.ErrNotFound
	}
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "public, max-age=600") // недолго: права могут закрыть
	sendFile(w, r, o, v.Mime, v.FileName)
	return nil
}

func (s *Server) signedFile(w http.ResponseWriter, r *http.Request) error {
	key, q := r.PathValue("key"), r.URL.Query()
	if !s.Media.CheckSign(key, q.Get("e"), q.Get("s")) {
		return app.ErrForbidden
	}
	v, err := s.queries().VariantByKey(r.Context(), key)
	if err != nil {
		return postgres.NotFound(err)
	}
	o, err := s.Media.Files.Get(r.Context(), storage.Protected, key)
	if errors.Is(err, storage.ErrNotFound) {
		return postgres.ErrNotFound
	}
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	sendFile(w, r, o, v.Mime, v.FileName)
	return nil
}

type uploadIn struct {
	FileName string `json:"file_name"`
	Size     int64  `json:"size"`
}

type duplicate struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type finishOut struct {
	Item       itemOut     `json:"item"`
	Duplicates []duplicate `json:"duplicates"` // такой же файл уже есть в медиатеке
}

func (s *Server) mediaRoutes() []route {
	part := write("PUT", "/uploads/{id}/parts/{n}", domain.PermMediaWrite, "Часть файла, тело — байты", func(_ http.ResponseWriter, _ *http.Request, _ none) (okBody, error) {
		return okBody{}, nil
	})
	part.In, part.BigBody = nil, app.PartSize+1024
	part.Handle = func(w http.ResponseWriter, r *http.Request) error {
		n, err := strconv.Atoi(r.PathValue("n"))
		if err != nil {
			return postgres.ErrNotFound
		}
		if err := s.Media.PutPart(r.Context(), actorOf(r), r.PathValue("id"), n, r.Body); err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, okBody{true})
		return nil
	}
	return []route{
		write("POST", "/uploads", domain.PermMediaWrite, "Начать загрузку файла частями", func(_ http.ResponseWriter, r *http.Request, in uploadIn) (app.Upload, error) {
			return s.Media.StartUpload(r.Context(), actorOf(r), in.FileName, in.Size)
		}),
		read("/uploads/{id}", domain.PermMediaWrite, "Какие части уже приняты", func(r *http.Request) (app.Upload, error) {
			return s.Media.UploadState(r.Context(), actorOf(r), r.PathValue("id"))
		}),
		part,
		write("POST", "/uploads/{id}/finish", domain.PermMediaWrite, "Собрать файл и создать материал", func(_ http.ResponseWriter, r *http.Request, in app.SaveInput) (finishOut, error) {
			it, err := s.Media.Finish(r.Context(), actorOf(r), r.PathValue("id"), in)
			if err != nil {
				return finishOut{}, err
			}
			e, _ := domain.FindEntity("media")
			out := finishOut{Duplicates: []duplicate{}}
			if out.Item, err = s.itemOut(r, e, it); err != nil {
				return out, err
			}
			var hash string
			if err := s.Store.Pool.QueryRow(r.Context(), "SELECT sha256 FROM media WHERE id = $1", it.ID).Scan(&hash); err != nil {
				return out, err
			}
			same, err := s.queries().MediaByHash(r.Context(), hash)
			for _, x := range same {
				if x.ID != it.ID {
					out.Duplicates = append(out.Duplicates, duplicate{x.ID, x.TitleAz})
				}
			}
			return out, err
		}),
		read("/media-files", domain.PermContentRead, "Ссылки на копии файлов, ids через запятую", func(r *http.Request) (map[string][]app.File, error) {
			ids := []int64{}
			for _, x := range strings.Split(r.URL.Query().Get("ids"), ",") {
				if id, err := strconv.ParseInt(x, 10, 64); err == nil && len(ids) < 200 {
					ids = append(ids, id)
				}
			}
			return s.Media.Previews(r.Context(), ids)
		}, "ids"),
		read("/media-usage/{id}", domain.PermContentRead, "Где используется файл", func(r *http.Request) ([]gen.MediaUsageRow, error) {
			id, err := pathID(r)
			if err != nil {
				return nil, err
			}
			return s.queries().MediaUsage(r.Context(), id)
		}),
	}
}

type created struct {
	ID int64 `json:"id"`
}

type submissionList struct {
	Items  []gen.SubmissionsRow `json:"items"`
	Counts map[string]int64     `json:"counts"`
}

type submissionOut struct {
	ID            int64      `json:"id"`
	Kind          string     `json:"kind"`
	SenderName    string     `json:"sender_name"`
	Contact       string     `json:"contact"`
	VillageText   string     `json:"village_text"`
	VillageID     *int64     `json:"village_id"`
	Village       string     `json:"village"`
	Body          string     `json:"body"`
	Lang          string     `json:"lang"`
	State         string     `json:"state"`
	FileName      string     `json:"file_name"`
	FileMime      string     `json:"file_mime"`
	FileSize      int64      `json:"file_size"`
	FileURL       string     `json:"file_url"` // пусто, пока файл не проверен
	Scan          string     `json:"scan"`
	RightsChecked bool       `json:"rights_checked"`
	Note          string     `json:"note"`
	ResultType    string     `json:"result_type"`
	ResultID      *int64     `json:"result_id"`
	HandledBy     string     `json:"handled_by"`
	HandledAt     *time.Time `json:"handled_at"`
	CreatedAt     time.Time  `json:"created_at"`
}

type noteIn struct {
	Note string `json:"note"`
}

func (s *Server) submissionRoutes() []route {
	step := func(path, summary string, f func(r *http.Request, id int64, note string) error) route {
		return write("POST", "/submissions/{id}"+path, domain.PermSubmissions, summary, func(_ http.ResponseWriter, r *http.Request, in noteIn) (okBody, error) {
			id, err := pathID(r)
			if err != nil {
				return okBody{}, err
			}
			return done(f(r, id, in.Note))
		})
	}
	file := read("/submissions/{id}/file", domain.PermSubmissions, "Файл заявки", func(*http.Request) (okBody, error) { return okBody{}, nil })
	file.Out = nil
	file.Handle = func(w http.ResponseWriter, r *http.Request) error {
		id, err := pathID(r)
		if err != nil {
			return err
		}
		o, kind, err := s.Media.SubmissionFile(r.Context(), id)
		if err != nil {
			return err
		}
		sendFile(w, r, o, kind, "xalq-arxivi-"+itoa(id))
		return nil
	}
	return []route{
		{Method: "POST", Path: "/api/v1/submissions", Summary: "Форма «Поделитесь», multipart/form-data", Out: created{}, Handle: s.submit},
		read("/submissions", domain.PermSubmissions, "Очередь народного архива", func(r *http.Request) (submissionList, error) {
			q := r.URL.Query()
			items, err := s.queries().Submissions(r.Context(), gen.SubmissionsParams{State: q.Get("state"), Kind: q.Get("kind")})
			if err != nil {
				return submissionList{}, err
			}
			counts, err := s.queries().SubmissionCounts(r.Context())
			out := submissionList{Items: items, Counts: map[string]int64{"new": 0, "in_work": 0, "accepted": 0, "rejected": 0}}
			for _, c := range counts {
				out.Counts[c.State] = c.Count
			}
			return out, err
		}, "state", "kind"),
		read("/submissions/{id}", domain.PermSubmissions, "Заявка", s.submission),
		file,
		step("/take", "Взять в работу", func(r *http.Request, id int64, note string) error {
			return s.Media.Take(r.Context(), actorOf(r), id, note)
		}),
		step("/reject", "Отклонить с причиной", func(r *http.Request, id int64, note string) error {
			return s.Media.Reject(r.Context(), actorOf(r), id, note)
		}),
		write("POST", "/submissions/{id}/accept", domain.PermSubmissions, "Превратить заявку в материал", func(_ http.ResponseWriter, r *http.Request, in app.Decision) (app.Accepted, error) {
			id, err := pathID(r)
			if err != nil {
				return app.Accepted{}, err
			}
			return s.Media.Accept(r.Context(), actorOf(r), id, in)
		}),
	}
}

func (s *Server) submission(r *http.Request) (submissionOut, error) {
	id, err := pathID(r)
	if err != nil {
		return submissionOut{}, err
	}
	row, err := s.queries().GetSubmission(r.Context(), id)
	if err != nil {
		return submissionOut{}, postgres.NotFound(err)
	}
	x := row.Submission
	out := submissionOut{ID: x.ID, Kind: x.Kind, SenderName: x.SenderName, Contact: x.Contact, VillageText: x.VillageText, VillageID: x.VillageID, Village: row.Village,
		Body: x.Body, Lang: x.Lang, State: x.State, FileName: x.FileName, FileMime: x.FileMime, FileSize: x.FileSize, Scan: x.Scan, RightsChecked: x.RightsChecked,
		Note: x.ModeratorNote, ResultType: x.ResultType, ResultID: x.ResultID, HandledBy: row.HandledByName, HandledAt: x.HandledAt, CreatedAt: x.CreatedAt}
	if x.FileKey != "" && (x.Scan == "clean" || x.Scan == "skipped") {
		out.FileURL = cmsPrefix + "/submissions/" + itoa(id) + "/file"
	}
	return out, nil
}

// submit читает форму потоком: файл сразу уходит на диск, в памяти не копится.
func (s *Server) submit(w http.ResponseWriter, r *http.Request) error {
	if !s.sameOrigin(r) {
		return fail(http.StatusForbidden, "bad_origin")
	}
	ip := client(r).IP
	if !s.Limiter.Allow("submit:"+ip, 5, 10*time.Minute) {
		return app.ErrLocked
	}
	r.Body = http.MaxBytesReader(w, r.Body, app.MaxSubmissionFile+1<<20)
	if err := r.ParseMultipartForm(1 << 20); err != nil { // #nosec G120 -- тело уже ограничено MaxBytesReader
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			return err
		}
		return fail(http.StatusBadRequest, "bad_form")
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()
	if r.PostFormValue("website") != "" { // ловушку заполняет только робот; пусть думает, что получилось
		slog.Info("заявка робота отброшена")
		writeJSON(w, http.StatusCreated, created{})
		return nil
	}
	human, err := s.Captcha.Human(r.Context(), r.PostFormValue("cf-turnstile-response"), ip)
	if err != nil {
		slog.Error("капча не ответила", "err", err)
		return fail(http.StatusServiceUnavailable, "captcha_unavailable")
	}
	if !human {
		return domain.FieldErrors{"captcha": "required"}
	}
	in := app.Submission{Kind: r.PostFormValue("kind"), Name: r.PostFormValue("name"), Contact: r.PostFormValue("contact"), Village: r.PostFormValue("village"),
		Body: r.PostFormValue("body"), Lang: r.PostFormValue("lang"), Consent: r.PostFormValue("consent") == "true"}
	file, head, err := r.FormFile("file")
	if err == nil {
		defer func(f multipart.File) { _ = f.Close() }(file)
		if head.Size > 0 { // пустое поле файла браузер тоже присылает
			in.FileName, in.File = head.Filename, io.Reader(file)
		}
	} else if !errors.Is(err, http.ErrMissingFile) {
		return err
	}
	id, err := s.Media.Submit(r.Context(), in)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, created{id})
	return nil
}
