import { expect, it } from 'vitest';
import type { Entity } from '../api';
import { CITES, FACT, isProtected, partsOf, settleFact, toData, toForm } from './form';
import { compare, resolve } from './merge';

const base = { name: 'A', year: 1900, note: '', tags: ['x'] };

it('правки разных полей не спорят, одного поля спорят', () => {
  const mine = { ...base, name: 'B', note: 'моё' };
  const theirs = { ...base, year: 1901, note: 'чужое' };
  const changes = compare(base, mine, theirs);
  expect(changes.map((c) => [c.key, c.by])).toEqual([
    ['name', 'mine'],
    ['year', 'theirs'],
    ['note', 'both'],
  ]);
  expect(resolve(theirs, changes, { note: 'mine' })).toEqual({ ...base, name: 'B', year: 1901, note: 'моё' });
  expect(resolve(theirs, changes, { note: 'theirs' }).note).toBe('чужое');
  expect(resolve(theirs, changes, { name: 'theirs', note: 'theirs' })).toEqual(theirs);
});
it('одинаковые правки не конфликт', () => {
  const same = { ...base, name: 'C' };
  expect(compare(base, same, { ...same })).toEqual([]);
});
it('удалённая строка таблицы видна в конфликте', () => {
  const changes = compare({ 1897: 1, 1926: 2 }, { 1897: 5, 1926: 2 }, { 1897: 1 });
  expect(changes).toEqual([
    { key: '1897', mine: 5, theirs: 1, by: 'mine' },
    { key: '1926', mine: 2, theirs: undefined, by: 'theirs' },
  ]);
});

const entity = {
  name: 'x',
  fact: true,
  fields: [
    { name: 'title', kind: 'text' },
    { name: 'lat', kind: 'float' },
    { name: 'year', kind: 'int' },
    { name: 'on', kind: 'date' },
    { name: 'scene', kind: 'text', readOnly: true },
  ],
} as unknown as Entity;

it('форма и данные сервера переходят друг в друга', () => {
  const data = { title: 'T', lat: 40.25, year: null, on: null, scene: 's' };
  const form = toForm(entity, data);
  expect(form.lat).toBe('40.25');
  expect(toData(entity, form)).toEqual({ title: 'T', lat: 40.25, year: null, on: null });
  expect(toData(entity, { ...form, lat: '40,5', year: '1 897' })).toMatchObject({ lat: 40.5, year: 1897 });
  expect(toData(entity, { ...form, year: 'min' }).year).toBe('min'); // ошибку покажет сервер
});
it('статус факта без источников', () => {
  expect(settleFact('verified', 0)).toBe('yoxlanilir');
  expect(settleFact('disputed', 1)).toBe('yoxlanilir');
  expect(settleFact('disputed', 2)).toBe('disputed');
  const cite = { source_id: 1, field: '', page: '5', claim: '', source_title: 'Kitab' };
  const parts = partsOf(entity, { data: {}, fact: 'verified', citations: [cite] });
  expect(parts[FACT]).toBe('verified');
  expect(parts[CITES]).toEqual([{ source_id: 1, field: '', page: '5', claim: '' }]);
});
it('защита живых как на сервере', () => {
  expect(isProtected({ living: 'yes', born_year: '1950' }, 2026)).toBe(true);
  expect(isProtected({ living: 'unknown', born_year: '1950' }, 2026)).toBe(true);
  expect(isProtected({ living: 'unknown', born_year: '1890' }, 2026)).toBe(false);
  expect(isProtected({ living: 'yes', born_year: '1950', consent_on: '2026-01-01' }, 2026)).toBe(false);
  expect(isProtected({ living: 'no' }, 2026)).toBe(false);
});
