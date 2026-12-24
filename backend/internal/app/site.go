package app

import (
	"context"
	"crypto/md5" // #nosec G501 -- не для защиты: метка «оригинал изменился»
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/mail"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres/gen"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

// SiteAdmin: переводы, меню, тексты, тема и редиректы.
type SiteAdmin struct{ Store *postgres.Store }

type FieldTranslation struct {
	Field   string  `json:"field"`
	Source  string  `json:"source"`  // азербайджанский текст
	Value   string  `json:"value"`   // то, что на сайте, или черновик, если ничего ещё не опубликовано
	Pending *string `json:"pending"` // правка поверх опубликованного, ждёт редактора
	Machine bool    `json:"is_machine"`
	Status  string  `json:"status"` // missing, draft, published
	Stale   bool    `json:"stale"`  // оригинал изменился после перевода
}

type Translations struct {
	Title     string                        `json:"title"`
	NoMachine bool                          `json:"no_machine"` // стихи, песни, воспоминания
	Langs     map[string][]FieldTranslation `json:"langs"`
}

var langs = []string{"ru", "en"}

func sourceHash(s string) string {
	h := md5.Sum([]byte(s)) // #nosec G401
	return hex.EncodeToString(h[:])
}

func noMachine(e domain.Entity, it postgres.Item) bool {
	return e.Name == "article" && (it.Data["is_verbatim"] == true || it.Data["section"] == "memory" || it.Data["section"] == "folklore")
}

func (s *SiteAdmin) Translations(ctx context.Context, e domain.Entity, id int64) (Translations, error) {
	out := Translations{Langs: map[string][]FieldTranslation{}}
	it, err := postgres.GetItem(ctx, s.Store.Pool, e, id, false)
	if err != nil {
		return out, err
	}
	rows, err := gen.New(s.Store.Pool).Translations(ctx, gen.TranslationsParams{EntityType: e.Name, EntityID: id})
	if err != nil {
		return out, err
	}
	out.Title, out.NoMachine = it.Title, noMachine(e, it)
	for _, lang := range langs {
		out.Langs[lang] = []FieldTranslation{}
		for _, f := range e.Translatable() {
			src, _ := it.Data[f.Name].(string)
			ft := FieldTranslation{Field: f.Name, Source: src, Status: "missing"}
			if i := slices.IndexFunc(rows, func(t gen.Translation) bool { return t.Field == f.Name && t.Lang == lang }); i >= 0 {
				t := rows[i]
				ft.Value, ft.Pending, ft.Status, ft.Stale = t.Value, t.Pending, t.Status, t.SourceHash != sourceHash(src)
				ft.Machine = t.IsMachine || (t.Pending != nil && t.PendingMachine)
			}
			out.Langs[lang] = append(out.Langs[lang], ft)
		}
	}
	return out, nil
}

type TranslationInput struct {
	Field   string `json:"field"`
	Value   string `json:"value"`
	Machine bool   `json:"is_machine"`
}

// Translate сохраняет перевод. Переводчик готовит черновик, публикует редактор.
func (s *SiteAdmin) Translate(ctx context.Context, actor domain.Actor, e domain.Entity, id int64, lang string, list []TranslationInput, publish bool) (Translations, error) {
	if !slices.Contains(langs, lang) {
		return Translations{}, postgres.ErrNotFound
	}
	if publish && !actor.Role.Can(domain.PermTranslatePublish) {
		return Translations{}, ErrForbidden
	}
	err := s.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		it, err := postgres.GetItem(ctx, tx, e, id, true)
		if err != nil {
			return err
		}
		rows, err := q.Translations(ctx, gen.TranslationsParams{EntityType: e.Name, EntityID: id})
		if err != nil {
			return err
		}
		errs := domain.FieldErrors{}
		for _, in := range list {
			f, ok := e.Field(in.Field)
			if !ok || !f.Translate {
				errs[in.Field] = "unknown_field"
				continue
			}
			f.Required, in.Value = false, strings.TrimSpace(in.Value)
			v, code := f.Check(in.Value, Sanitize)
			switch {
			case code != "":
				errs[in.Field] = code
				continue
			case in.Machine && noMachine(e, it):
				errs[in.Field] = "machine_forbidden"
				continue
			case in.Machine && publish:
				errs[in.Field] = "machine_unreviewed"
				continue
			}
			value, _ := v.(string)
			src, _ := it.Data[in.Field].(string)
			i := slices.IndexFunc(rows, func(t gen.Translation) bool { return t.Field == in.Field && t.Lang == lang })
			live := i >= 0 && rows[i].Status == "published"
			switch {
			case value == "" && (publish || !live):
				err = q.DeleteTranslation(ctx, gen.DeleteTranslationParams{EntityType: e.Name, EntityID: id, Field: in.Field, Lang: lang})
			case live && !publish:
				err = q.SavePending(ctx, gen.SavePendingParams{EntityType: e.Name, EntityID: id, Field: in.Field, Lang: lang, Pending: &value, PendingMachine: in.Machine, UpdatedBy: optional(actor.ID)})
			default:
				status := "draft"
				if publish {
					status = "published"
				}
				err = q.SaveTranslation(ctx, gen.SaveTranslationParams{EntityType: e.Name, EntityID: id, Field: in.Field, Lang: lang, Value: value, IsMachine: in.Machine,
					Status: status, SourceHash: sourceHash(src), UpdatedBy: optional(actor.ID)})
			}
			if err != nil {
				return err
			}
		}
		if len(errs) > 0 {
			return errs
		}
		action := "translate"
		if publish {
			action = "translate_publish"
		}
		return postgres.Audit(ctx, tx, actor, action, e.Name, id, it.Title, map[string]any{"lang": lang, "fields": len(list)})
	})
	if err != nil {
		return Translations{}, err
	}
	return s.Translations(ctx, e, id)
}

