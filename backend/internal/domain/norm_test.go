package domain

import "testing"

func TestNorm(t *testing.T) {
	for in, want := range map[string]string{
		"  AĞKİLSƏ’  Şorca": "agkilse sorca", "Ağkilsə": "agkilse", "Гёйча": "гёйча", "Çəmbərək": "cemberek", "IŞIQLI": "isiqli",
	} {
		if got := Norm(in); got != want {
			t.Errorf("Norm(%q) = %q, ждали %q", in, got, want)
		}
	}
}

func TestSlug(t *testing.T) {
	for in, want := range map[string]string{
		"Şair Əbdüləzim": "sair-ebdulezim", "Başkənd (Çəmbərək)": "baskend-cemberek", "Гёйча": "geyca", "—": "",
	} {
		if got := Slug(in); got != want {
			t.Errorf("Slug(%q) = %q, ждали %q", in, got, want)
		}
	}
}
