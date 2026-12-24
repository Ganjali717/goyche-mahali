package app

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

type TreePerson struct {
	ID      int64         `json:"id"`
	Name    string        `json:"name"`
	Born    *int          `json:"born_year"`
	Died    *int          `json:"died_year"`
	Living  string        `json:"living"`
	Gender  string        `json:"gender"`
	Village string        `json:"village"`
	Status  domain.Status `json:"status"`
	Fact    domain.Fact   `json:"fact"`
}

type TreeLink struct {
	ID      int64         `json:"id"`
	Kind    string        `json:"kind"`
	A       int64         `json:"a"`
	B       int64         `json:"b"`
	Version int           `json:"version"`
	Status  domain.Status `json:"status"`
	Fact    domain.Fact   `json:"fact"`
	Sources int           `json:"sources"`
}

type Tree struct {
	Persons []TreePerson `json:"persons"`
	Links   []TreeLink   `json:"links"`
	Cut     bool         `json:"cut"` // показано не всё: родня слишком велика
}

const treeLimit = 600

// Tree собирает всех, кто связан с человеком или родом, на любом расстоянии.
func (c *Content) Tree(ctx context.Context, person, family int64) (Tree, error) {
	out := Tree{Persons: []TreePerson{}, Links: []TreeLink{}}
	rows, err := c.Store.Pool.Query(ctx, `WITH RECURSIVE near(id) AS (
			SELECT p.id FROM person p WHERE p.status <> 'archived' AND (p.id = $1 OR ($2 > 0 AND (p.family_id = $2 OR p.id = (SELECT root_person_id FROM family WHERE id = $2))))
			UNION
			SELECT CASE WHEN k.person_a = near.id THEN k.person_b ELSE k.person_a END FROM kinship k JOIN near ON near.id IN (k.person_a, k.person_b) WHERE k.status <> 'archived'
		)
		SELECT p.id, p.name_az, p.born_year, p.died_year, p.living, p.gender, coalesce(v.name_az, ''), p.status::text, p.fact_status::text
		FROM person p JOIN near ON near.id = p.id LEFT JOIN village v ON v.id = p.village_id WHERE p.status <> 'archived' ORDER BY p.born_year NULLS LAST, p.id LIMIT $3`, person, family, treeLimit+1)
	if err != nil {
		return out, err
	}
	if out.Persons, err = pgx.CollectRows(rows, pgx.RowToStructByPos[TreePerson]); err != nil {
		return out, err
	}
	if len(out.Persons) == 0 {
		return out, postgres.ErrNotFound
	}
	if len(out.Persons) > treeLimit {
		out.Persons, out.Cut = out.Persons[:treeLimit], true
	}
	ids := make([]int64, len(out.Persons))
	for i, p := range out.Persons {
		ids[i] = p.ID
	}
	if rows, err = c.Store.Pool.Query(ctx, `SELECT k.id, k.kind, k.person_a, k.person_b, k.version, k.status::text, k.fact_status::text,
		(SELECT count(*) FROM citation c WHERE c.entity_type = 'kinship' AND c.entity_id = k.id)
		FROM kinship k WHERE k.status <> 'archived' AND k.person_a = ANY($1) AND k.person_b = ANY($1) ORDER BY k.id`, ids); err != nil {
		return out, err
	}
	links, err := pgx.CollectRows(rows, pgx.RowToStructByPos[TreeLink])
	if links != nil {
		out.Links = links
	}
	return out, err
}

type RelativeInput struct {
	PersonID   int64               `json:"person_id"`
	Relation   string              `json:"relation"`    // parent, child, spouse
	ExistingID int64               `json:"existing_id"` // связать с уже записанным человеком
	New        map[string]any      `json:"new"`         // или создать нового
	Fact       domain.Fact         `json:"fact"`
	Citations  []postgres.Citation `json:"citations"`
}