type TranslationRow struct {
	Entity  string `json:"entity"`
	ID      int64  `json:"id"`
	Title   string `json:"title"`
	Total   int    `json:"total"`   // сколько полей заполнено по-азербайджански
	Done    int    `json:"done"`    // опубликовано и не устарело
	Waiting int    `json:"waiting"` // черновики и правки, которые ждут редактора
	Stale   int    `json:"stale"`
}

// TranslationList показывает, что ещё не переведено. state: todo, waiting, stale или пусто.
func (s *SiteAdmin) TranslationList(ctx context.Context, e domain.Entity, lang, state, search string, page int) ([]TranslationRow, int, error) {
	fields := e.Translatable()
	if !slices.Contains(langs, lang) || len(fields) == 0 {
		return []TranslationRow{}, 0, nil
	}
	parts := make([]string, len(fields))
	for i, f := range fields { // имена полей из описания сущности
		parts[i] = fmt.Sprintf("('%s', t.%s)", f.Name, f.Name)
	}
	cond := map[string]string{"": "true", "todo": "done < total", "waiting": "waiting > 0", "stale": "stale > 0"}[state]
	if cond == "" {
		return nil, 0, domain.FieldErrors{"state": "not_an_option"}
	}
	rows, err := s.Store.Pool.Query(ctx, fmt.Sprintf(`WITH x AS (
		SELECT t.id, coalesce(%s, '') AS title, count(*) FILTER (WHERE f.v <> '') AS total,
			count(*) FILTER (WHERE f.v <> '' AND r.status = 'published' AND r.source_hash = md5(f.v)) AS done,
			count(*) FILTER (WHERE r.status = 'draft' OR r.pending IS NOT NULL) AS waiting,
			count(*) FILTER (WHERE r.source_hash <> md5(f.v)) AS stale
		FROM %s t CROSS JOIN LATERAL (VALUES %s) f(name, v)
		LEFT JOIN translation r ON r.entity_type = $1 AND r.entity_id = t.id AND r.field = f.name AND r.lang = $2
		WHERE t.status <> 'archived' AND ($3 = '' OR goyce_norm(%s) LIKE '%%' || goyce_norm($3) || '%%') GROUP BY t.id)
		SELECT $1, id, title, total, done, waiting, stale, count(*) OVER () FROM x WHERE total > 0 AND %s ORDER BY waiting DESC, title, id LIMIT 50 OFFSET $4`,
		e.Title, e.Name, strings.Join(parts, ", "), e.Search, cond), e.Name, lang, search, max(0, page-1)*50)
	if err != nil {
		return nil, 0, err
	}
	total := 0
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (TranslationRow, error) {
		var t TranslationRow
		return t, r.Scan(&t.Entity, &t.ID, &t.Title, &t.Total, &t.Done, &t.Waiting, &t.Stale, &total)
	})
	if list == nil {
		list = []TranslationRow{}
	}
	return list, total, err
}

func validHref(s string) bool {
	if strings.HasPrefix(s, "/") && !strings.HasPrefix(s, "//") && !strings.ContainsAny(s, " \\\n") {
		return true
	}
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != ""
}

