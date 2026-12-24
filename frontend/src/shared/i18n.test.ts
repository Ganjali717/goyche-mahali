import { expect, test } from 'vitest';
import { barePath, LANGS, langOf, localPath, makeT, num, occupation, TEXTS } from './i18n';

const slots = (s: string) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort();

test('во всех языках одни и те же ключи, подстановки и нет пустых текстов', () => {
  const keys = Object.keys(TEXTS.az).sort();
  for (const lang of LANGS) {
    expect(Object.keys(TEXTS[lang]).sort()).toEqual(keys);
    for (const [k, v] of Object.entries(TEXTS[lang])) {
      expect(v.trim(), `${lang} ${k}`).not.toBe('');
      expect(slots(v), `${lang} ${k}`).toEqual(slots(TEXTS.az[k as keyof typeof TEXTS.az]));
    }
  }
});

test.each([
  [1, '1 село'],
  [3, '3 села'],
  [11, '11 сёл'],
  [21, '21 село'],
  [104, '104 села'],
])('форма слова по-русски: %i', (n, want) => expect(makeT('ru')('villages.count', { n })).toBe(want));

test('текст редактора перекрывает словарь, пустой не перекрывает', () => {
  const t = makeT('az', { 'form.send': 'Göndər', 'form.again': '' });
  expect(t('form.send')).toBe('Göndər');
  expect(t('form.again')).toBe('Birini də yaz');
});

test('язык в адресе', () => {
  expect(langOf('/ru')).toBe('ru');
  expect(langOf('/rusca')).toBe('az');
  expect(barePath('/en/kend/zod')).toBe('/kend/zod');
  expect(barePath('/ru')).toBe('/');
  expect(localPath('ru', '/')).toBe('/ru');
  expect(localPath('ru', '/#gol')).toBe('/ru#gol');
  expect(localPath('en', '/kend/zod')).toBe('/en/kend/zod');
  expect(localPath('az', '/kend/zod')).toBe('/kend/zod');
  expect(localPath('ru', 'https://goycheashig.az')).toBe('https://goycheashig.az');
});

test('числа и занятия', () => {
  expect(num(2053, 'az')).toBe('2\u00a0053');
  expect(num(20.4, 'az')).toBe('20,4');
  expect(num(2053.5, 'en')).toBe('2,053.5');
  const t = makeT('ru');
  expect(occupation(t, { occupation: 'Aşıq', occupation_az: 'Aşıq' })).toBe('Ашыг');
  expect(occupation(t, { occupation: 'Ковровщица', occupation_az: 'Xalçaçı' })).toBe('Ковровщица');
  expect(occupation(t, { occupation: 'Xalçaçı', occupation_az: 'Xalçaçı' })).toBe('Xalçaçı');
});
