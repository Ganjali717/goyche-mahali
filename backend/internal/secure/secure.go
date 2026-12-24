// Package secure: пароли, одноразовые коды и токены.
package secure

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" // #nosec G505 -- RFC 6238 и приложения-аутентификаторы требуют SHA-1
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// Параметры argon2id из рекомендаций OWASP: на сервере с 4 ГБ один вход занимает 19 МБ.
const (
	argonMemory = 19 * 1024
	argonTime   = 2
)

func HashPassword(password string) string {
	salt := random(16)
	sum := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, 1, 32)
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=1$%s$%s", argonMemory, argonTime, b64.EncodeToString(salt), b64.EncodeToString(sum))
}

var b64 = base64.RawStdEncoding

// noPassword сравнивается с введённым паролем, когда такого пользователя нет:
// время ответа не должно выдавать, какие адреса зарегистрированы.
var noPassword = HashPassword(string(random(16)))

func CheckPassword(hash, password string) bool {
	known := hash != ""
	if !known {
		hash = noPassword
	}
	var m, t uint32
	parts := strings.Split(hash, "$")
	if len(parts) != 6 {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=1", &m, &t); err != nil {
		return false
	}
	salt, err1 := b64.DecodeString(parts[4])
	want, err2 := b64.DecodeString(parts[5])
	if err1 != nil || err2 != nil {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, t, m, 1, 32)
	return subtle.ConstantTimeCompare(got, want) == 1 && known
}

// PasswordProblem возвращает код ошибки или пустую строку. Длина важнее набора символов.
func PasswordProblem(password, email string) string {
	switch n := utf8.RuneCountInString(password); {
	case n < 12:
		return "password_short"
	case n > 200:
		return "too_long"
	}
	seen := map[rune]bool{}
	for _, r := range password {
		seen[unicode.ToLower(r)] = true
	}
	name, _, _ := strings.Cut(strings.ToLower(email), "@")
	if len(seen) < 5 || (len(name) > 3 && strings.Contains(strings.ToLower(password), name)) {
		return "password_weak"
	}
	return ""
}

func random(n int) []byte {
	b := make([]byte, n)
	_, _ = rand.Read(b) // в Go 1.24+ не возвращает ошибку
	return b
}

// Token: случайная строка для cookie, приглашения или CSRF.
func Token() string { return base64.RawURLEncoding.EncodeToString(random(32)) }

// Digest: в базе лежат только отпечатки токенов, украденная копия базы не даёт войти.
func Digest(key []byte, purpose, token string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(purpose + "\x00" + token))
	return m.Sum(nil)
}

func Seal(key, plain []byte) ([]byte, error) {
	g, err := gcm(key)
	if err != nil {
		return nil, err
	}
	nonce := random(g.NonceSize())
	return g.Seal(nonce, nonce, plain, nil), nil
}

func Open(key, sealed []byte) ([]byte, error) {
	g, err := gcm(key)
	if err != nil {
		return nil, err
	}
	if len(sealed) < g.NonceSize() {
		return nil, errors.New("шифротекст повреждён")
	}
	return g.Open(nil, sealed[:g.NonceSize()], sealed[g.NonceSize():], nil)
}

func gcm(key []byte) (cipher.AEAD, error) {
	c, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(c)
}

const step = 30

func NewTOTPSecret() []byte { return random(20) }

func TOTPText(secret []byte) string {
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(secret)
}

func TOTPURL(secret []byte, email string) string {
	const issuer = "Göyçə"
	return "otpauth://totp/" + url.PathEscape(issuer+":"+email) + "?" + url.Values{"secret": {TOTPText(secret)}, "issuer": {issuer}}.Encode()
}

func totpAt(secret []byte, counter int64) string {
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(counter)) // #nosec G115 -- счётчик времени положительный
	m := hmac.New(sha1.New, secret)
	m.Write(msg[:])
	sum := m.Sum(nil)
	off := sum[19] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(sum[off:off+4])&0x7fffffff)%1_000_000)
}

// CheckTOTP допускает расхождение часов на один шаг и возвращает принятый шаг: дважды его использовать нельзя.
func CheckTOTP(secret []byte, code string, now time.Time) (int64, bool) {
	code = strings.Join(strings.Fields(code), "")
	t := now.Unix() / step
	for _, c := range []int64{t, t - 1, t + 1} {
		if subtle.ConstantTimeCompare([]byte(totpAt(secret, c)), []byte(code)) == 1 {
			return c, true
		}
	}
	return 0, false
}

// TOTPCode нужен тестам и стенду разработки.
func TOTPCode(secret []byte, now time.Time) string { return totpAt(secret, now.Unix()/step) }

// RecoveryCode: запасной код вида abcd-efgh-jkmn, без похожих букв и цифр.
func RecoveryCode() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789"
	var b strings.Builder
	for i, r := range random(12) {
		if i > 0 && i%4 == 0 {
			b.WriteByte('-')
		}
		b.WriteByte(letters[int(r)%len(letters)])
	}
	return b.String()
}

func NormalRecoveryCode(s string) string {
	return strings.Join(strings.Fields(strings.ToLower(s)), "")
}
