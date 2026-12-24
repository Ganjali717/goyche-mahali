import { expect, test } from 'vitest';
import { CARD, layoutTree, type Tree } from './tree';

const node = (id: number) => ({
  id,
  slug: `p${id}`,
  name: `P${id}`,
  born: null,
  died: null,
  fact: 'verified',
});
const nodes = (n: number) => Array.from({ length: n }, (_, i) => node(i + 1));
const link = (kind: string) => (a: number, b: number) => ({ kind, a, b, fact: 'verified' });
const child = link('parent');
const spouse = link('spouse');
const at = (t: Tree, id: number) => t.cards.find((c) => c.node.id === id)!;

function noOverlap(t: Tree) {
  t.cards.forEach((a, i) =>
    t.cards.slice(i + 1).forEach((b) => {
      const apart = Math.abs(a.x - b.x) >= CARD.w || Math.abs(a.y - b.y) >= CARD.h;
      expect(apart, `${a.node.name} и ${b.node.name}`).toBe(true);
    }),
  );
}

test('дети правее родителей, родитель посередине', () => {
  const t = layoutTree({ root: 1, nodes: nodes(4), links: [child(1, 2), child(1, 3), child(1, 4)] });
  expect(at(t, 2).x).toBe(CARD.w + CARD.gapX);
  expect(at(t, 1).y).toBe(at(t, 3).y);
  noOverlap(t);
});

test('двое родителей стоят рядом, даже если брак не записан', () => {
  const t = layoutTree({ root: 1, nodes: nodes(3), links: [child(1, 3), child(2, 3)] });
  expect(t.roots).toHaveLength(1);
  expect(at(t, 1).x).toBe(at(t, 2).x);
  expect(t.lines.match(/M/g)).toHaveLength(2);
  noOverlap(t);
});

test('супруги без детей и второй брак', () => {
  const t = layoutTree({
    root: 1,
    nodes: nodes(6),
    links: [spouse(1, 2), spouse(1, 3), child(1, 4), child(2, 4), child(1, 5), child(3, 5), spouse(4, 6)],
  });
  expect(new Set([1, 2, 3].map((id) => at(t, id).x)).size).toBe(1);
  expect(at(t, 6).x).toBe(at(t, 4).x);
  expect(t.bonds.match(/M/g)).toHaveLength(3);
  noOverlap(t);
});

test('брак двоюродных: человек стоит один раз, линии идут от обеих ветвей', () => {
  const t = layoutTree({
    root: 1,
    nodes: nodes(6),
    links: [child(1, 2), child(1, 3), child(2, 4), child(3, 5), spouse(4, 5), child(4, 6), child(5, 6)],
  });
  expect(t.cards).toHaveLength(6);
  expect(t.lines.match(/M/g)).toHaveLength(6);
  noOverlap(t);
});

test('брак дяди и племянницы: линии не идут назад', () => {
  const t = layoutTree({
    root: 1,
    nodes: nodes(5),
    links: [child(1, 2), child(1, 3), child(3, 4), spouse(2, 4), child(2, 5), child(4, 5)],
  });
  expect(at(t, 4).x).toBeGreaterThan(at(t, 3).x);
  expect(at(t, 2).x).toBe(at(t, 4).x);
  noOverlap(t);
});

test('большое случайное дерево без наложений', () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  const links = [];
  for (let id = 2; id <= 150; id++) {
    links.push(child(1 + rnd(id - 1), id));
    if (id % 5 === 0) links.push(spouse(id - 1, id));
  }
  const t = layoutTree({ root: 1, nodes: nodes(150), links });
  expect(t.cards).toHaveLength(150);
  noOverlap(t);
});

test('пустой род', () => {
  expect(layoutTree({ root: 0, nodes: [], links: [] })).toMatchObject({ cards: [], height: 0, width: 0 });
});