func (s *SiteAdmin) SaveMenu(ctx context.Context, actor domain.Actor, items []gen.MenuRow, base int) error {
	errs := domain.FieldErrors{}
	for i, m := range items {
		key := strconv.Itoa(i)
		if strings.TrimSpace(m.LabelAz) == "" {
			errs[key+".label_az"] = "required"
		}
		if len(m.LabelAz)+len(m.LabelRu)+len(m.LabelEn) > 300 {
			errs[key+".label_az"] = "too_long"
		}
		if !validHref(m.Href) {
			errs[key+".href"] = "bad_url"
		}
		if m.Place != "header" && m.Place != "footer" {
			errs[key+".place"] = "not_an_option"
		}
	}
	if len(items) > 40 {
		errs["_"] = "too_long"
	}
	if len(errs) > 0 {
		return errs
	}
	return s.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		old, err := q.Menu(ctx)
		if err != nil {
			return err
		}
		if err := remember(ctx, tx, actor, "menu", base, old, items); err != nil {
			return err
		}
		if err := q.ClearMenu(ctx); err != nil {
			return err
		}
		for i, m := range items {
			if err := q.AddMenuItem(ctx, gen.AddMenuItemParams{Place: m.Place, LabelAz: strings.TrimSpace(m.LabelAz), LabelRu: strings.TrimSpace(m.LabelRu), LabelEn: strings.TrimSpace(m.LabelEn),
				Href: m.Href, Sort: int32(i), Visible: m.Visible}); err != nil { // #nosec G115 -- пунктов не больше сорока
				return err
			}
		}
		return postgres.Audit(ctx, tx, actor, "menu", "setting", 0, "Menyu", nil)
	})
}

// remember записывает новую версию меню, темы или контактов. Самая первая правка сохраняет и то, что было до неё.
// base: версия, которую видел редактор; -1, если он её не прислал.
func remember(ctx context.Context, tx pgx.Tx, actor domain.Actor, name string, base int, old, next any) error {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext('goyce.setting.' || $1))", name); err != nil {
		return err
	}
	var last int
	var by string
	err := tx.QueryRow(ctx, "SELECT version, user_name FROM revision WHERE entity_type = $1 AND entity_id = 0 ORDER BY version DESC LIMIT 1", name).Scan(&last, &by)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if base >= 0 && base != last {
		return &ConflictError{Version: last, By: by}
	}
	if last == 0 {
		if err := postgres.SaveRevision(ctx, tx, name, 0, 1, "import", old, domain.System("")); err != nil {
			return err
		}
		last = 1
	}
	return postgres.SaveRevision(ctx, tx, name, 0, last+1, "update", next, actor)
}

// History: версии меню, темы или контактов.
func (s *SiteAdmin) History(ctx context.Context, name string) ([]postgres.Revision, error) {
	if name != "menu" && name != "theme" && name != "contact" {
		return nil, postgres.ErrNotFound
	}
	return postgres.Revisions(ctx, s.Store.Pool, name, 0)
}

