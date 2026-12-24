package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestMain: этот же файл притворяется clamd, когда его запускает посредник.
func TestMain(m *testing.M) {
	if s := os.Getenv("FAKE_CLAMD"); s != "" {
		fakeClamd(s)
		return
	}
	os.Exit(m.Run())
}

func fakeClamd(socket string) {
	f, _ := os.OpenFile(socket+".starts", os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	_, _ = f.WriteString("x")
	_ = f.Close()
	if os.Getenv("FAKE_FAIL") != "" {
		os.Exit(1)
	}
	time.Sleep(300 * time.Millisecond) // «загрузка баз»
	l, err := net.Listen("unix", socket)
	if err != nil {
		panic(err)
	}
	for {
		c, err := l.Accept()
		if err != nil {
			return
		}
		go func() {
			defer func() { _ = c.Close() }()
			r := bufio.NewReader(c)
			cmd, _ := command(r)
			if strings.HasPrefix(cmd, "zPING") {
				_, _ = c.Write([]byte("PONG\x00"))
				return
			}
			b, _ := io.ReadAll(r)
			_, _ = fmt.Fprintf(c, "stream: %s %d OK\x00", strings.Trim(cmd, "z\x00"), len(b))
		}()
	}
}

func start(t *testing.T, change func(*config)) (string, func() int) {
	t.Helper()
	dir := t.TempDir()
	sock := filepath.Join(dir, "s")
	mem := filepath.Join(dir, "meminfo")
	if err := os.WriteFile(mem, []byte("MemTotal: 4000000 kB\nMemAvailable:  2048000 kB\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "main.cvd"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("FAKE_CLAMD", sock)
	c := config{socket: sock, clamd: []string{os.Args[0]}, freshclam: []string{"true"}, dbDir: dir, idle: 600 * time.Millisecond, startLimit: 5 * time.Second, refresh: time.Hour, needMB: 1000, meminfo: mem}
	if change != nil {
		change(&c)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = newServer(c).serve(ctx, l); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	return l.Addr().String(), func() int {
		b, _ := os.ReadFile(sock + ".starts")
		return len(b)
	}
}

func scan(t *testing.T, addr, body string) string {
	t.Helper()
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Error(err)
		return ""
	}
	defer func() { _ = c.Close() }()
	_, _ = io.WriteString(c, "zINSTREAM\x00"+body)
	_ = c.(*net.TCPConn).CloseWrite()
	b, _ := io.ReadAll(c)
	return string(b)
}

func TestOnDemand(t *testing.T) {
	addr, starts := start(t, nil)
	if err := ping("tcp", addr); err != nil {
		t.Fatal(err)
	}
	if starts() != 0 {
		t.Fatal("PING разбудил clamd")
	}
	// Пять файлов сразу: один запуск, все ответы на месте, байты не потеряны.
	var wg sync.WaitGroup
	for i := range 5 {
		wg.Go(func() {
			if got, want := scan(t, addr, strings.Repeat("a", 100_000+i)), fmt.Sprintf("stream: INSTREAM %d OK\x00", 100_000+i); got != want {
				t.Errorf("%q, ожидалось %q", got, want)
			}
		})
	}
	wg.Wait()
	if starts() != 1 {
		t.Fatalf("запусков %d, нужен один", starts())
	}
	time.Sleep(1200 * time.Millisecond) // простой: clamd гаснет
	if got := scan(t, addr, "b"); got != "stream: INSTREAM 1 OK\x00" {
		t.Fatalf("после простоя: %q", got)
	}
	if starts() != 2 {
		t.Fatalf("запусков %d: после простоя clamd должен был погаснуть и подняться снова", starts())
	}
}

func TestBusyIsNotStopped(t *testing.T) {
	addr, starts := start(t, nil)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = c.Close() }()
	_, _ = io.WriteString(c, "zINSTREAM\x00aa")
	time.Sleep(1500 * time.Millisecond) // дольше простоя, но файл ещё передаётся
	_, _ = io.WriteString(c, "bb")
	_ = c.(*net.TCPConn).CloseWrite()
	b, _ := io.ReadAll(c)
	if string(b) != "stream: INSTREAM 4 OK\x00" || starts() != 1 {
		t.Fatalf("%q, запусков %d", b, starts())
	}
}

func TestRefusals(t *testing.T) {
	for name, tc := range map[string]struct {
		change func(*config)
		env    string
		want   string
		starts int
	}{
		"мало памяти":   {func(c *config) { c.needMB = 9000 }, "", "not enough memory", 0},
		"нет баз":       {func(c *config) { c.dbDir = "/nonexistent" }, "", "database", 0},
		"clamd упал":    {nil, "1", "exited", 1},
		"долго грузит":  {func(c *config) { c.startLimit = 100 * time.Millisecond }, "", "too long", 1},
		"нет программы": {func(c *config) { c.clamd = []string{"/nonexistent"} }, "", "no such file", 0},
	} {
		t.Run(name, func(t *testing.T) {
			if tc.env != "" {
				t.Setenv("FAKE_FAIL", tc.env)
			}
			addr, starts := start(t, tc.change)
			got := scan(t, addr, "x")
			if !strings.Contains(got, tc.want) || !strings.HasSuffix(got, " ERROR\x00") {
				t.Errorf("%q", got)
			}
			if starts() != tc.starts {
				t.Errorf("запусков %d", starts())
			}
		})
	}
}
