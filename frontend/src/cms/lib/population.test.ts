import { describe, expect, it } from 'vitest';
import { applyPaste, checkRows, emptyRow, parseCount, parsePaste, parseYear } from './population';

const row = (year: string, total: string, more = {}) => emptyRow({ year, total, ...more });

describe('числа из Excel', () => {
  it.each([
    ['1 234', 1234],
    ['1\u00a0234', 1234],
    ['1.234', 1234],
    ['12,345,678', 12345678],
    ['0', 0],
    ['', null],
    ['—', null],
    ['12.5', undefined],
    ['yüz', undefined],
    ['-5', undefined],
  ])('%s', (raw, want) => expect(parseCount(raw)).toBe(want));
  it.each([
    ['1897', 1897],
    ['1897-ci il', 1897],
    ['1926 г.', 1926],
    ['18970', undefined],
    ['il', undefined],
  ])('год %s', (raw, want) => expect(parseYear(raw)).toBe(want));
});

describe('вставка', () => {
  const now = [
    row('1897', '100', { male: '60', female: '40', source_id: 7, checked: true }),
    row('1926', '200'),
  ];

  it('пропускает заголовок и помечает строки', () => {
    const list = parsePaste(
      'İl\tCəmi\tKişi\tQadın\r\n1897\t100\t60\t40\r\n1926\t1 250\r\n1939\t1.300\t\t\r\nxx\t5\r\n',
      now,
    );
    expect(list.map((p) => p.state)).toEqual(['same', 'changed', 'new', 'bad']);
    expect(list[1]!.cells.total).toBe('1250');
    expect(list[3]!.errors.year).toBe('wrong_type');
  });
  it('без заголовка первая строка не теряется', () => {
    expect(parsePaste('1914\t5\n1916\t6', [])).toHaveLength(2);
    expect(parsePaste('19x4\t5', [])[0]!.state).toBe('bad'); // испорченный год это ошибка, а не заголовок
  });
  it('ловит повтор года и несходящуюся сумму', () => {
    const [, second, third] = parsePaste('1914\t5\n1914\t6\n1915\t10\t4\t5', []);
    expect(second!.errors.year).toBe('duplicate_year');
    expect(third!.errors.total).toBe('sum_mismatch');
  });
  it('две колонки не стирают остальные, источник строки остаётся', () => {
    const out = applyPaste(
      [row('1897', '100', { households: '20', source_id: 7 })],
      parsePaste('1897\t150', [row('1897', '100', { households: '20' })]),
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ total: '150', households: '20', source_id: 7, imported: false });
  });
  it('ставит новые годы по порядку, ошибочные не пишет', () => {
    const out = applyPaste(now, parsePaste('1880\t50\nabc\t1\n1910\t150', now));
    expect(out.map((r) => r.year)).toEqual(['1880', '1897', '1910', '1926']);
  });
});

it('ошибки таблицы с ключами сервера', () => {
  const rows = [row('1897', '10'), row('1897', '5', { male: '6' }), row('', '1')];
  expect(checkRows(rows)).toEqual({
    '1.year': 'duplicate_year',
    '1.male': 'more_than_total',
    '2.year': 'required',
  });
});
