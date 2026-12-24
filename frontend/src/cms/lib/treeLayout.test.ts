import { describe, expect, it } from 'vitest';
import { CARD, layoutTree } from './treeLayout';

const person = (id: number, gender = '', born_year: number | null = null) => ({ id, gender, born_year });
let n = 1;
const link = (kind: string, a: number, b: number) => ({ id: n++, kind, a, b, status: 'published' });
const parent = (a: number, b: number) => link('parent', a, b);
const spouse = (a: number, b: number) => link('spouse', a, b);

type Args = Parameters<typeof layoutTree>;
function check(persons: Args[0], links: Args[1]) {
  const out = layoutTree(persons, links);
  const at = new Map(out.cards.map((c) => [c.id, c]));
  expect(out.cards).toHaveLength(persons.length);
  for (const a of out.cards) {
    expect(Number.isFinite(a.x + a.y)).toBe(true);
    expect(a.x).toBeGreaterThanOrEqual(-0.01);
    expect(a.x + CARD.w).toBeLessThanOrEqual(out.width + 0.01);
    expect(a.y + CARD.h).toBeLessThanOrEqual(out.height + 0.01);
    for (const b of out.cards)
      if (a.id < b.id)
        expect(Math.abs(a.x - b.x) >= CARD.w || Math.abs(a.y - b.y) >= CARD.h, `${a.id}/${b.id}`).toBe(true);
  }
  for (const l of links) if (l.kind === 'parent') expect(at.get(l.a)!.y).toBeLessThan(at.get(l.b)!.y);
  return { ...out, at };
}

describe('раскладка дерева', () => {
  it('родители рядом, дети под серединой пары', () => {
    const { at, lines } = check(
      [person(1, 'm'), person(2, 'f'), person(3), person(4)],
      [spouse(1, 2), parent(1, 3), parent(2, 3), parent(1, 4), parent(2, 4)],
    );
    expect(at.get(1)!.y).toBe(at.get(2)!.y);
    expect(at.get(1)!.x).toBeLessThan(at.get(2)!.x);
    expect((at.get(3)!.x + at.get(4)!.x) / 2).toBeCloseTo((at.get(1)!.x + at.get(2)!.x) / 2);
    expect(lines.filter((x) => x.kind === 'child')).toHaveLength(2);
  });
  it('родители невестки в соседнем поколении', () => {
    const { at } = check(
      [1, 2, 3, 4, 5, 6].map((i) => person(i)),
      [parent(1, 2), parent(2, 3), spouse(3, 4), parent(5, 4), parent(3, 6), parent(4, 6)],
    );
    expect(at.get(3)!.y).toBe(at.get(4)!.y);
    expect(at.get(5)!.y).toBe(at.get(2)!.y);
  });
  it('человек с двумя супругами стоит между ними', () => {
    const { at } = check([person(1, 'm'), person(2, 'f'), person(3, 'f')], [spouse(1, 2), spouse(1, 3)]);
    const xs = [2, 3].map((i) => at.get(i)!.x);
    expect(at.get(1)!.x).toBeGreaterThan(Math.min(...xs));
    expect(at.get(1)!.x).toBeLessThan(Math.max(...xs));
  });
  it('брак дяди с племянницей и предка с потомком не зацикливает раскладку', () => {
    check(
      [1, 2, 3, 4].map((i) => person(i)),
      [parent(1, 2), parent(1, 3), parent(3, 4), spouse(2, 4)],
    );
    check(
      [1, 2, 3].map((i) => person(i)),
      [parent(1, 2), parent(2, 3), spouse(1, 3)],
    );
    // две пары, где каждая старше другой
    check(
      [1, 2, 3, 4].map((i) => person(i)),
      [spouse(1, 2), spouse(3, 4), parent(1, 3), parent(4, 2)],
    );
  });
  it('люди без связей не ложатся друг на друга', () => {
    check(
      Array.from({ length: 30 }, (_, i) => person(i + 1)),
      [parent(1, 2)],
    );
  });
  it('случайные большие семьи', () => {
    let seed = 42;
    const rnd = (k: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % k;
    for (let round = 0; round < 20; round++) {
      const persons = Array.from({ length: 120 }, (_, i) => person(i + 1, ['m', 'f', ''][rnd(3)]));
      const links: Args[1] = [];
      for (let i = 2; i <= 120; i++) {
        const [a, b] = [1 + rnd(i - 1), 1 + rnd(i - 1)];
        links.push(parent(a, i));
        if (b !== a && rnd(2)) links.push(parent(b, i));
        if (rnd(6) === 0) links.push(spouse(1 + rnd(i - 1), i));
      }
      check(persons, links);
    }
  });
});
