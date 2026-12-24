package export

import (
	"bytes"
	"encoding/csv"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
)

const letters = "Əəğı ÖöÜüŞşÇçİ Гёйча"

func sample() Table {
	t := Table{Title: "Kəndlər", Note: "25.12.2026", Header: []string{"Ad", "Əhali", "Qeyd"}}
	for range 60 {
		t.Rows = append(t.Rows, []any{letters, 1234, "=HYPERLINK(\"x\")"})
	}
	return t
}

func TestCSV(t *testing.T) {
	var b bytes.Buffer
	if err := writeCSV(&b, sample()); err != nil {
		t.Fatal(err)
	}
	r := csv.NewReader(strings.NewReader(strings.TrimPrefix(b.String(), "\ufeff")))
	r.Comma = ';'
	rows, err := r.ReadAll()
	if err != nil || len(rows) != 61 || rows[1][0] != letters || rows[1][1] != "1234" || rows[1][2][0] != '\'' {
		t.Errorf("%v %v", rows[1], err)
	}
}

func TestXLSX(t *testing.T) {
	var b bytes.Buffer
	if err := writeXLSX(&b, sample()); err != nil {
		t.Fatal(err)
	}
	f, err := excelize.OpenReader(&b)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	name, _ := f.GetCellValue("Sheet1", "A2")
	kind, _ := f.GetCellType("Sheet1", "B2")
	formula, _ := f.GetCellFormula("Sheet1", "C2")
	if name != letters || kind == excelize.CellTypeInlineString || formula != "" {
		t.Errorf("ячейки: %q, тип числа %v, формула %q", name, kind, formula)
	}
}

func TestPDFKeepsAzerbaijaniLetters(t *testing.T) {
	var b bytes.Buffer
	if err := writePDF(&b, sample()); err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(b.Bytes(), []byte("%PDF-")) {
		t.Fatal("это не PDF")
	}
	tool, err := exec.LookPath("pdftotext")
	if err != nil {
		t.Skip("нет pdftotext: текст внутри PDF не проверен")
	}
	path := filepath.Join(t.TempDir(), "a.pdf")
	if err := os.WriteFile(path, b.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	out, err := exec.CommandContext(t.Context(), tool, "-layout", path, "-").Output()
	if err != nil || strings.Count(string(out), letters) != 60 {
		t.Errorf("в PDF нашлось %d строк из 60 (%v)", strings.Count(string(out), letters), err)
	}
}
