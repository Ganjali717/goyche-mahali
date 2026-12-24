package filetype

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/jpeg"
	_ "image/png" // декодер
	"io"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp" // декодер
)

var ErrTooManyPixels = errors.New("изображение слишком большое")

// maxPixels: снимок в 60 мегапикселей занимает в памяти около 90 МБ (JPEG), больше сервер на 4 ГБ не потянет.
const maxPixels = 60_000_000

type Resized struct {
	Name          string
	Width, Height int
	JPEG          []byte
}

// Resize готовит уменьшенные копии. Копии перекодированы, поэтому в них нет EXIF: места съёмки и данных телефона.
func Resize(r io.ReadSeeker) (w, h int, out []Resized, err error) {
	cfg, _, err := image.DecodeConfig(r)
	if err != nil {
		return 0, 0, nil, err
	}
	if cfg.Width*cfg.Height > maxPixels {
		return 0, 0, nil, ErrTooManyPixels
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return 0, 0, nil, err
	}
	head := make([]byte, HeadSize)
	n, err := io.ReadFull(r, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		return 0, 0, nil, err
	}
	turn := orientation(head[:n])
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return 0, 0, nil, err
	}
	src, _, err := image.Decode(r)
	if err != nil {
		return 0, 0, nil, err
	}
	w, h = cfg.Width, cfg.Height
	if turn >= 5 {
		w, h = h, w
	}
	for _, v := range []struct {
		name string
		side int
	}{{"w2000", 2000}, {"w1200", 1200}, {"w480", 480}} {
		b := src.Bounds()
		scale := min(1, float64(v.side)/float64(max(b.Dx(), b.Dy())))
		dst := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(b.Dx())*scale)), max(1, int(float64(b.Dy())*scale))))
		draw.Draw(dst, dst.Bounds(), image.White, image.Point{}, draw.Src) // прозрачное становится белым
		draw.CatmullRom.Scale(dst, dst.Bounds(), src, b, draw.Over, nil)
		src = dst // следующую копию считаем из уже уменьшенной: быстрее и без потери качества на глаз
		up := rotate(dst, turn)
		var buf bytes.Buffer
		if err := jpeg.Encode(&buf, up, &jpeg.Options{Quality: 82}); err != nil {
			return 0, 0, nil, err
		}
		out = append(out, Resized{v.name, up.Bounds().Dx(), up.Bounds().Dy(), buf.Bytes()})
	}
	return w, h, out, nil
}

// rotate ставит снимок с телефона прямо. Числа 1–8 из спецификации EXIF.
func rotate(src *image.RGBA, turn int) *image.RGBA {
	if turn <= 1 || turn > 8 {
		return src
	}
	w, h := src.Bounds().Dx(), src.Bounds().Dy()
	dw, dh := w, h
	if turn >= 5 {
		dw, dh = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := range h {
		for x := range w {
			dx, dy := x, y
			switch turn {
			case 2:
				dx = w - 1 - x
			case 3:
				dx, dy = w-1-x, h-1-y
			case 4:
				dy = h - 1 - y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = h-1-y, x
			case 7:
				dx, dy = h-1-y, w-1-x
			case 8:
				dx, dy = y, w-1-x
			}
			copy(dst.Pix[dst.PixOffset(dx, dy):][:4], src.Pix[src.PixOffset(x, y):][:4])
		}
	}
	return dst
}

// orientation читает поворот из EXIF файла JPEG. Любая странность в файле значит «без поворота».
func orientation(b []byte) int {
	if len(b) < 4 || b[0] != 0xff || b[1] != 0xd8 {
		return 1
	}
	for i := 2; i+4 <= len(b) && b[i] == 0xff; {
		size := int(binary.BigEndian.Uint16(b[i+2:]))
		end := i + 2 + size
		if b[i+1] == 0xda || size < 2 || end > len(b) {
			return 1
		}
		if b[i+1] == 0xe1 && size > 16 && string(b[i+4:i+10]) == "Exif\x00\x00" {
			return tiffOrientation(b[i+10 : end])
		}
		i = end
	}
	return 1
}

func tiffOrientation(t []byte) int {
	if len(t) < 8 {
		return 1
	}
	var order binary.ByteOrder = binary.LittleEndian
	if t[0] == 'M' {
		order = binary.BigEndian
	}
	off := int(order.Uint32(t[4:]))
	if off < 8 || off+2 > len(t) {
		return 1
	}
	for i := range int(order.Uint16(t[off:])) {
		e := off + 2 + i*12
		if e+12 > len(t) {
			return 1
		}
		if order.Uint16(t[e:]) == 0x0112 {
			return int(order.Uint16(t[e+8:]))
		}
	}
	return 1
}
