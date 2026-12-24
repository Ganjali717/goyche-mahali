// Package domain: правила платформы без HTTP и базы.
package domain

import (
	"strings"
	"unicode"
)

var fold = strings.NewReplacer(
	"ə", "e", "ı", "i", "ğ", "g", "ö", "o", "ü", "u", "ş", "s", "ç", "c",
	"'", "", "’", "", "ʼ", "", "`", "", `"`, "", "«", "", "»", "",
)

// lowerFold приводит к нижнему регистру по-азербайджански для поиска: İ и I дают i.
func lowerFold(s string) string {
	return strings.ToLower(strings.NewReplacer("İ", "i", "I", "i").Replace(s))
}

// Norm строит ключ поиска. Та же логика в SQL (goyce_norm) и в TypeScript (shared/norm.ts).
func Norm(s string) string {
	return strings.Join(strings.Fields(fold.Replace(lowerFold(s))), " ")
}

var cyr = strings.NewReplacer(
	"а", "a", "б", "b", "в", "v", "г", "g", "д", "d", "е", "e", "ё", "e", "ж", "j", "з", "z", "и", "i", "й", "y",
	"к", "k", "л", "l", "м", "m", "н", "n", "о", "o", "п", "p", "р", "r", "с", "s", "т", "t", "у", "u", "ф", "f",
	"х", "x", "ц", "ts", "ч", "c", "ш", "s", "щ", "s", "ъ", "", "ы", "i", "ь", "", "э", "e", "ю", "yu", "я", "ya",
)

// Slug строит адрес страницы: «Şair Əbdüləzim» → «sair-ebdulezim».
func Slug(s string) string {
	var b strings.Builder
	dash := false
	for _, r := range cyr.Replace(Norm(s)) {
		if r < unicode.MaxASCII && (unicode.IsLetter(r) || unicode.IsDigit(r)) {
			if dash && b.Len() > 0 {
				b.WriteByte('-')
			}
			dash = false
			b.WriteRune(r)
		} else {
			dash = true
		}
	}
	return b.String()
}
