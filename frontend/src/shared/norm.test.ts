import { expect, test } from 'vitest';
import { norm } from './norm';

test.each([
  ['  AĞKİLSƏ’  Şorca', 'agkilse sorca'],
  ['Ağkilsə', 'agkilse'],
  ['Гёйча', 'гёйча'],
  ['Çəmbərək', 'cemberek'],
  ['IŞIQLI', 'isiqli'],
])('norm(%s) = %s', (input, want) => expect(norm(input)).toBe(want));
