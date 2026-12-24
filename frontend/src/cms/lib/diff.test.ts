import { describe, expect, it } from 'vitest';
import { diffText, htmlText, type Piece } from './diff';
import { slugify } from './slug';

const join = (d: Piece[], skip: string) =>
  d
    .filter((x) => x.op !== skip)
    .map((x) => x.text)
    .join('');

describe('сравнение версий', () => {
  it('находит добавленные и удалённые слова', () => {
    expect(diffText('Kənd göl yanındadır', 'Kənd böyük göl yanındadır')).toEqual([
      { op: 'same', text: 'Kənd ' },
      { op: 'add', text: 'böyük ' },
      { op: 'same', text: 'göl yanındadır' },
    ]);
  });
  it.each([
    ['', 'yeni'],
    ['köhnə', ''],
    ['a b c d', 'a x c y'],
    ['bir iki üç', 'üç iki bir'],
  ])('обе стороны собираются обратно: %s / %s', (a, b) => {
    const d = diffText(a, b);
    expect(join(d, 'add')).toBe(a);
    expect(join(d, 'del')).toBe(b);
  });
  it('длинный текст сравнивается быстро', () => {
    const word = (n: number, k: number) =>
      Array.from({ length: n }, (_, i) => `w${(i * k) % 9973}`).join(' ');
    const [a, b] = [word(20_000, 7), word(20_000, 11)];
    const d = diffText(a, b);
    expect(join(d, 'add')).toBe(a);
    expect(join(d, 'del')).toBe(b);
  });
});

it('html в текст', () => {
  expect(htmlText('<h2>Tarix</h2><p>Bir &amp; iki<br>üç</p><ul><li><p>x</p></li></ul>')).toBe(
    'Tarix\nBir & iki\nüç\n• x',
  );
});
it('адрес как на сервере', () => {
  expect(slugify('Şair Əbdüləzim')).toBe('sair-ebdulezim');
  expect(slugify('Гёйча: Щука 5')).toBe('geyca-suka-5');
});
