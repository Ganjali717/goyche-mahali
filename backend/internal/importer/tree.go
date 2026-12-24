package importer

import (
	"context"
	"fmt"

	"github.com/Ganjali717/goyche-mahali/backend/internal/adapters/postgres"
	"github.com/Ganjali717/goyche-mahali/backend/internal/domain"
)

// walk обходит дерево: сначала человек, потом его дети.
func walk(n nodeIn, path string, f func(n nodeIn, path string)) {
	f(n, path)
	for i, c := range n.Children {
		walk(c, fmt.Sprintf("%s/%d", path, i), f)
	}
}

// earliest: самый ранний год рождения среди самого человека и его потомков.
func earliest(n nodeIn) int {
	best := int(n.Born)
	for _, c := range n.Children {
		if y := earliest(c); y != 0 && (best == 0 || y < best) {
			best = y
		}
	}
	return best
}

// match ищет узел дерева среди людей. Имя должно встречаться один раз, а село совпадать, если оно указано.
func (x *run) match(n nodeIn) (personIn, bool) {
	found := x.byName[n.Name]
	if len(found) != 1 || (n.Village != "" && n.Village != found[0].Village) {
		return personIn{}, false
	}
	return found[0], true
}

func (x *run) trees(ctx context.Context, list []treeIn) error {
	for _, t := range list {
		if err := x.try(ctx, "род "+t.Root.Name, func() error { return x.tree(ctx, t) }); err != nil {
			return err
		}
	}
	return nil
}

func (x *run) tree(ctx context.Context, t treeIn) error {
	village, ok := x.village[t.Village]
	if !ok {
		return fmt.Errorf("неизвестное село %q", t.Village)
	}
	rootKey := "tree:" + t.Village + ":" + domain.Slug(t.Root.Name)
	ids := map[string]int64{}
	var failed error
	walk(t.Root, rootKey, func(n nodeIn, path string) {
		if failed != nil {
			return
		}
		ids[path], failed = x.member(ctx, n, path)
	})
	if failed != nil {
		return failed
	}
	created := x.report.count("family").Created
	family, err := x.put(ctx, entity("family"), rootKey, "key", map[string]any{"name_az": t.Root.Name + " nəsli", "village_id": village, "root_person_id": ids[rootKey]},
		[]cite{{"wikidata", "", ""}})
	if err != nil {
		return err
	}
	if x.report.count("family").Created > created { // при повторном импорте состав рода уже ведёт редактор
		if err := x.join(ctx, family, ids); err != nil {
			return err
		}
	}
	var link func(n nodeIn, path string) error
	link = func(n nodeIn, path string) error {
		for i, c := range n.Children {
			child := fmt.Sprintf("%s/%d", path, i)
			if ids[path] == ids[child] {
				return fmt.Errorf("%s записан ребёнком самого себя", c.Name)
			}
			if _, err := x.put(ctx, entity("kinship"), child, "", map[string]any{"kind": "parent", "person_a": ids[path], "person_b": ids[child]}, []cite{{"wikidata", "", ""}}); err != nil {
				return fmt.Errorf("%s → %s: %w", n.Name, c.Name, err)
			}
			if err := link(c, child); err != nil {
				return err
			}
		}
		return nil
	}
	return link(t.Root, rootKey)
}

// member возвращает человека для узла: найденного среди людей или нового.
func (x *run) member(ctx context.Context, n nodeIn, path string) (int64, error) {
	if p, ok := x.match(n); ok {
		if (n.Born != 0 && p.Born != 0 && n.Born != p.Born) || (n.Died != 0 && p.Died != 0 && n.Died != p.Died) {
			x.report.Warnings = append(x.report.Warnings, fmt.Sprintf("%s: в списке людей %d–%d, в родословной %d–%d; взят список людей", n.Name, p.Born, p.Died, n.Born, n.Died))
		}
		return x.person[p.Wikidata], nil
	}
	living := "unknown"
	if n.Died != 0 {
		living = "no"
	} else if y := earliest(n); y != 0 && x.thisYear-y >= domain.LongestLife {
		living = "no" // у человека есть потомок, родившийся больше века назад
	}
	return x.put(ctx, entity("person"), path, "", map[string]any{"name_az": n.Name, "born_year": n.Born.value(), "died_year": n.Died.value(), "living": living}, []cite{{"wikidata", "", ""}})
}

// join записывает людей в род, если они ещё ни в каком не состоят.
func (x *run) join(ctx context.Context, family int64, ids map[string]int64) error {
	e := entity("person")
	for _, path := range sortedKeys(ids) {
		it, err := postgres.GetItem(ctx, x.tx, e, ids[path], true)
		if err != nil {
			return err
		}
		if it.Data["family_id"] != nil {
			continue
		}
		if _, err := postgres.UpdateItem(ctx, x.tx, e, it.ID, map[string]any{"family_id": family}, it.Status, it.Fact, x.actor); err != nil {
			return err
		}
		if err := x.revision(ctx, e, it.ID); err != nil {
			return err
		}
	}
	return nil
}
