// apispec печатает openapi.yaml. Вызывается из make generate.
package main

import (
	"fmt"
	"os"

	"github.com/Ganjali717/goyche-mahali/backend/internal/httpapi"
)

func main() {
	b, err := httpapi.Spec()
	if err == nil {
		_, err = os.Stdout.Write(b)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
