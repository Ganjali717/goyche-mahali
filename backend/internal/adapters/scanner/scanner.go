// Package scanner проверяет файлы в ClamAV.
package scanner

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"time"
)

var ErrInfected = errors.New("в файле найден вирус")

type Scanner interface {
	// Scan возвращает "clean" или "skipped"; ErrInfected, если найден вирус; другую ошибку, если проверить не удалось.
	Scan(ctx context.Context, r io.Reader) (string, error)
}

// Off: антивируса нет. Годится только для разработки.
type Off struct{}

func (Off) Scan(context.Context, io.Reader) (string, error) { return "skipped", nil }

// Missing: в staging и production без антивируса файлы не принимаются.
type Missing struct{}

func (Missing) Scan(context.Context, io.Reader) (string, error) {
	return "", errors.New("CLAMAV_ADDR не задан")
}

type ClamAV struct{ Addr string }

// Scan передаёт файл командой INSTREAM: куски с длиной впереди, в конце нулевая длина.
func (c ClamAV) Scan(ctx context.Context, r io.Reader) (string, error) {
	d := net.Dialer{Timeout: 5 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", c.Addr)
	if err != nil {
		return "", err
	}
	defer func() { _ = conn.Close() }()
	if err := conn.SetDeadline(time.Now().Add(5 * time.Minute)); err != nil {
		return "", err
	}
	if _, err := conn.Write([]byte("zINSTREAM\x00")); err != nil {
		return "", err
	}
	buf := make([]byte, 4+64<<10)
	for {
		n, err := io.ReadFull(r, buf[4:])
		if n > 0 {
			binary.BigEndian.PutUint32(buf, uint32(n)) // #nosec G115 -- не больше 64 КБ
			if _, werr := conn.Write(buf[:4+n]); werr != nil {
				break // clamd закрыл поток раньше: причина в его ответе
			}
		}
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			if _, err := conn.Write([]byte{0, 0, 0, 0}); err != nil {
				return "", err
			}
			break
		}
		if err != nil {
			return "", err
		}
	}
	reply, err := io.ReadAll(io.LimitReader(conn, 4096))
	if err != nil {
		return "", err
	}
	answer := string(bytes.TrimRight(reply, "\x00\n"))
	switch {
	case strings.HasSuffix(answer, " OK"):
		return "clean", nil
	case strings.HasSuffix(answer, " FOUND"):
		return "", fmt.Errorf("%w: %s", ErrInfected, answer)
	}
	return "", fmt.Errorf("ClamAV: %q", answer)
}
