export interface Count {
  year: number;
  total: number;
}
export interface Bar extends Count {
  /** центр столбика в процентах ширины */
  x: number;
  /** высота в пикселях вместе с числом */
  height: number;
}

const CENSUS = new Set([1897, 1926, 1939, 1959, 1970, 1979, 1989]);
const GAP = 8;

/** Столбики не чаще одного в восемь лет, переписи важнее прочих оценок. */
export function pickYears<C extends Count>(all: C[]): C[] {
  const pick: C[] = [];
  for (const c of all) {
    const last = pick.at(-1);
    const before = pick.at(-2);
    if (!last || c.year - last.year >= GAP) pick.push(c);
    else if (CENSUS.has(c.year) && (!before || c.year - before.year >= GAP)) pick[pick.length - 1] = c;
  }
  return pick;
}

/** Ось одинакова у всех сёл (1831–1989), чтобы их можно было сравнивать, и растёт, если данных больше. */
export function chart(all: Count[]): { bars: Bar[]; minWidth: number } {
  const pick = pickYears(all);
  const from = Math.min(1831, ...pick.map((c) => c.year));
  const to = Math.max(1989, ...pick.map((c) => c.year));
  const top = Math.max(1, ...pick.map((c) => c.total));
  const bars = pick.map((c) => ({
    year: c.year,
    total: c.total,
    x: 3.5 + ((c.year - from) / (to - from)) * 93,
    height: Math.round(30 + (c.total / top) * 262),
  }));
  const gap = Math.min(...bars.slice(1).map((b, i) => b.x - bars[i]!.x));
  // подписи соседних столбиков не должны слипаться
  return { bars, minWidth: Math.max(780, Number.isFinite(gap) ? Math.ceil(5400 / gap) : 0) };
}
