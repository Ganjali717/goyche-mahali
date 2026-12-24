package filetype

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"testing"
)

// photo: снимок 600×400, левая половина красная; в EXIF записан поворот и «координаты».
func photo(t *testing.T, turn byte) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 600, 400))
	for y := range 400 {
		for x := range 600 {
			c := color.RGBA{0, 0, 255, 255}
			if x < 300 {
				c = color.RGBA{255, 0, 0, 255}
			}
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	exif := append([]byte("Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00"), turn, 0, 0, 0, 0, 0, 0)
	exif = append(exif, "GPS-SECRET"...)
	out := append([]byte{0xff, 0xd8, 0xff, 0xe1, 0, byte(len(exif) + 2)}, exif...)
	return append(out, buf.Bytes()[2:]...)
}

func TestResizeTurnsAndStripsMetadata(t *testing.T) {
	src := photo(t, 6) // телефон держали боком: снимок надо повернуть по часовой стрелке
	w, h, list, err := Resize(bytes.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	if w != 400 || h != 600 || len(list) != 3 {
		t.Fatalf("%d×%d, копий %d", w, h, len(list))
	}
	small := list[2]
	if small.Name != "w480" || small.Width != 320 || small.Height != 480 {
		t.Errorf("маленькая копия %+v", small.Name)
	}
	img, err := jpeg.Decode(bytes.NewReader(small.JPEG))
	if err != nil {
		t.Fatal(err)
	}
	if r, _, b, _ := img.At(160, 20).RGBA(); r < b {
		t.Error("красная половина должна оказаться сверху")
	}
	if bytes.Contains(small.JPEG, []byte("GPS-SECRET")) || bytes.Contains(small.JPEG, []byte("Exif")) {
		t.Error("в копии остались данные EXIF")
	}
}

func TestResizeRejectsGarbage(t *testing.T) {
	if _, _, _, err := Resize(bytes.NewReader([]byte("\xff\xd8\xff мусор"))); err == nil {
		t.Error("мусор принят за снимок")
	}
	for i := range 300 { // обрезанный EXIF не должен ронять сервер
		orientation(photo(t, 6)[:i])
	}
}
