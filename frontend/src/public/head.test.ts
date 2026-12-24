import { expect, test } from 'vitest';
import { makeT } from '../shared/i18n';
import { excerpt, headHtml, headTags, themeCss } from './head';

const tags = (origin: string, pathname = '/ru/kend/zod') =>
  headHtml(
    headTags({ head: { title: 'Zod <b>"' }, lang: 'ru', t: makeT('ru'), pathname, origin, theme: {} }),
  );

test('тема принимает только свои имена и цвета', () => {
  expect(themeCss({ lake: '#0E5A86', action: 'red;}body{display:none', evil: '#ffffff' })).toBe(
    ':root{--lake:#0E5A86}',
  );
  expect(themeCss({})).toBe('');
});

test('с адресом сайта ссылки абсолютные, языки перечислены', () => {
  const html = tags('https://example.az');
  expect(html).toContain('rel="canonical" href="https://example.az/ru/kend/zod"');
  expect(html).toContain('hreflang="az" href="https://example.az/kend/zod"');
  expect(html).toContain('content="https://example.az/og.jpg"');
  expect(html).toContain('Zod &lt;b&gt;&quot;');
});

test('без адреса сайта абсолютных ссылок нет', () => {
  expect(tags('')).not.toContain('http');
  expect(tags('', '/ru')).toContain('rel="canonical" href="/ru"');
});

test('описание без тегов и не обрывает слово', () => {
  expect(excerpt('<p>Bir&nbsp;ad</p><p>bir &amp; bayatı</p>')).toBe('Bir ad bir & bayatı');
  expect(excerpt('<p>birinci ikinci</p>', 10)).toBe('birinci…');
});
