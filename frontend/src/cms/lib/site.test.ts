import { expect, it } from 'vitest';
import type { FieldTranslation } from '../api';
import { badColors, contrast, THEME } from './contrast';
import { isDirty, lostHoles, toSend } from './translate';

const field = (name: string, more: Partial<FieldTranslation> = {}): FieldTranslation => ({
  ...{
    field: name,
    source: 's',
    value: '',
    pending: null,
    is_machine: false,
    status: 'missing',
    stale: false,
  },
  ...more,
});

it('черновик шлёт только изменённое, публикация ещё и ждущее', () => {
  const fields = [
    field('a', { value: 'A', status: 'published' }),
    field('b', { value: 'B', status: 'published', pending: 'B2' }),
    field('c', { value: 'C', status: 'published', stale: true }),
    field('d'),
    field('e', { value: 'E', status: 'draft', is_machine: true }),
  ];
  expect(toSend(fields, {}, false)).toEqual([]);
  expect(isDirty(fields, { a: { value: 'A', machine: false } })).toBe(false);
  const edits = { d: { value: 'D', machine: false } };
  expect(isDirty(fields, edits)).toBe(true);
  expect(toSend(fields, edits, false)).toEqual([{ field: 'd', value: 'D', is_machine: false }]);
  expect(toSend(fields, edits, true).map((x) => [x.field, x.value, x.is_machine])).toEqual([
    ['b', 'B2', false],
    ['c', 'C', false],
    ['d', 'D', false],
    ['e', 'E', true], // непроверенный машинный перевод сервер вернёт с понятной ошибкой
  ]);
});
it('снятие перевода отправляется пустым', () => {
  const f = [field('a', { value: 'A', status: 'published' })];
  expect(toSend(f, { a: { value: '', machine: false } }, true)).toEqual([
    { field: 'a', value: '', is_machine: false },
  ]);
});
it('потерянные подстановки', () => {
  expect(lostHoles('{n|село|села|сёл} в {rayon}', 'сёл: {n}')).toEqual(['rayon']);
  expect(lostHoles('без них', 'x')).toEqual([]);
});
it('контраст', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
  expect(badColors(THEME)).toEqual([]);
  expect(badColors({ ...THEME, lake: '#eeeeee', paper: '#ffffff' })).toEqual(['lake']);
});
