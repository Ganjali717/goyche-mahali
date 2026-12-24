import type { TreeLink, TreePerson } from '../api';

type Person = Pick<TreePerson, 'id' | 'born_year' | 'gender'>;
type Link = Pick<TreeLink, 'id' | 'kind' | 'a' | 'b' | 'status'>;

export const CARD = { w: 216, h: 104 };
const GAP = { x: 32, spouse: 40, y: 92, row: 110 };
const ROW_WIDTH = 1500;

export interface Line {
  key: string;
  kind: 'child' | 'spouse';
  d: string;
  draft: boolean;
}
export interface Layout {
  cards: { id: number; x: number; y: number }[];
  lines: Line[];
  width: number;
  height: number;
}

/** Пара (или человек со всеми супругами) стоит в ряду вместе и двигается как одно целое. */
interface Unit {
  members: number[];
  level: number;
  x: number; // середина
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const widthOf = (u: Unit) => u.members.length * CARD.w + (u.members.length - 1) * GAP.spouse;

export function layoutTree(persons: Person[], links: Link[]): Layout {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const parents = new Map<number, number[]>();
  const children = new Map<number, number[]>();
  const spouses = new Map<number, number[]>();
  for (const l of links) {
    if (!byId.has(l.a) || !byId.has(l.b)) continue;
    if (l.kind === 'spouse') {
      push(spouses, l.a, l.b);
      push(spouses, l.b, l.a);
    } else {
      push(children, l.a, l.b);
      push(parents, l.b, l.a);
    }
  }

  const { units, unitOf } = buildUnits(persons, parents, children, spouses);
  const offset = (id: number) => {
    const u = unitOf.get(id)!;
    return u.members.indexOf(id) * (CARD.w + GAP.spouse) + CARD.w / 2 - widthOf(u) / 2;
  };
  const px = (id: number) => unitOf.get(id)!.x + offset(id);

  // острова родни, которые ни с чем не связаны, раскладываются отдельно и ставятся рядом
  const islands = islandsOf(units, unitOf, children);
  const boxes = islands.map((list) => {
    placeIsland(list, unitOf, parents, children, byId, offset, px);
    const left = Math.min(...list.map((u) => u.x - widthOf(u) / 2));
    const top = Math.min(...list.map((u) => u.level));
    for (const u of list) {
      u.x -= left;
      u.level -= top;
    }
    return {
      list,
      w: Math.max(...list.map((u) => u.x + widthOf(u) / 2)),
      h: (Math.max(...list.map((u) => u.level)) + 1) * (CARD.h + GAP.y) - GAP.y,
      n: list.reduce((s, u) => s + u.members.length, 0),
    };
  });
  boxes.sort((a, b) => b.n - a.n);

  const y = new Map<number, number>();
  const rowWidth = Math.max(ROW_WIDTH, ...boxes.map((b) => b.w));
  let [left, top, rowHeight, width] = [0, 0, 0, 0];
  for (const b of boxes) {
    if (left > 0 && left + b.w > rowWidth) {
      top += rowHeight + GAP.row;
      left = rowHeight = 0;
    }
    for (const u of b.list) {
      u.x += left;
      for (const id of u.members) y.set(id, top + u.level * (CARD.h + GAP.y));
    }
    left += b.w + GAP.x * 2;
    width = Math.max(width, left - GAP.x * 2);
    rowHeight = Math.max(rowHeight, b.h);
  }

  return {
    cards: persons.map((p) => ({ id: p.id, x: px(p.id) - CARD.w / 2, y: y.get(p.id)! })),
    lines: drawLines(links, parents, unitOf, px, y),
    width,
    height: top + rowHeight,
  };
}

function buildUnits(
  persons: Person[],
  parents: Map<number, number[]>,
  children: Map<number, number[]>,
  spouses: Map<number, number[]>,
) {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const alone = new Set<number>(); // кого нельзя ставить в пару: получился бы круг
  for (;;) {
    const root = new Map(persons.map((p) => [p.id, p.id]));
    const find = (id: number): number => (root.get(id) === id ? id : find(root.get(id)!));
    const join = (a: number, b: number) => {
      if (!alone.has(a) && !alone.has(b)) root.set(find(a), find(b));
    };
    for (const [a, list] of spouses) for (const b of list) join(a, b);
    // двое родителей одного ребёнка стоят рядом, даже если брак в базе не записан
    for (const list of parents.values()) for (const b of list.slice(1)) join(list[0]!, b);

    const groups = new Map<number, number[]>();
    for (const p of persons) push(groups, find(p.id), p.id);
    const unitOf = new Map<number, Unit>();
    const units = [...groups.values()].map((members) => {
      const u: Unit = { members: orderMembers(members, byId, spouses, children), level: 0, x: 0 };
      for (const id of members) unitOf.set(id, u);
      return u;
    });
    const stuck = setLevels(units, unitOf, parents, children);
    if (stuck.length === 0) return { units, unitOf };
    for (const u of stuck) for (const id of u.members) alone.add(id);
  }
}

/** Мужчина слева, женщина справа; у кого супругов несколько, тот в середине. */
function orderMembers(
  ids: number[],
  byId: Map<number, Person>,
  spouses: Map<number, number[]>,
  children: Map<number, number[]>,
): number[] {
  const RANK: Record<string, number> = { m: 0, f: 2 };
  const rank = (id: number) => RANK[byId.get(id)!.gender] ?? 1;
  const list = [...ids].sort((a, b) => rank(a) - rank(b) || a - b);
  if (list.length < 3) return list;
  const ties = (id: number) =>
    list.filter(
      (o) => spouses.get(id)?.includes(o) || children.get(id)?.some((c) => children.get(o)?.includes(c)),
    ).length;
  const hub = list.reduce((a, b) => (ties(b) > ties(a) ? b : a));
  const rest = list.filter((id) => id !== hub);
  rest.splice(Math.ceil(rest.length / 2), 0, hub);
  return rest;
}

/** Поколения. Возвращает пары, из-за которых порядок поколений замкнулся в круг. */
function setLevels(
  units: Unit[],
  unitOf: Map<number, Unit>,
  parents: Map<number, number[]>,
  children: Map<number, number[]>,
): Unit[] {
  const below = (u: Unit) => u.members.flatMap((id) => (children.get(id) ?? []).map((c) => unitOf.get(c)!));
  const wait = new Map(units.map((u) => [u, u.members.flatMap((id) => parents.get(id) ?? []).length]));
  const order = units.filter((u) => wait.get(u) === 0);
  for (const u of order)
    for (const c of below(u)) {
      c.level = Math.max(c.level, u.level + 1);
      wait.set(c, wait.get(c)! - 1);
      if (wait.get(c) === 0) order.push(c);
    }
  if (order.length < units.length) return units.filter((u) => wait.get(u)! > 0);
  // родители невестки стоят над ней, а не на самом верху вместе с прапрадедом
  for (const u of order.toReversed()) {
    const next = below(u).map((c) => c.level);
    if (next.length) u.level = Math.min(...next) - 1;
  }
  return [];
}

function islandsOf(units: Unit[], unitOf: Map<number, Unit>, children: Map<number, number[]>): Unit[][] {
  const near = new Map<Unit, Unit[]>();
  for (const [a, list] of children)
    for (const b of list) {
      push(near, unitOf.get(a)!, unitOf.get(b)!);
      push(near, unitOf.get(b)!, unitOf.get(a)!);
    }
  const seen = new Set<Unit>();
  const out: Unit[][] = [];
  for (const u of units) {
    if (seen.has(u)) continue;
    seen.add(u);
    const island = [u];
    for (const v of island)
      for (const w of near.get(v) ?? [])
        if (!seen.has(w)) {
          seen.add(w);
          island.push(w);
        }
    out.push(island);
  }
  return out;
}

function placeIsland(
  list: Unit[],
  unitOf: Map<number, Unit>,
  parents: Map<number, number[]>,
  children: Map<number, number[]>,
  byId: Map<number, Person>,
  offset: (id: number) => number,
  px: (id: number) => number,
) {
  const born = (u: Unit) => Math.min(...u.members.map((id) => byId.get(id)!.born_year ?? 9999));
  const layers = new Map<number, Unit[]>();
  const seen = new Set<Unit>();
  const visit = (u: Unit) => {
    if (seen.has(u)) return;
    seen.add(u);
    push(layers, u.level, u);
    const next = new Set(u.members.flatMap((id) => (children.get(id) ?? []).map((c) => unitOf.get(c)!)));
    for (const c of [...next].sort((a, b) => born(a) - born(b))) visit(c);
  };
  for (const u of [...list].sort((a, b) => a.level - b.level || born(a) - born(b))) visit(u);

  const rows = [...layers.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
  for (const row of rows)
    spread(
      row,
      row.map(() => 0),
    );
  // где пара хотела бы стоять: под серединой родителей или над серединой детей
  const under = (u: Unit) =>
    u.members.flatMap((id) => {
      const p = parents.get(id);
      return p ? [mean(p.map(px)) - offset(id)] : [];
    });
  const over = (u: Unit) => {
    const mine = u.members.filter((id) => children.has(id));
    return mine.flatMap((id) => {
      const kids = children.get(id)!;
      const pair = mean((parents.get(kids[0]!) ?? [id]).filter((p) => unitOf.get(p) === u).map(offset));
      return [mean(kids.map(px)) - pair];
    });
  };
  const PASSES = 12;
  for (let pass = 0; pass < PASSES; pass++) {
    const down = pass % 2 === 0;
    for (const row of down ? rows : [...rows].reverse()) {
      if (down)
        for (const u of row) {
          // чьи родители левее, тот и в паре слева: линии не перекрещиваются
          const [a, b] = u.members;
          if (u.members.length !== 2 || !parents.has(a!) || !parents.has(b!)) continue;
          if (mean(parents.get(a!)!.map(px)) > mean(parents.get(b!)!.map(px))) u.members.reverse();
        }
      const wish = new Map(
        row.map((u) => {
          const near = down ? under(u) : over(u);
          return [u, near.length ? mean(near) : u.x];
        }),
      );
      if (pass < PASSES - 2) row.sort((a, b) => wish.get(a)! - wish.get(b)!);
      spread(
        row,
        row.map((u) => wish.get(u)!),
      );
    }
  }
}

/** Ставит ряд как можно ближе к желаемым местам и без наложений (алгоритм PAV). */
function spread(row: Unit[], wish: number[]) {
  const shift = [0];
  for (let i = 1; i < row.length; i++)
    shift.push(shift[i - 1]! + (widthOf(row[i - 1]!) + widthOf(row[i]!)) / 2 + GAP.x);
  const blocks: { sum: number; n: number }[] = [];
  wish.forEach((w, i) => {
    blocks.push({ sum: w - shift[i]!, n: 1 });
    while (blocks.length > 1) {
      const [a, b] = [blocks.at(-2)!, blocks.at(-1)!];
      if (a.sum / a.n <= b.sum / b.n) break;
      blocks.splice(-2, 2, { sum: a.sum + b.sum, n: a.n + b.n });
    }
  });
  let i = 0;
  for (const b of blocks) for (let k = 0; k < b.n; k++, i++) row[i]!.x = b.sum / b.n + shift[i]!;
}

function drawLines(
  links: Link[],
  parents: Map<number, number[]>,
  unitOf: Map<number, Unit>,
  px: (id: number) => number,
  y: Map<number, number>,
): Line[] {
  const lines: Line[] = [];
  const middle = (id: number) => y.get(id)! + CARD.h / 2;
  for (const l of links) {
    if (l.kind !== 'spouse' || !unitOf.has(l.a) || !unitOf.has(l.b)) continue;
    const d = `M${px(l.a)} ${middle(l.a)}L${px(l.b)} ${middle(l.b)}`;
    lines.push({ key: `s${l.id}`, kind: 'spouse', d, draft: l.status !== 'published' });
  }

  const draft = new Set(
    links.filter((l) => l.kind !== 'spouse' && l.status !== 'published').map((l) => `${l.a}-${l.b}`),
  );
  // семьи: общий спуск от родителей, перекладина, ветки к детям
  const families = new Map<string, { from: number[]; kids: number[] }>();
  for (const [child, list] of parents) {
    const together = list.every((p) => unitOf.get(p) === unitOf.get(list[0]!));
    for (const from of together ? [[...list].sort((a, b) => a - b)] : list.map((p) => [p])) {
      const key = `${from.join('+')}@${y.get(child)}`;
      const f = families.get(key) ?? { from, kids: [] };
      f.kids.push(child);
      families.set(key, f);
    }
  }
  const lanes = new Map<number, number>();
  const x0 = (f: { from: number[] }) => mean(f.from.map(px));
  for (const [key, f] of [...families].sort((a, b) => x0(a[1]) - x0(b[1]))) {
    const kidY = y.get(f.kids[0]!)!;
    // перекладины соседних семей на разной высоте, чтобы не слиться в одну
    const lane = lanes.get(kidY) ?? 0;
    lanes.set(kidY, lane + 1);
    const bus = kidY - 20 - (lane % 4) * 14;
    const x = x0(f);
    const beside = f.from.length === 2 && Math.abs(px(f.from[0]!) - px(f.from[1]!)) < CARD.w * 1.5;
    const startY = beside ? middle(f.from[0]!) : y.get(f.from[0]!)! + CARD.h;
    for (const kid of f.kids) {
      const d = `M${x} ${startY}V${bus}H${px(kid)}V${kidY}`;
      lines.push({
        key: `c${key}-${kid}`,
        kind: 'child',
        d,
        draft: f.from.some((p) => draft.has(`${p}-${kid}`)),
      });
    }
  }
  return lines;
}
