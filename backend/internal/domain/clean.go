package domain

import (
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// FieldErrors: поле → код ошибки. Текст на языке редактора подставляет CMS.
type FieldErrors map[string]string

func (e FieldErrors) Error() string {
	b, _ := json.Marshal(map[string]string(e))
	return "поля заполнены неверно: " + string(b)
}

var (
	slugRe    = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	youtubeRe = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
)

// YouTubeID достаёт код ролика из адреса любого вида.
func YouTubeID(s string) (string, bool) {
	s = strings.TrimSpace(s)
	if youtubeRe.MatchString(s) {
		return s, true
	}
	u, err := url.Parse(s)
	if err != nil {
		return "", false
	}
	host := strings.TrimPrefix(strings.TrimPrefix(u.Hostname(), "www."), "m.")
	id := ""
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	switch host {
	case "youtu.be":
		id = parts[0]
	case "youtube.com", "youtube-nocookie.com":
		if id = u.Query().Get("v"); id == "" && len(parts) == 2 && slices.Contains([]string{"embed", "shorts", "live"}, parts[0]) {
			id = parts[1]
		}
	}
	return id, youtubeRe.MatchString(id)
}

// Clean проверяет данные формы и приводит их к типам полей.
// sanitize чистит HTML. Незнакомые поля отклоняются: опечатка не должна теряться молча.
func (e Entity) Clean(in map[string]any, sanitize func(string) string) (map[string]any, error) {
	errs := FieldErrors{}
	out := make(map[string]any, len(e.Fields))
	for k := range in {
		if f, ok := e.Field(k); !ok {
			errs[k] = "unknown_field"
		} else if f.ReadOnly {
			delete(in, k)
		}
	}
	for _, f := range e.Fields {
		if f.ReadOnly {
			continue
		}
		v, code := f.clean(in[f.Name], sanitize)
		if code != "" {
			errs[f.Name] = code
			continue
		}
		out[f.Name] = v
	}
	e.crossCheck(out, errs)
	if len(errs) > 0 {
		return nil, errs
	}
	return out, nil
}

func (f Field) clean(v any, sanitize func(string) string) (any, string) {
	switch f.Kind {
	case Text, Area, Rich, Slugs, Enum:
		s, ok := v.(string)
		if !ok && v != nil {
			return nil, "wrong_type"
		}
		return f.cleanString(s, sanitize)
	case Int, Float, Ref:
		if v == nil || v == "" {
			if f.Required {
				return nil, "required"
			}
			return nil, ""
		}
		n, ok := toFloat(v)
		if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
			return nil, "wrong_type"
		}
		if (f.Min != nil && n < *f.Min) || (f.Max != nil && n > *f.Max) {
			return nil, "out_of_range"
		}
		if f.Kind == Float {
			return n, ""
		}
		if n != math.Trunc(n) || (f.Kind == Ref && n < 1) {
			return nil, "wrong_type"
		}
		return int64(n), ""
	case Bool:
		b, ok := v.(bool)
		if !ok && v != nil {
			return nil, "wrong_type"
		}
		return b, ""
	case Date:
		s, ok := v.(string)
		if v == nil || (ok && s == "") {
			return nil, ""
		}
		if _, err := time.Parse(time.DateOnly, s); !ok || err != nil {
			return nil, "wrong_type"
		}
		return s, ""
	case Tags:
		return cleanTags(v)
	}
	return nil, "wrong_type"
}

func (f Field) cleanString(s string, sanitize func(string) string) (any, string) {
	s = strings.TrimSpace(strings.ToValidUTF8(strings.ReplaceAll(s, "\x00", ""), ""))
	if f.Kind == Text {
		s = strings.Join(strings.Fields(s), " ")
	}
	if f.Kind == Rich {
		s = strings.TrimSpace(sanitize(s))
	}
	if s == "" && f.Required {
		return nil, "required"
	}
	limit := f.MaxLen
	if limit == 0 {
		limit = 200_000
	}
	if utf8.RuneCountInString(s) > limit {
		return nil, "too_long"
	}
	if f.Kind == Slugs && s != "" && !slugRe.MatchString(s) {
		return nil, "bad_slug"
	}
	if f.Kind == Enum && !slices.ContainsFunc(f.Options, func(o Option) bool { return o.Value == s }) {
		return nil, "not_an_option"
	}
	return s, ""
}

func cleanTags(v any) (any, string) {
	out := []string{}
	add := func(s string) {
		if s = strings.Join(strings.Fields(s), " "); s != "" && !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	switch list := v.(type) {
	case nil:
	case []string:
		for _, s := range list {
			add(s)
		}
	case []any:
		for _, x := range list {
			s, ok := x.(string)
			if !ok {
				return nil, "wrong_type"
			}
			add(s)
		}
	default:
		return nil, "wrong_type"
	}
	if len(out) > 100 {
		return nil, "too_long"
	}
	return out, ""
}

func toFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	}
	return 0, false
}

// crossCheck: правила, которым нужны сразу несколько полей.
func (e Entity) crossCheck(v map[string]any, errs FieldErrors) {
	order := func(a, b string) {
		x, okX := v[a].(int64)
		y, okY := v[b].(int64)
		if okX && okY && x > y {
			errs[b] = "before_start"
		}
	}
	order("born_year", "died_year")
	order("year_from", "year_to")
	switch e.Name {
	case "rayon":
		if v["sort"] == nil {
			v["sort"] = int64(0)
		}
	case "person":
		if v["living"] == "yes" && v["died_year"] != nil {
			errs["living"] = "living_with_death_year"
		}
		if v["consent_on"] != nil && v["consent_by"] == "" {
			errs["consent_by"] = "required"
		}
	case "kinship":
		if v["person_a"] != nil && v["person_a"] == v["person_b"] {
			errs["person_b"] = "same_person"
		}
		// у супругов порядок не важен, поэтому храним его одинаково
		if a, ok := v["person_a"].(int64); ok && v["kind"] == "spouse" {
			if b, ok := v["person_b"].(int64); ok && a > b {
				v["person_a"], v["person_b"] = b, a
			}
		}
	case "media":
		s, _ := v["youtube_id"].(string)
		if s == "" {
			if v["kind"] == "video" {
				errs["youtube_id"] = "required"
			}
			return
		}
		id, ok := YouTubeID(s)
		if !ok {
			errs["youtube_id"] = "bad_youtube"
			return
		}
		v["youtube_id"] = id
	case "source":
		if s, _ := v["url"].(string); s != "" {
			if u, err := url.Parse(s); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
				errs["url"] = "bad_url"
			}
		}
	}
}

// YearsConflict: ребёнок не может родиться раньше родителя.
func YearsConflict(parentBorn, childBorn int) error {
	if parentBorn != 0 && childBorn != 0 && childBorn <= parentBorn {
		return fmt.Errorf("ребёнок (%d) родился не позже родителя (%d)", childBorn, parentBorn)
	}
	return nil
}

// Check проверяет одно значение по правилам поля: так проверяются переводы.
func (f Field) Check(v any, sanitize func(string) string) (any, string) { return f.clean(v, sanitize) }
