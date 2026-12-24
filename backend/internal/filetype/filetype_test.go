package filetype

import (
	"bytes"
	"math/rand/v2"
	"testing"
)

// mp3 собирает n кадров MPEG-1 Layer III, 128 кбит/с, 44100 Гц: 417 байтов в кадре.
func mp3(n int) []byte {
	frame := append([]byte{0xff, 0xfb, 0x90, 0x00}, make([]byte, 413)...)
	return bytes.Repeat(frame, n)
}

func TestDetect(t *testing.T) {
	junk := make([]byte, 3000)
	r := rand.New(rand.NewPCG(1, 2)) // #nosec G404
	for i := range junk {
		junk[i] = byte(r.UintN(256))
	}
	id3 := append([]byte{'I', 'D', '3', 4, 0, 0, 0, 0, 1, 0}, make([]byte, 128)...)
	for name, c := range map[string]struct {
		in   []byte
		mime string
	}{
		"mp3":                 {mp3(4), "audio/mpeg"},
		"mp3 после мусора":    {append(bytes.Clone(junk), mp3(4)...), "audio/mpeg"},
		"mp3 с ID3":           {append(id3, mp3(4)...), "audio/mpeg"},
		"mp3 с ID3 и мусором": {append(append(bytes.Clone(id3), junk...), mp3(4)...), "audio/mpeg"},
		"случайные байты":     {junk, ""},
		"jpeg":                {[]byte("\xff\xd8\xff\xe0...."), "image/jpeg"},
		"pdf":                 {[]byte("\n%PDF-1.7"), "application/pdf"},
		"html":                {[]byte("<html><script>alert(1)</script>"), ""},
		"svg":                 {[]byte("<svg xmlns='http://www.w3.org/2000/svg'/>"), ""},
		"программа":           {[]byte("MZ\x90\x00"), ""},
		"mp4":                 {[]byte("\x00\x00\x00\x20ftypisom"), ""},
		"пусто":               {nil, ""},
	} {
		got, ok := Detect(c.in)
		if got.Mime != c.mime || ok != (c.mime != "") {
			t.Errorf("%s: %q, ждали %q", name, got.Mime, c.mime)
		}
	}
}
