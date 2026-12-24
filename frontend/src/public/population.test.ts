import { expect, test } from 'vitest';
import { chart, pickYears } from './population';

const at = (...years: number[]) => years.map((year) => ({ year, total: year - 1800 }));

test('соседние годы не ближе восьми лет', () => {
  expect(pickYears(at(1831, 1835, 1873, 1880, 1888)).map((c) => c.year)).toEqual([1831, 1873, 1888]);
});

test('перепись вытесняет оценку соседнего года', () => {
  expect(pickYears(at(1873, 1893, 1897, 1922, 1926)).map((c) => c.year)).toEqual([1873, 1897, 1926]);
});

test('перепись не вытесняет соседа, если станет тесно слева', () => {
  expect(pickYears(at(1919, 1931, 1939, 1932)).map((c) => c.year)).toEqual([1919, 1931, 1939]);
  expect(pickYears(at(1930, 1938, 1939)).map((c) => c.year)).toEqual([1930, 1939]);
});

test('столбики стоят на своих годах и подписи не слипаются', () => {
  const { bars, minWidth } = chart(at(1831, 1970, 1979, 1989));
  expect(bars[0]!.x).toBe(3.5);
  expect(bars.at(-1)!.x).toBeCloseTo(96.5);
  expect(bars.at(-1)!.height).toBe(292);
  const px = ((bars[2]!.x - bars[1]!.x) / 100) * minWidth;
  expect(px).toBeGreaterThanOrEqual(54);
});

test('одно число и пустой список не ломают график', () => {
  expect(chart(at(1989)).bars).toHaveLength(1);
  expect(chart([]).bars).toEqual([]);
});
