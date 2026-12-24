import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { az } from './az';
import { en } from './en';
import { ru } from './ru';

const all = { az, ru, en } as Record<string, Record<string, string>>;
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));
}

describe.each(['ru', 'en'])('словарь %s', (lang) => {
  it('те же ключи, что в az', () => expect(Object.keys(all[lang]!)).toEqual(Object.keys(az)));
  it('те же подстановки', () => {
    for (const [key, text] of Object.entries(az)) expect(holes(all[lang]![key]!), key).toEqual(holes(text));
  });
});
it('нет пустых строк', () => {
  for (const texts of Object.values(all))
    for (const [k, v] of Object.entries(texts)) expect(v.trim(), k).not.toBe('');
});
it('нет лишних ключей', () => {
  const src = files('src/cms')
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('/texts/'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  // ключи, которые собираются из кода сервера или статуса
  const built =
    /^(err|act|status|fact|role|roleText|group|paste|done|to|bulk\.hint|users\.state|conflict\.by|kin|tree\.title|tree\.add|sub\.(kind|state|done|title)|tr\.(state|status)|theme|media\.why)\./;
  const unused = Object.keys(az).filter((k) => !built.test(k) && !src.includes(`'${k}'`));
  expect(unused).toEqual([]);
});

/** Новый код ошибки на сервере без текста в CMS роняет этот тест. */
it('у каждого кода ошибки API есть текст', () => {
  const go = files('../backend/internal').filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
  const patterns = [
    /fail\(http\.\w+, "(\w+)"\)/g,
    /errorInfo\{Code: "(\w+)"/g,
    /FieldErrors\{"[^"]+": "(\w+)"/g,
    /\w*[eE]rrs\[[^\]]+\] = "(\w+)"/g,
    /\bbad\([^,()]+, "(\w+)"\)/g,
  ];
  const codes = new Set<string>();
  for (const f of go) {
    const text = readFileSync(f, 'utf8');
    for (const re of patterns) for (const m of text.matchAll(re)) codes.add(m[1]!);
    if (f.endsWith('domain/clean.go'))
      for (const m of text.matchAll(/return nil, "(\w+)"/g)) codes.add(m[1]!);
    if (f.endsWith('app/media.go')) for (const m of text.matchAll(/return "([a-z]+_\w+)"/g)) codes.add(m[1]!);
    if (f.endsWith('secure.go')) for (const m of text.matchAll(/return "([a-z]+_\w+)"/g)) codes.add(m[1]!);
  }
  expect(codes.size).toBeGreaterThan(30);
  expect([...codes].filter((c) => !(`err.${c}` in az)).sort()).toEqual([]);
});
