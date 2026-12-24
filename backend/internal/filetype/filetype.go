// Package filetype узнаёт файл по содержимому. Имени и заголовку браузера верить нельзя.
package filetype

import (
	"bytes"
	"encoding/binary"
)

type Type struct{ Kind, Mime, Ext string }

// HeadSize: столько байтов с начала файла нужно Detect.
const HeadSize = 256 << 10

func Detect(head []byte) (Type, bool) {
	has := func(off int, s string) bool { return len(head) >= off+len(s) && string(head[off:off+len(s)]) == s }
	switch {
	case has(0, "\xff\xd8\xff"):
		return Type{"photo", "image/jpeg", "jpg"}, true
	case has(0, "\x89PNG\r\n\x1a\n"):
		return Type{"photo", "image/png", "png"}, true
	case has(0, "RIFF") && has(8, "WEBP"):
		return Type{"photo", "image/webp", "webp"}, true
	case has(0, "RIFF") && has(8, "WAVE"):
		return Type{"audio", "audio/wav", "wav"}, true
	case has(0, "OggS"):
		return Type{"audio", "audio/ogg", "ogg"}, true
	case has(0, "fLaC"):
		return Type{"audio", "audio/flac", "flac"}, true
	case has(4, "ftypM4A"), has(4, "ftypM4B"):
		return Type{"audio", "audio/mp4", "m4a"}, true
	case bytes.Contains(head[:min(len(head), 1024)], []byte("%PDF-")):
		return Type{"document", "application/pdf", "pdf"}, true
	case isMP3(head):
		return Type{"audio", "audio/mpeg", "mp3"}, true
	}
	return Type{}, false
}

// isMP3 ищет кадр MPEG, даже если перед ним лежит мусор или метка ID3.
// Одного совпадения мало: следующий кадр должен начинаться ровно там, где кончается этот.
func isMP3(b []byte) bool {
	start := 0
	if len(b) >= 10 && string(b[:3]) == "ID3" {
		start = 10 + int(b[6]&0x7f)<<21 + int(b[7]&0x7f)<<14 + int(b[8]&0x7f)<<7 + int(b[9]&0x7f)
		if start >= len(b) {
			return true // метка длиннее прочитанного: обложка внутри ID3 бывает большой
		}
	}
	for i := start; i+4 <= len(b) && i < start+64<<10; i++ {
		n := frameSize(b[i:])
		if n == 0 {
			continue
		}
		if m := i + n; m+4 <= len(b) && frameSize(b[m:]) > 0 {
			if k := m + frameSize(b[m:]); k+4 > len(b) || frameSize(b[k:]) > 0 {
				return true
			}
		}
	}
	return false
}

var (
	bitrates1 = [16]int{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0}
	bitrates2 = [16]int{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0}
	rates     = [4][3]int{{11025, 12000, 8000}, {}, {22050, 24000, 16000}, {44100, 48000, 32000}}
)

// frameSize возвращает длину кадра MPEG Layer III или 0, если это не заголовок кадра.
func frameSize(b []byte) int {
	if len(b) < 4 {
		return 0
	}
	h := binary.BigEndian.Uint32(b)
	version, layer, bitrate, rate, pad := h>>19&3, h>>17&3, h>>12&15, h>>10&3, int(h>>9&1)
	if h>>21 != 0x7ff || version == 1 || layer != 1 || rate == 3 {
		return 0
	}
	kbps, samples := bitrates2[bitrate], 72
	if version == 3 {
		kbps, samples = bitrates1[bitrate], 144
	}
	if kbps == 0 {
		return 0
	}
	return samples*kbps*1000/rates[version][rate] + pad
}
