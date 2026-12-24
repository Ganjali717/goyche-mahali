// Package export выгружает таблицы в CSV, Excel и PDF. Буквы ə ğ ı ö ü ş ç должны читаться везде.
package export

import (
	"embed"
	"encoding/csv"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"

	"github.com/go-pdf/fpdf"
	"github.com/xuri/excelize/v2"
)

// Ysabeau Office, лицензия OFL: тот же шрифт, что на сайте.
//
//go:embed fonts/*.ttf fonts/OFL.txt
var fonts embed.FS

type Table struct {
	Title  string
	Note   string // строка под заголовком: дата, фильтр
	Header []string
	Rows   [][]any // string, int, float64, bool или nil
}

type Format struct {
	Mime  string
	Write func(w io.Writer, t Table) error
}

var Formats = map[string]Format{
	"csv":  {"text/csv; charset=utf-8", writeCSV},
	"xlsx": {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", writeXLSX},
	"pdf":  {"application/pdf", writePDF},
}

func text(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case float64:
		return strings.Replace(fmt.Sprintf("%v", x), ".", ",", 1)
	}
	return fmt.Sprint(v)
}

// safe не даёт Excel принять чужой текст за формулу.
func safe(s string) string {
	if s != "" && strings.ContainsRune("=+-@\t\r", rune(s[0])) {
		return "'" + s
	}
	return s
}

func writeCSV(w io.Writer, t Table) error {
	// метка UTF-8 и точка с запятой: так Excel с азербайджанскими и русскими настройками открывает файл сразу по колонкам
	if _, err := io.WriteString(w, "\ufeff"); err != nil {
		return err
	}
	c := csv.NewWriter(w)
	c.Comma, c.UseCRLF = ';', true
	if err := c.Write(t.Header); err != nil {
		return err
	}
	for _, r := range t.Rows {
		row := make([]string, len(r))
		for i, v := range r {
			row[i] = text(v)
			if _, ok := v.(string); ok {
				row[i] = safe(row[i])
			}
		}
		if err := c.Write(row); err != nil {
			return err
		}
	}
	c.Flush()
	return c.Error()
}

func writeXLSX(w io.Writer, t Table) error {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	const sheet = "Sheet1"
	head, err := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"DDEAF1"}},
		Alignment: &excelize.Alignment{WrapText: true, Vertical: "center"}})
	if err != nil {
		return err
	}
	s, err := f.NewStreamWriter(sheet)
	if err != nil {
		return err
	}
	for i := range t.Header {
		width := float64(max(12, min(60, longest(t, i)+2)))
		if err := s.SetColWidth(i+1, i+1, width); err != nil {
			return err
		}
	}
	if err := s.SetPanes(&excelize.Panes{Freeze: true, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft"}); err != nil {
		return err
	}
	row := make([]any, len(t.Header))
	for i, h := range t.Header {
		row[i] = excelize.Cell{StyleID: head, Value: h}
	}
	if err := s.SetRow("A1", row); err != nil {
		return err
	}
	for i, r := range t.Rows {
		cell, err := excelize.CoordinatesToCellName(1, i+2)
		if err != nil {
			return err
		}
		if err := s.SetRow(cell, r); err != nil { // тип ячейки сохраняется, текст с «=» остаётся текстом
			return err
		}
	}
	if err := s.Flush(); err != nil {
		return err
	}
	return f.Write(w)
}

func longest(t Table, col int) int {
	n := utf8.RuneCountInString(t.Header[col])
	for _, r := range t.Rows {
		n = max(n, utf8.RuneCountInString(text(r[col])))
	}
	return n
}

func writePDF(w io.Writer, t Table) error {
	p := fpdf.New("L", "mm", "A4", "")
	for style, name := range map[string]string{"": "500", "B": "700"} {
		b, err := fonts.ReadFile("fonts/YsabeauOffice-" + name + ".ttf")
		if err != nil {
			return err
		}
		p.AddUTF8FontFromBytes("Y", style, b)
	}
	const margin, line = 12.0, 5.0
	p.SetMargins(margin, margin, margin)
	p.SetAutoPageBreak(false, margin)
	p.AliasNbPages("{n}")
	pageW, pageH := p.GetPageSize()
	widths := columnWidths(t, pageW-2*margin)
	p.SetFooterFunc(func() {
		p.SetY(-margin + 2)
		p.SetFont("Y", "", 9)
		p.CellFormat(0, 4, fmt.Sprintf("%d / {n}", p.PageNo()), "", 0, "R", false, 0, "")
	})
	draw := func(cells []string, style string, fill bool) {
		p.SetFont("Y", style, 10)
		lines, rows := make([][]string, len(cells)), 1
		for i, c := range cells {
			lines[i] = p.SplitText(c, widths[i]-2)
			if len(lines[i]) > 12 { // длинный текст в таблице не нужен целиком, он есть в CSV и Excel
				lines[i] = append(lines[i][:11], "…")
			}
			rows = max(rows, len(lines[i]))
		}
		h := float64(rows)*line + 2
		x, y := margin, p.GetY()
		for i := range cells {
			if fill {
				p.SetFillColor(0xdd, 0xea, 0xf1)
				p.Rect(x, y, widths[i], h, "F")
			}
			for j, l := range lines[i] {
				p.SetXY(x+1, y+1+float64(j)*line)
				p.CellFormat(widths[i]-2, line, l, "", 0, "L", false, 0, "")
			}
			x += widths[i]
		}
		p.SetDrawColor(0xc9, 0xd8, 0xe0)
		p.Line(margin, y+h, pageW-margin, y+h)
		p.SetXY(margin, y+h)
	}
	p.AddPage()
	p.SetTextColor(0x0b, 0x2a, 0x3f)
	p.SetFont("Y", "B", 18)
	p.MultiCell(0, 9, t.Title, "", "L", false)
	p.SetFont("Y", "", 11)
	p.MultiCell(0, 6, t.Note, "", "L", false)
	p.Ln(2)
	draw(t.Header, "B", true)
	for _, r := range t.Rows {
		cells := make([]string, len(r))
		p.SetFont("Y", "", 10)
		rows := 1
		for i, v := range r {
			cells[i] = strings.Join(strings.Fields(text(v)), " ")
			rows = max(rows, min(12, len(p.SplitText(cells[i], widths[i]-2))))
		}
		if p.GetY()+float64(rows)*line+2 > pageH-margin-4 {
			p.AddPage()
			draw(t.Header, "B", true)
		}
		draw(cells, "", false)
	}
	return p.Output(w)
}

// columnWidths делит страницу по длине содержимого, но узкие колонки остаются читаемыми.
func columnWidths(t Table, total float64) []float64 {
	out, sum := make([]float64, len(t.Header)), 0.0
	for i := range t.Header {
		out[i] = float64(max(6, min(40, longest(t, i))))
		sum += out[i]
	}
	for i := range out {
		out[i] *= total / sum
	}
	return out
}
