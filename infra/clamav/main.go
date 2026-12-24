// Посредник перед clamd. Базы антивируса занимают около 1 ГБ памяти, а файлы
// приходят редко, поэтому clamd запускается на первый файл и гаснет после простоя.
// Для приложения это обычный clamd на порту 3310.
package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type config struct {
	listen     string
	socket     string
	clamd      []string
	freshclam  []string
	dbDir      string
	idle       time.Duration
	startLimit time.Duration
	refresh    time.Duration
	needMB     int
	meminfo    string
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if len(os.Args) > 1 && os.Args[1] == "ping" { // проверка здоровья контейнера
		if err := ping("tcp", "127.0.0.1:3310"); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	c := config{
		listen:     ":3310",
		socket:     "/tmp/clamd.sock",
		clamd:      []string{"clamd", "--config-file=/etc/goyce/clamd.conf"},
		freshclam:  []string{"freshclam", "--config-file=/etc/goyce/freshclam.conf", "--stdout"},
		dbDir:      "/var/lib/clamav",
		idle:       duration("IDLE", 3*time.Minute),
		startLimit: duration("START_LIMIT", 2*time.Minute),
		refresh:    duration("REFRESH", 12*time.Hour),
		needMB:     number("NEED_MB", 1100),
		meminfo:    "/proc/meminfo",
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	if err := newServer(c).run(ctx); err != nil {
		slog.Error("остановлен", "err", err)
		os.Exit(1)
	}
}

func duration(name string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(os.Getenv(name)); err == nil && d > 0 {
		return d
	}
	return def
}

func number(name string, def int) int {
	if n, err := strconv.Atoi(os.Getenv(name)); err == nil && n >= 0 {
		return n
	}
	return def
}

type server struct {
	config
	mu     sync.Mutex // держит тот, кто запускает, останавливает clamd или обновляет базы
	proc   *exec.Cmd
	exited chan struct{}

	useMu sync.Mutex
	inUse int
	last  time.Time

	base func() bool // есть ли базы
}

func newServer(c config) *server {
	s := &server{config: c, last: time.Now()}
	s.base = func() bool {
		for _, n := range []string{"main.cvd", "main.cld"} {
			if _, err := os.Stat(c.dbDir + "/" + n); err == nil {
				return true
			}
		}
		return false
	}
	return s
}

func (s *server) run(ctx context.Context) error {
	l, err := net.Listen("tcp", s.listen)
	if err != nil {
		return err
	}
	return s.serve(ctx, l)
}

func (s *server) serve(ctx context.Context, l net.Listener) error {
	slog.Info("слушаю", "addr", l.Addr().String(), "idle", s.idle.String())
	go s.updates(ctx)
	go s.reaper(ctx)
	go func() {
		<-ctx.Done()
		_ = l.Close()
	}()
	var wg sync.WaitGroup
	for {
		conn, err := l.Accept()
		if err != nil {
			if ctx.Err() != nil {
				wg.Wait()
				s.mu.Lock()
				defer s.mu.Unlock()
				s.stop("завершение работы")
				return nil
			}
			return err
		}
		wg.Go(func() { s.handle(ctx, conn) })
	}
}

func (s *server) handle(ctx context.Context, conn net.Conn) {
	defer func() { _ = conn.Close() }()
	_ = conn.SetReadDeadline(time.Now().Add(30 * time.Second))
	r := bufio.NewReader(conn)
	cmd, err := command(r)
	if err != nil {
		return
	}
	_ = conn.SetReadDeadline(time.Time{})
	// На PING отвечаем сами: проверка здоровья не должна будить clamd.
	if cmd == "zPING\x00" || cmd == "nPING\n" {
		_, _ = conn.Write([]byte("PONG" + cmd[len(cmd)-1:]))
		return
	}

	s.enter()
	defer s.leave()
	if err := s.ensure(ctx); err != nil {
		slog.Error("проверить файл нельзя", "err", err)
		// Так отвечает и сам clamd, приложение поймёт это как «проверка не состоялась».
		_, _ = fmt.Fprintf(conn, "%s ERROR\x00", err)
		return
	}
	up, err := net.Dial("unix", s.socket)
	if err != nil {
		slog.Error("clamd не отвечает", "err", err)
		_, _ = conn.Write([]byte("clamd unavailable ERROR\x00"))
		return
	}
	defer func() { _ = up.Close() }()
	go func() {
		_, _ = io.WriteString(up, cmd)
		_, _ = io.Copy(up, r)
		_ = up.(*net.UnixConn).CloseWrite()
	}()
	_, _ = io.Copy(conn, up)
}

// command читает команду вместе с её последним байтом: z…\0 или n…\n.
func command(r *bufio.Reader) (string, error) {
	var b bytes.Buffer
	for b.Len() < 64 {
		c, err := r.ReadByte()
		if err != nil {
			return "", err
		}
		b.WriteByte(c)
		if c == 0 || c == '\n' {
			return b.String(), nil
		}
	}
	return "", errors.New("слишком длинная команда")
}

func (s *server) enter() {
	s.useMu.Lock()
	defer s.useMu.Unlock()
	s.inUse++
}

func (s *server) leave() {
	s.useMu.Lock()
	defer s.useMu.Unlock()
	s.inUse--
	s.last = time.Now()
}

func (s *server) idleFor() time.Duration {
	s.useMu.Lock()
	defer s.useMu.Unlock()
	if s.inUse > 0 {
		return 0
	}
	return time.Since(s.last)
}

func (s *server) alive() bool {
	if s.proc == nil {
		return false
	}
	select {
	case <-s.exited:
		s.proc = nil
		return false
	default:
		return true
	}
}

// ensure возвращается, когда clamd загрузил базы и отвечает.
func (s *server) ensure(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.alive() {
		return nil
	}
	if !s.base() {
		return errors.New("virus database is not downloaded yet")
	}
	if free, err := available(s.meminfo); err != nil {
		return err
	} else if free < s.needMB {
		return fmt.Errorf("not enough memory: %d MB available, %d MB needed", free, s.needMB)
	}
	_ = os.Remove(s.socket)
	cmd := exec.Command(s.clamd[0], s.clamd[1:]...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	start := time.Now()
	if err := cmd.Start(); err != nil {
		return err
	}
	exited := make(chan struct{})
	go func() {
		err := cmd.Wait()
		slog.Info("clamd завершился", "err", fmt.Sprint(err))
		close(exited)
	}()
	s.proc, s.exited = cmd, exited
	limit := time.After(s.startLimit)
	for {
		select {
		case <-exited:
			s.proc = nil
			return errors.New("clamd exited while loading")
		case <-limit:
			s.stop("не успел загрузиться")
			return errors.New("clamd is loading too long")
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
		if ping("unix", s.socket) == nil {
			slog.Info("clamd готов", "за", time.Since(start).Round(100*time.Millisecond).String())
			return nil
		}
	}
}

func (s *server) stop(why string) {
	if !s.alive() {
		return
	}
	slog.Info("останавливаю clamd", "причина", why)
	_ = s.proc.Process.Signal(syscall.SIGTERM)
	select {
	case <-s.exited:
	case <-time.After(10 * time.Second):
		_ = s.proc.Process.Kill()
		<-s.exited
	}
	s.proc = nil
}

func (s *server) reaper(ctx context.Context) {
	t := time.NewTicker(max(s.idle/6, 50*time.Millisecond))
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if s.idleFor() < s.idle || !s.mu.TryLock() {
			continue
		}
		if s.idleFor() >= s.idle { // за это время мог прийти файл
			s.stop("простой")
		}
		s.mu.Unlock()
	}
}

func (s *server) updates(ctx context.Context) {
	for {
		// clamd подхватит новые базы при следующем запуске, перезагружать его не нужно.
		cmd := exec.CommandContext(ctx, s.freshclam[0], s.freshclam[1:]...)
		out, err := cmd.CombinedOutput()
		wait := s.refresh
		if err != nil && ctx.Err() == nil {
			slog.Warn("базы не обновились", "err", err.Error(), "вывод", tail(string(out), 400))
			wait = min(s.refresh, 30*time.Minute)
		} else if err == nil {
			slog.Info("базы проверены")
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

func tail(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) > n {
		s = s[len(s)-n:]
	}
	return strings.ToValidUTF8(s, "")
}

func ping(network, addr string) error {
	conn, err := net.DialTimeout(network, addr, 2*time.Second)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := conn.Write([]byte("zPING\x00")); err != nil {
		return err
	}
	b, err := io.ReadAll(io.LimitReader(conn, 16))
	if err != nil {
		return err
	}
	if string(b) != "PONG\x00" {
		return fmt.Errorf("ответ %q", b)
	}
	return nil
}

// available читает MemAvailable. В контейнере это память всего сервера, она и нужна.
func available(path string) (int, error) {
	b, err := os.ReadFile(path) // #nosec G304 -- путь задан в коде
	if err != nil {
		return 0, err
	}
	for line := range strings.Lines(string(b)) {
		if f := strings.Fields(line); len(f) >= 2 && f[0] == "MemAvailable:" {
			kb, err := strconv.Atoi(f[1])
			return kb / 1024, err
		}
	}
	return 0, errors.New("MemAvailable not found")
}