type Relative struct {
	PersonID int64 `json:"person_id"`
	LinkID   int64 `json:"link_id"`
}

// AddRelative добавляет родителя, ребёнка или супруга одним действием: человек и связь появляются вместе или не появляются вовсе.
func (c *Content) AddRelative(ctx context.Context, actor domain.Actor, in RelativeInput) (Relative, error) {
	person, _ := domain.FindEntity("person")
	link, _ := domain.FindEntity("kinship")
	var out Relative
	err := c.Store.Tx(ctx, func(tx pgx.Tx) error {
		anchor, err := postgres.GetItem(ctx, tx, person, in.PersonID, false)
		if err != nil {
			return err
		}
		status := domain.StatusDraft
		if actor.Role.Can(domain.PermContentPublish) && anchor.Status == domain.StatusPublished {
			status = domain.StatusPublished // редактор ждёт, что добавленное сразу видно
		}
		out.PersonID = in.ExistingID
		if in.ExistingID == 0 {
			if in.New == nil {
				return domain.FieldErrors{"existing_id": "required"}
			}
			if in.New["living"] == nil {
				in.New["living"] = "unknown"
			}
			for _, k := range []string{"family_id", "village_id"} { // родня по умолчанию из того же рода и села
				if _, given := in.New[k]; !given {
					in.New[k] = anchor.Data[k]
				}
			}
			it, err := c.CreateTx(ctx, tx, actor, person, SaveInput{Data: in.New, Fact: in.Fact, Citations: in.Citations}, forNew(in.New, status))
			if err != nil {
				return err
			}
			out.PersonID = it.ID
		} else if _, err := postgres.GetItem(ctx, tx, person, in.ExistingID, false); err != nil {
			return err
		}
		data := map[string]any{"kind": "parent", "person_a": out.PersonID, "person_b": in.PersonID}
		switch in.Relation {
		case "parent":
		case "child":
			data["person_a"], data["person_b"] = in.PersonID, out.PersonID
		case "spouse":
			data["kind"] = "spouse"
		default:
			return domain.FieldErrors{"relation": "not_an_option"}
		}
		if out.LinkID, err = c.revive(ctx, tx, actor, link, data, status); err != nil || out.LinkID != 0 {
			return err
		}
		it, err := c.CreateTx(ctx, tx, actor, link, SaveInput{Data: data, Fact: in.Fact, Citations: in.Citations}, status)
		out.LinkID = it.ID
		return err
	})
	return out, explain(err)
}

// forNew: имя живого человека или того, о ком это неизвестно, не выходит на сайт само собой.
// Карточка остаётся черновиком, пока редактор не отметит согласие и не опубликует её.
func forNew(data map[string]any, status domain.Status) domain.Status {
	year := func(name string) int { v, _ := data[name].(float64); return int(v) }
	living, _ := data["living"].(string)
	by, _ := data["consent_by"].(string)
	on, _ := data["consent_on"].(string)
	life := domain.Life{Living: living, Born: year("born_year"), Died: year("died_year"), Consent: by != "" && on != ""}
	if life.Protected(time.Now().Year()) {
		return domain.StatusDraft
	}
	return status
}

// revive возвращает из архива связь, которую когда-то убрали: второй такой же в базе быть не может.
func (c *Content) revive(ctx context.Context, tx pgx.Tx, actor domain.Actor, link domain.Entity, data map[string]any, status domain.Status) (int64, error) {
	var id int64
	var version int
	err := tx.QueryRow(ctx, `SELECT id, version FROM kinship WHERE kind = $1 AND status = 'archived' AND ((person_a = $2 AND person_b = $3) OR (kind = 'spouse' AND person_a = $3 AND person_b = $2))`,
		data["kind"], data["person_a"], data["person_b"]).Scan(&id, &version)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	_, err = c.changeTx(ctx, tx, actor, link, id, version, string(status), c.toStatus(ctx, actor, link, id, status))
	return id, err
}
