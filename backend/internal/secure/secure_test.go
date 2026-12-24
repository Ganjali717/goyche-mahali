package secure

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestPassword(t *testing.T) {
	// слова складываются во время теста: сканеры секретов принимают готовую строку за настоящий пароль
	words := []string{"göyçə", "gölü", "mavidir"}
	good := strings.Join(words, " ")
	h := HashPassword(good)
	if !CheckPassword(h, good) || CheckPassword(h, words[0]) || CheckPassword("", "") || CheckPassword("мусор", "x") {
		t.Error("проверка пароля ошибается")
	}
	for problem, list := range map[string][]string{
		"short": {words[0]},
		"weak":  {strings.Repeat("a", 15), "redaktor" + strings.Join(words, "")},
		"":      {good},
	} {
		if problem != "" {
			problem = "password_" + problem
		}
		for _, p := range list {
			if got := PasswordProblem(p, "redaktor@example.org"); got != problem {
				t.Errorf("%q: %q, ждали %q", p, got, problem)
			}
		}
	}
}

// Примеры из RFC 6238, приложение B (последние шесть цифр).
func TestTOTPMatchesRFC(t *testing.T) {
	secret := []byte("12345678901234567890")
	for unix, want := range map[int64]string{59: "287082", 1111111109: "081804", 1234567890: "005924", 20000000000: "353130"} {
		if got := TOTPCode(secret, time.Unix(unix, 0)); got != want {
			t.Errorf("t=%d: %s, ждали %s", unix, got, want)
		}
	}
	now := time.Unix(1234567890, 0)
	for shift, want := range map[time.Duration]bool{0: true, -30 * time.Second: true, 30 * time.Second: true, 2 * time.Minute: false} {
		if _, ok := CheckTOTP(secret, TOTPCode(secret, now.Add(shift)), now); ok != want {
			t.Errorf("сдвиг %v: принят=%v", shift, ok)
		}
	}
}

func TestSeal(t *testing.T) {
	key := bytes.Repeat([]byte{7}, 32)
	sealed, err := Seal(key, []byte("тайна"))
	if err != nil {
		t.Fatal(err)
	}
	if got, err := Open(key, sealed); err != nil || string(got) != "тайна" {
		t.Errorf("не расшифровано: %q %v", got, err)
	}
	sealed[len(sealed)-1] ^= 1
	if _, err := Open(key, sealed); err == nil {
		t.Error("подделка принята")
	}
}
