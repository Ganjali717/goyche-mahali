package domain

import (
	"errors"
	"testing"
)

func same(s string) string { return s }

func clean(t *testing.T, entity string, in map[string]any) (map[string]any, FieldErrors) {
	t.Helper()
	e, ok := FindEntity(entity)
	if !ok {
		t.Fatalf("нет сущности %s", entity)
	}
	out, err := e.Clean(in, same)
	var fe FieldErrors
	if err != nil && !errors.As(err, &fe) {
		t.Fatal(err)
	}
	return out, fe
}

func TestCleanRejectsBadInput(t *testing.T) {
	village := func(k string, v any) map[string]any {
		m := map[string]any{"name_az": "Ağkilsə", "rayon_id": 1.0, "lon": 45.7, "lat": 40.2}
		m[k] = v
		return m
	}
	for name, c := range map[string]struct {
		entity, field, code string
		in                  map[string]any
	}{
		"нет названия":        {"village", "name_az", "required", village("name_az", "  ")},
		"чужое поле":          {"village", "status", "unknown_field", village("status", "published")},
		"широта не там":       {"village", "lat", "out_of_range", village("lat", 55.0)},
		"дробная высота":      {"village", "elevation_m", "wrong_type", village("elevation_m", 1.5)},
		"плохой адрес":        {"village", "slug", "bad_slug", village("slug", "Ağkilsə!")},
		"жив и умер":          {"person", "living", "living_with_death_year", map[string]any{"name_az": "A", "living": "yes", "died_year": 1990.0}},
		"умер до рождения":    {"person", "died_year", "before_start", map[string]any{"name_az": "A", "living": "no", "born_year": 1900.0, "died_year": 1890.0}},
		"согласие без имени":  {"person", "consent_by", "required", map[string]any{"name_az": "A", "living": "yes", "consent_on": "2026-01-01"}},
		"сам себе родитель":   {"kinship", "person_b", "same_person", map[string]any{"kind": "parent", "person_a": 4.0, "person_b": 4.0}},
		"видео без адреса":    {"media", "youtube_id", "required", map[string]any{"title_az": "V", "kind": "video", "rights": "open"}},
		"опасный адрес сайта": {"source", "url", "bad_url", map[string]any{"title": "S", "kind": "site", "url": "javascript:alert(1)"}},
	} {
		if _, errs := clean(t, c.entity, c.in); errs[c.field] != c.code {
			t.Errorf("%s: %v, ждали %s=%s", name, errs, c.field, c.code)
		}
	}
}

func TestCleanNormalises(t *testing.T) {
	out, errs := clean(t, "kinship", map[string]any{"kind": "spouse", "person_a": 9.0, "person_b": 3.0})
	if errs != nil || out["person_a"] != int64(3) || out["person_b"] != int64(9) {
		t.Errorf("супруги не упорядочены: %v %v", out, errs)
	}
	out, errs = clean(t, "media", map[string]any{"title_az": "V", "kind": "video", "rights": "open", "youtube_id": "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3"})
	if errs != nil || out["youtube_id"] != "dQw4w9WgXcQ" {
		t.Errorf("код YouTube: %v %v", out, errs)
	}
}

func TestYouTubeID(t *testing.T) {
	for in, ok := range map[string]bool{
		"https://youtu.be/dQw4w9WgXcQ": true, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ": true, "dQw4w9WgXcQ": true,
		"https://evil.example/watch?v=dQw4w9WgXcQ": false, "": false,
	} {
		if _, got := YouTubeID(in); got != ok {
			t.Errorf("YouTubeID(%q) = %v", in, got)
		}
	}
}

// Описание сущности: опечатка в нём видна сразу, а не в проде.
func TestRegistryIsConsistent(t *testing.T) {
	for _, e := range Entities {
		seen := map[string]bool{}
		for _, f := range e.Fields {
			if seen[f.Name] {
				t.Errorf("%s.%s описано дважды", e.Name, f.Name)
			}
			seen[f.Name] = true
			if f.Label.Az == "" || f.Label.Ru == "" || f.Label.En == "" {
				t.Errorf("%s.%s: подпись не на всех языках", e.Name, f.Name)
			}
			if _, ok := FindEntity(f.Ref); (f.Kind == Ref) != ok {
				t.Errorf("%s.%s: ссылка на %q", e.Name, f.Name, f.Ref)
			}
			if (f.Kind == Enum) != (len(f.Options) > 0) {
				t.Errorf("%s.%s: варианты заданы неверно", e.Name, f.Name)
			}
		}
	}
}
