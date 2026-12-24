import type { Api } from './api';

type Family = Pick<Api['Family'], 'nodes' | 'links' | 'root'>;
type Node = Api['TreeNode'];

/** Супруги и общие родители одного ребёнка: их карточки стоят вместе. */
export interface Couple {
  members: Node[];
  children: Couple[];
}
export interface Card {
  node: Node;
  x: number;
  y: number;
}
export interface Tree {
  /** корни леса: для вложенного списка на телефоне */
  roots: Couple[];
  cards: Card[];
  /** путь SVG: от родителей к детям */
  lines: string;
  /** путь SVG: между супругами */
  bonds: string;
  width: number;
  height: number;
}

export const CARD = { w: 250, h: 92, gapX: 66, gapY: 20 };
const STEP_X = CARD.w + CARD.gapX;
const STEP_Y = CARD.h + CARD.gapY;

/**
 * Поколения идут слева направо, как в макете. Каждой паре с потомками отведена своя полоса по высоте,
 * а потомки всегда правее, поэтому карточки не могут наложиться.
 */
export function layoutTree({ nodes, links, root }: Family): Tree {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const known = links.filter((l) => byId.has(l.a) && byId.has(l.b));
  const births = known.filter((l) => l.kind === 'parent');
  const parentsOf = (id: number) => births.filter((l) => l.b === id).map((l) => l.a);

  // пары: объединяем супругов и родителей одного ребёнка
  const head = new Map(nodes.map((n) => [n.id, n.id]));
  const find = (id: number): number => (head.get(id) === id ? id : find(head.get(id)!));
  const join = (a: number, b: number) => head.set(find(a), find(b));
  known.filter((l) => l.kind === 'spouse').forEach((l) => join(l.a, l.b));
  nodes.forEach((n) => parentsOf(n.id).forEach((p, _, all) => join(p, all[0]!)));

  const groups = new Map<number, Node[]>();
  // основатель рода идёт первым, остальные в порядке API: по году рождения
  [...nodes]
    .sort((a, b) => Number(b.id === root) - Number(a.id === root))
    .forEach((n) => groups.set(find(n.id), [...(groups.get(find(n.id)) ?? []), n]));

  // Каждая пара висит на одной ветви. Второе происхождение (родители супруга) остаётся линией.
  const couples = new Map([...groups].map(([id, members]) => [id, { members, children: [] } as Couple]));
  const up = new Map<number, number>();
  const above = (id: number, target: number): boolean =>
    id === target || (up.has(id) && above(up.get(id)!, target));
  for (const [id, members] of groups)
    for (const p of members.flatMap((m) => parentsOf(m.id)).map(find))
      if (!up.has(id) && !above(p, id)) {
        up.set(id, p);
        couples.get(p)!.children.push(couples.get(id)!);
      }
  const roots = [...couples].filter(([id]) => !up.has(id)).map(([, c]) => c);

  // Колонка это самый длинный путь от предков: линия никогда не идёт справа налево.
  // Число проходов ограничено, чтобы ошибка в данных не зациклила страницу.
  const column = new Map([...groups.keys()].map((id) => [id, 0]));
  for (let pass = 0, moved = true; moved && pass < groups.size; pass++) {
    moved = false;
    for (const { a, b } of births) {
      const [p, k] = [find(a), find(b)];
      if (p === k || column.get(k)! > column.get(p)!) continue;
      column.set(k, column.get(p)! + 1);
      moved = true;
    }
  }

  const cards: Card[] = [];
  const spans = new Map<Couple, number>();
  const measure = (c: Couple): number => {
    const own = c.members.length;
    const span = Math.max(
      own,
      c.children.reduce((sum, k) => sum + measure(k), 0),
    );
    spans.set(c, span);
    return span;
  };
  const place = (c: Couple, top: number) => {
    const span = spans.get(c)!;
    const x = column.get(find(c.members[0]!.id))! * STEP_X;
    const start = top + (span - c.members.length) / 2;
    c.members.forEach((node, i) => cards.push({ node, x, y: (start + i) * STEP_Y }));
    let at = top + (span - c.children.reduce((sum, k) => sum + spans.get(k)!, 0)) / 2;
    for (const k of c.children) {
      place(k, at);
      at += spans.get(k)!;
    }
  };
  let top = 0;
  for (const c of roots) {
    const span = measure(c);
    place(c, top);
    top += span;
  }

  const pos = new Map(cards.map((c) => [c.node.id, c]));
  const mid = CARD.h / 2;
  const lines = births
    .map(({ a, b }) => {
      const p = pos.get(a)!;
      const k = pos.get(b)!;
      return `M${p.x + CARD.w} ${p.y + mid}H${k.x - CARD.gapX / 2}V${k.y + mid}H${k.x}`;
    })
    .join('');
  const bonds = known
    .filter((l) => l.kind === 'spouse')
    .map(({ a, b }) => {
      const [p, q] = [pos.get(a)!, pos.get(b)!].sort((x, y) => x.y - y.y) as [Card, Card];
      return `M${p.x + CARD.w / 2} ${p.y + CARD.h}V${q.y}`;
    })
    .join('');
  return {
    roots,
    cards,
    lines,
    bonds,
    width: Math.max(0, ...cards.map((c) => c.x + CARD.w)),
    height: Math.max(0, top * STEP_Y - CARD.gapY),
  };
}
