package app

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

type Population struct {
	Version int               `json:"version"`
	By      string            `json:"by"`
	Rows    []postgres.PopRow `json:"rows"`
}

func (c *Content) Population(ctx context.Context, village int64) (Population, error) {
	e, _ := domain.FindEntity("village")
	if _, err := postgres.GetItem(ctx, c.Store.Pool, e, village, false); err != nil {
		return Population{}, err
	}
	version, by, err := postgres.PopulationVersion(ctx, c.Store.Pool, village, false)
	if err != nil {
		return Population{}, err
	}
	rows, err := postgres.PopulationRows(ctx, c.Store.Pool, village)
	return Population{Version: version, By: by, Rows: rows}, err
}

// SavePopulation записывает таблицу села целиком: в ней видны все годы сразу, и откат возвращает её тоже целиком.
func (c *Content) SavePopulation(ctx context.Context, actor domain.Actor, village int64, version int, rows []postgres.PopRow) (Population, error) {
	return c.population(ctx, actor, village, version, "update", func(pgx.Tx) ([]postgres.PopRow, error) { return rows, nil })
}

func (c *Content) RestorePopulation(ctx context.Context, actor domain.Actor, village, revID int64, version int) (Population, error) {
	return c.population(ctx, actor, village, version, "restore", func(tx pgx.Tx) ([]postgres.PopRow, error) {
		rev, err := postgres.GetRevision(ctx, tx, "population", village, revID)
		if err != nil {
			return nil, err
		}
		var snap struct {
			Rows []postgres.PopRow `json:"rows"`
		}
		return snap.Rows, json.Unmarshal(rev.Snapshot, &snap)
	})
}

func (c *Content) population(ctx context.Context, actor domain.Actor, village int64, version int, action string, load func(tx pgx.Tx) ([]postgres.PopRow, error)) (Population, error) {
	e, _ := domain.FindEntity("village")
	err := c.Store.Tx(ctx, func(tx pgx.Tx) error {
		it, err := postgres.GetItem(ctx, tx, e, village, true)
		if err != nil {
			return err
		}
		if !mayEdit(actor, e, it) {
			return ErrForbidden
		}
		now, by, err := postgres.PopulationVersion(ctx, tx, village, true)
		if err != nil {
			return err
		}
		if now != version {
			return &ConflictError{Version: now, By: by}
		}
		rows, err := load(tx)
		if err != nil {
			return err
		}
		if err := checkRows(rows); err != nil {
			return err
		}
		if err := postgres.ReplacePopulation(ctx, tx, village, rows); err != nil {
			return err
		}
		next, err := postgres.BumpPopulation(ctx, tx, village, action, actor)
		if err != nil {
			return err
		}
		return postgres.Audit(ctx, tx, actor, action, "population", village, it.Title, map[string]any{"version": next, "rows": len(rows)})
	})
	if err != nil {
		return Population{}, explain(err)
	}
	return c.Population(ctx, village)
}

// checkRows: ключ ошибки «3.total» значит «четвёртая строка, колонка total».
func checkRows(rows []postgres.PopRow) error {
	errs := domain.FieldErrors{}
	seen := map[int]bool{}
	for i := range rows {
		r := &rows[i]
		bad := func(field, code string) { errs[fmt.Sprintf("%d.%s", i, field)] = code }
		if r.Year < 1500 || r.Year > 2100 {
			bad("year", "out_of_range")
		} else if seen[r.Year] {
			bad("year", "duplicate_year")
		}
		seen[r.Year] = true
		if r.Total < 0 || r.Total > 10_000_000 {
			bad("total", "out_of_range")
		}
		for name, v := range map[string]*int{"male": r.Male, "female": r.Female, "households": r.Households} {
			if v != nil && (*v < 0 || *v > r.Total) {
				bad(name, "out_of_range")
			}
		}
		if r.Male != nil && r.Female != nil && *r.Male+*r.Female != r.Total {
			bad("total", "sum_mismatch")
		}
		if len(r.Page) > 200 || len(r.Note) > 2000 {
			bad("note", "too_long")
		}
		sources := 0
		if r.SourceID != nil {
			sources = 1
		}
		r.Fact = domain.SettleFact(r.Fact, sources)
	}
	if len(rows) > 500 {
		errs["_"] = "too_long"
	}
	if len(errs) > 0 {
		return errs
	}
	return nil
}
