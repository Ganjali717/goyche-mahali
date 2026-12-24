package scanner

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
)

// clamd: подставной сервер, который разбирает INSTREAM по протоколу.
func clamd(t *testing.T) string {
	t.Helper()
	l, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { _ = c.Close() }()
				head := make([]byte, 10)
				if _, err := io.ReadFull(c, head); err != nil || string(head) != "zINSTREAM\x00" {
					return
				}
				var all bytes.Buffer
				for {
					var n uint32
					if binary.Read(c, binary.BigEndian, &n) != nil {
						return
					}
					if n == 0 {
						break
					}
					if _, err := io.CopyN(&all, c, int64(n)); err != nil {
						return
					}
				}
				reply := "stream: OK\x00"
				if strings.Contains(all.String(), "VIRUS") {
					reply = "stream: Test.Signature FOUND\x00"
				}
				_, _ = c.Write([]byte(reply))
			}()
		}
	}()
	return l.Addr().String()
}

func TestClamAV(t *testing.T) {
	c := ClamAV{Addr: clamd(t)}
	for name, body := range map[string]string{"маленький": "ok", "пустой": "", "ровно один кусок": strings.Repeat("a", 64<<10), "большой": strings.Repeat("a", 200_000)} {
		if got, err := c.Scan(t.Context(), strings.NewReader(body)); err != nil || got != "clean" {
			t.Errorf("%s файл: %q %v", name, got, err)
		}
	}
	if _, err := c.Scan(t.Context(), strings.NewReader(strings.Repeat("a", 100_000)+"VIRUS")); !errors.Is(err, ErrInfected) {
		t.Errorf("вирус пропущен: %v", err)
	}
	if _, err := (ClamAV{Addr: "127.0.0.1:1"}).Scan(t.Context(), strings.NewReader("x")); err == nil || errors.Is(err, ErrInfected) {
		t.Errorf("недоступный антивирус: %v", err)
	}
}
