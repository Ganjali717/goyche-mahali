// Package importer загружает data/goyce-db.json. Повторный запуск безопасен: правки редакторов не затираются.
package importer

import (
	"encoding/json"
	"fmt"
	"io"
	"strconv"
)

type rayonIn struct {
	Slug string `json:"slug"`
	Name string `json:"name_az"`
}

type popIn struct {
	Year  int `json:"year"`
	Total int `json:"total"`
}

type villageIn struct {
	Wikidata  string   `json:"wikidata"`
	Name      string   `json:"name_az"`
	Current   string   `json:"name_current"`
	Aliases   []string `json:"aliases"`
	Lon       float64  `json:"lon"`
	Lat       float64  `json:"lat"`
	Rayon     string   `json:"rayon"`
	Elevation int      `json:"elevation_m"`
	Lake      float64  `json:"lake_distance_km"`
	Pop       []popIn  `json:"population"`
	Wikipedia string   `json:"wikipedia_az"`
}

type personIn struct {
	Wikidata     string `json:"wikidata"`
	Name         string `json:"name_az"`
	Born         year   `json:"born"`
	Died         year   `json:"died"`
	Living       bool   `json:"living"`
	DeathUnknown bool   `json:"death_unknown"`
	Occupation   string `json:"occupation"`
	Village      string `json:"village"`
}

type nodeIn struct {
	Name     string   `json:"n"`
	Born     year     `json:"b"`
	Died     year     `json:"d"`
	Village  string   `json:"v"`
	Children []nodeIn `json:"c"`
}

type treeIn struct {
	Village string `json:"village"`
	Root    nodeIn `json:"root"`
}

type file struct {
	Rayons   []rayonIn   `json:"rayons"`
	Villages []villageIn `json:"villages"`
	People   []personIn  `json:"people"`
	Trees    []treeIn    `json:"family_trees"`
}

// year: в файле годы записаны строкой, пустой строкой или null.
type year int

func (y *year) UnmarshalJSON(b []byte) error {
	var s *string
	if err := json.Unmarshal(b, &s); err != nil {
		return fmt.Errorf("год %s: %w", b, err)
	}
	if s == nil || *s == "" {
		*y = 0
		return nil
	}
	n, err := strconv.Atoi(*s)
	if err != nil {
		return fmt.Errorf("год %q не число", *s)
	}
	*y = year(n)
	return nil
}

// value отдаёт nil вместо неизвестного года.
func (y year) value() any {
	if y == 0 {
		return nil
	}
	return float64(y)
}

func read(r io.Reader) (file, error) {
	var f file
	if err := json.NewDecoder(r).Decode(&f); err != nil {
		return f, fmt.Errorf("файл импорта: %w", err)
	}
	return f, nil
}