var textKey = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,120}$`)

// SetText меняет надпись сайта. Пустое значение возвращает исходный текст.
func (s *SiteAdmin) SetText(ctx context.Context, actor domain.Actor, key, lang, value string) error {
	if !textKey.MatchString(key) || (lang != "az" && !slices.Contains(langs, lang)) {
		return domain.FieldErrors{"key": "unknown_field"}
	}
	value = strings.TrimSpace(value)
	if len([]rune(value)) > 4000 {
		return domain.FieldErrors{"value": "too_long"}
	}
	return s.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		var err error
		if value == "" {
			err = q.DeleteText(ctx, gen.DeleteTextParams{Key: key, Lang: lang})
		} else {
			err = q.SetText(ctx, gen.SetTextParams{Key: key, Lang: lang, Value: value})
		}
		if err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, "text", "setting", 0, key, map[string]any{"lang": lang, "value": value})
	})
}

// Цвета темы и цвет, на котором или под которым лежит текст: читаться должно всё.
var themeColors = map[string]string{"ink": "#0b2a3f", "lake": "#0e5a86", "action": "#b01e55", "status": "#f2b33d", "paper": "#f7fafb"}

var hexColor = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func (s *SiteAdmin) SaveSetting(ctx context.Context, actor domain.Actor, key string, value map[string]string, base int) error {
	errs := domain.FieldErrors{}
	clean := map[string]string{}
	for k, v := range value {
		if v = strings.TrimSpace(v); v != "" {
			clean[k] = v
		}
	}
	switch key {
	case "theme":
		theme := map[string]string{}
		for k, v := range themeColors {
			theme[k] = v
		}
		for k, v := range clean {
			v = strings.ToLower(v)
			if _, ok := themeColors[k]; !ok {
				errs[k] = "unknown_field"
			} else if !hexColor.MatchString(v) {
				errs[k] = "bad_color"
			} else {
				clean[k], theme[k] = v, v
			}
		}
		if len(errs) == 0 {
			for _, p := range [][3]string{{"ink", theme["ink"], theme["paper"]}, {"lake", theme["lake"], theme["paper"]}, {"action", theme["action"], "#ffffff"}, {"status", theme["status"], "#2a1230"}} {
				if contrast(p[1], p[2]) < 4.5 {
					errs[p[0]] = "low_contrast"
				}
			}
		}
	case "contact":
		for k, v := range clean {
			if k != "email" && k != "phone" && k != "address" {
				errs[k] = "unknown_field"
			} else if len(v) > 300 {
				errs[k] = "too_long"
			}
		}
		if v := clean["email"]; v != "" {
			if a, err := mail.ParseAddress(v); err != nil || a.Address != v {
				errs["email"] = "bad_email"
			}
		}
	default:
		return postgres.ErrNotFound
	}
	if len(errs) > 0 {
		return errs
	}
	raw, err := json.Marshal(clean)
	if err != nil {
		return err
	}
	return s.Store.Tx(ctx, func(tx pgx.Tx) error {
		old := map[string]string{}
		if err := tx.QueryRow(ctx, "SELECT coalesce((SELECT value FROM setting WHERE key = $1), '{}')", key).Scan(&old); err != nil {
			return err
		}
		if err := remember(ctx, tx, actor, key, base, old, clean); err != nil {
			return err
		}
		if err := gen.New(tx).SetSetting(ctx, gen.SetSettingParams{Key: key, Value: raw, UpdatedBy: optional(actor.ID)}); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, "setting", "setting", 0, key, map[string]any{"value": clean})
	})
}

// contrast считает отношение яркостей по WCAG.
func contrast(a, b string) float64 {
	lum := func(c string) float64 {
		n, _ := strconv.ParseUint(c[1:], 16, 32)
		sum := 0.0
		for i, w := range []float64{0.0722, 0.7152, 0.2126} {
			v := float64(n>>(8*i)&255) / 255
			if v <= 0.04045 {
				v /= 12.92
			} else {
				v = math.Pow((v+0.055)/1.055, 2.4)
			}
			sum += w * v
		}
		return sum
	}
	x, y := lum(a), lum(b)
	return (max(x, y) + 0.05) / (min(x, y) + 0.05)
}

func (s *SiteAdmin) AddRedirect(ctx context.Context, actor domain.Actor, from, to string, permanent bool) error {
	from, to = strings.TrimSpace(from), strings.TrimSpace(to)
	if len(from) > 1 {
		from = strings.TrimSuffix(from, "/")
	}
	errs := domain.FieldErrors{}
	if !strings.HasPrefix(from, "/") || !validHref(from) || from == "/" || strings.ContainsAny(from, "?#") {
		errs["from_path"] = "bad_url"
	}
	for _, p := range []string{"/cms", "/api", "/media", "/3d", "/assets"} {
		if from == p || strings.HasPrefix(from, p+"/") {
			errs["from_path"] = "reserved_path"
		}
	}
	if !validHref(to) {
		errs["to_path"] = "bad_url"
	}
	if len(errs) > 0 {
		return errs
	}
	return s.Store.Tx(ctx, func(tx pgx.Tx) error {
		q := gen.New(tx)
		for next, i := to, 0; ; i++ { // цепочка не должна вернуться к началу
			if next == from || i > 20 {
				return domain.FieldErrors{"to_path": "loop"}
			}
			var err error
			if next, err = q.RedirectTarget(ctx, next); errors.Is(err, pgx.ErrNoRows) {
				break
			} else if err != nil {
				return err
			}
		}
		if _, err := q.AddRedirect(ctx, gen.AddRedirectParams{FromPath: from, ToPath: to, Permanent: permanent}); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, "redirect", "setting", 0, from+" → "+to, nil)
	})
}

func (s *SiteAdmin) DeleteRedirect(ctx context.Context, actor domain.Actor, id int64) error {
	return s.Store.Tx(ctx, func(tx pgx.Tx) error {
		var title string
		if err := tx.QueryRow(ctx, "SELECT from_path || ' → ' || to_path FROM redirect WHERE id = $1", id).Scan(&title); err != nil {
			return postgres.NotFound(err)
		}
		if _, err := gen.New(tx).DeleteRedirect(ctx, id); err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, "redirect_deleted", "setting", 0, title, nil)
	})
}
