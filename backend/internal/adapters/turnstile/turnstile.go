// Package turnstile проверяет, что форму отправил человек.
package turnstile

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Checker interface {
	Human(ctx context.Context, token, ip string) (bool, error)
}

// Off пропускает всех: ключ не задан.
type Off struct{}

func (Off) Human(context.Context, string, string) (bool, error) { return true, nil }

type Turnstile struct {
	Secret string
	URL    string // пусто: сервер Cloudflare
}

func (t Turnstile) Human(ctx context.Context, token, ip string) (bool, error) {
	if token == "" {
		return false, nil
	}
	address := t.URL
	if address == "" {
		address = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	form := url.Values{"secret": {t.Secret}, "response": {token}, "remoteip": {ip}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address, strings.NewReader(form.Encode()))
	if err != nil {
		return false, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return false, err
	}
	defer func() { _ = res.Body.Close() }()
	var out struct {
		Success bool `json:"success"`
	}
	if res.StatusCode != http.StatusOK {
		return false, fmt.Errorf("turnstile: %s", res.Status)
	}
	err = json.NewDecoder(res.Body).Decode(&out)
	return out.Success, err
}
