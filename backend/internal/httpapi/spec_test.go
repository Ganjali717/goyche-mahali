package httpapi

import (
	"bytes"
	"os"
	"testing"
)

func TestSpecIsUpToDate(t *testing.T) {
	want, err := Spec()
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile("../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Error("backend/api/openapi.yaml отстал от кода: выполните make generate")
	}
}
