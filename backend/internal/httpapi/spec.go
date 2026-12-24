package httpapi

import (
	"encoding/json"
	"fmt"
	"reflect"
	"regexp"
	"strings"
	"time"

	"go.yaml.in/yaml/v3"
)

type obj = map[string]any

type specBuilder struct{ schemas obj }

var pathParam = regexp.MustCompile(`\{(\w+)\}`)

// Spec строит openapi.yaml из таблицы маршрутов и типов Go, поэтому описание не расходится с кодом.
func Spec() ([]byte, error) {
	b := &specBuilder{schemas: obj{}}
	paths := obj{}
	for _, r := range (&Server{}).routes() {
		op := obj{"summary": r.Summary, "responses": obj{"200": b.response(r.Out), "default": b.response(errorBody{})}}
		if r.Perm != "" || r.Stage == stagePasswd {
			op["security"] = []any{obj{"session": []any{}}}
		}
		if r.Perm != "" {
			op["x-permission"] = string(r.Perm)
		}
		params := []any{}
		for _, m := range pathParam.FindAllStringSubmatch(r.Path, -1) {
			params = append(params, obj{"name": m[1], "in": "path", "required": true, "schema": obj{"type": "string"}})
		}
		for _, q := range r.Query {
			params = append(params, obj{"name": q, "in": "query", "schema": obj{"type": "string"}})
		}
		if len(params) > 0 {
			op["parameters"] = params
		}
		if r.In != nil {
			op["requestBody"] = obj{"required": true, "content": obj{"application/json": obj{"schema": b.schema(reflect.TypeOf(r.In))}}}
		}
		if paths[r.Path] == nil {
			paths[r.Path] = obj{}
		}
		paths[r.Path].(obj)[strings.ToLower(r.Method)] = op
	}
	doc := obj{
		"openapi": "3.1.0",
		"info":    obj{"title": "Göyçə Mahalı API", "version": "1", "description": "Файл создаёт make generate. Руками не править."},
		"paths":   paths,
		"components": obj{
			"schemas":         b.schemas,
			"securitySchemes": obj{"session": obj{"type": "apiKey", "in": "cookie", "name": sessionCookie}},
		},
	}
	return yaml.Marshal(doc)
}

func (b *specBuilder) response(v any) obj {
	if v == nil {
		return obj{"description": "Готово"}
	}
	return obj{"description": "Готово", "content": obj{"application/json": obj{"schema": b.schema(reflect.TypeOf(v))}}}
}

func (b *specBuilder) schema(t reflect.Type) obj {
	switch t {
	case reflect.TypeFor[time.Time]():
		return obj{"type": "string", "format": "date-time"}
	case reflect.TypeFor[json.RawMessage]():
		return obj{}
	}
	switch t.Kind() {
	case reflect.Pointer:
		return obj{"anyOf": []any{b.schema(t.Elem()), obj{"type": "null"}}}
	case reflect.Slice:
		return obj{"type": "array", "items": b.schema(t.Elem())}
	case reflect.Map:
		return obj{"type": "object", "additionalProperties": b.schema(t.Elem())}
	case reflect.String:
		return obj{"type": "string"}
	case reflect.Bool:
		return obj{"type": "boolean"}
	case reflect.Int, reflect.Int64, reflect.Int32:
		return obj{"type": "integer"}
	case reflect.Float64:
		return obj{"type": "number"}
	case reflect.Interface:
		return obj{}
	case reflect.Struct:
		if t.Name() == "" {
			return b.object(t)
		}
		name := typeName(t)
		if b.schemas[name] == nil {
			b.schemas[name] = obj{} // защита от рекурсии
			b.schemas[name] = b.object(t)
		}
		return obj{"$ref": "#/components/schemas/" + name}
	}
	panic(fmt.Sprintf("openapi: тип %v не поддержан", t))
}

// typeName: у одинаковых имён из разных пакетов добавляем пакет.
func typeName(t reflect.Type) string {
	name := strings.ToUpper(t.Name()[:1]) + t.Name()[1:]
	pkg := t.PkgPath()[strings.LastIndex(t.PkgPath(), "/")+1:]
	if pkg == "public" || pkg == "httpapi" {
		return name
	}
	return "Cms" + name
}

func (b *specBuilder) object(t reflect.Type) obj {
	props, required := obj{}, []any{}
	var add func(t reflect.Type)
	add = func(t reflect.Type) {
		for i := range t.NumField() {
			f := t.Field(i)
			if f.Anonymous {
				add(f.Type)
				continue
			}
			tag, opts, _ := strings.Cut(f.Tag.Get("json"), ",")
			if tag == "-" || !f.IsExported() {
				continue
			}
			if tag == "" {
				tag = f.Name
			}
			props[tag] = b.schema(f.Type)
			if !strings.Contains(opts, "omitempty") {
				required = append(required, tag)
			}
		}
	}
	add(t)
	return obj{"type": "object", "properties": props, "required": required}
}
