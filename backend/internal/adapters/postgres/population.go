package postgres

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

type PopRow struct {
	Year       int         `json:"year"`
	Total      int         `json:"total"`
	Male       *int        `json:"male"`
	Female     *int        `json:"female"`
	Households *int        `json:"households"`
	SourceID   *int64      `json:"source_id"`
	Source     string      `json:"source_title,omitempty"`
	Page       string      `json:"page"`
	Note       string      `json:"note"`
	Fact       domain.Fact `json:"fact"`
	Imported   bool        `json:"imported"`
}

func PopulationRows(ctx context.Context, q Q, village int64) ([]PopRow, error) {
	rows, err := q.Query(ctx, `SELECT p.year, p.total, p.male, p.female, p.households, p.source_id, coalesce(s.title, ''), p.page, p.note, p.fact_status::text, p.imported
		FROM population p LEFT JOIN source s ON s.id = p.source_id WHERE p.village_id = $1 ORDER BY p.year`, village)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[PopRow])
	if out == nil {
		out = []PopRow{}
	}
	return out, err
}

// PopulationVersion читает версию таблицы села. Нет записи: версия 0. lock держит строку.
func PopulationVersion(ctx context.Context, q Q, village int64, lock bool) (int, string, error) {
	sql := "SELECT version, coalesce((SELECT name FROM app_user u WHERE u.id = s.updated_by), '') FROM population_set s WHERE village_id = $1"
	if lock {
		sql += " FOR UPDATE OF s"
	}
	var v int
	var by string
	err := q.QueryRow(ctx, sql, village).Scan(&v, &by)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, "", nil
	}
	return v, by, err
}

func ReplacePopulation(ctx context.Context, q Q, village int64, list []PopRow) error {
	if _, err := q.Exec(ctx, "DELETE FROM population WHERE village_id = $1", village); err != nil {
		return err
	}
	for _, r := range list {
		if _, err := q.Exec(ctx, `INSERT INTO population (village_id, year, total, male, female, households, source_id, page, note, fact_status, imported)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::fact_status, $11)`,
			village, r.Year, r.Total, r.Male, r.Female, r.Households, r.SourceID, r.Page, r.Note, string(r.Fact), r.Imported); err != nil {
			return err
		}
	}
	return nil
}

// BumpPopulation поднимает версию таблицы и сохраняет её целиком в историю.
func BumpPopulation(ctx context.Context, q Q, village int64, action string, actor domain.Actor) (int, error) {
	var version int
	if err := q.QueryRow(ctx, `INSERT INTO population_set (village_id, updated_by) VALUES ($1, $2)
		ON CONFLICT (village_id) DO UPDATE SET version = population_set.version + 1, updated_by = excluded.updated_by, updated_at = now() RETURNING version`,
		village, nullID(actor.ID)).Scan(&version); err != nil {
		return 0, err
	}
	rows, err := PopulationRows(ctx, q, village)
	if err != nil {
		return 0, err
	}
	return version, SaveRevision(ctx, q, "population", village, version, action, map[string]any{"rows": rows}, actor)
}
