import { barePath, LANGS, localPath, type Lang, type T } from '../shared/i18n';

/** Что страница говорит о себе поисковикам и соцсетям. */
export interface Head {
  title: string;
  description?: string;
  noindex?: boolean;
  image?: string;
}

export interface Tag {
  name: 'title' | 'meta' | 'link' | 'style';
  attrs?: Record<string, string>;
  text?: string;
}

const LOCALE: Record<Lang, string> = { az: 'az_AZ', ru: 'ru_RU', en: 'en_US' };
const THEME = ['lake', 'action', 'ink', 'status', 'paper'];

/** Цвета темы из CMS. Чужое имя или значение не попадёт в CSS. */
export function themeCss(theme: Record<string, string>): string {
  const vars = THEME.filter((k) => /^#[0-9a-f]{6}$/i.test(theme[k] ?? '')).map((k) => `--${k}:${theme[k]}`);
  return vars.length ? `:root{${vars.join(';')}}` : '';
}

/** Первые слова текста без тегов: для описания страницы. */
export function excerpt(html: string, max = 200): string {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&(quot|#34);/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s\S*$/, '')}…` : text;
}

export function headTags(c: {
  head: Head;
  lang: Lang;
  t: T;
  pathname: string;
  origin: string;
  theme: Record<string, string>;
}): Tag[] {
  const { t, lang, origin } = c;
  const site = t('site.title');
  const title = c.head.title === t('site.name') ? site : `${c.head.title} | ${site}`;
  const description = c.head.description || t('site.description');
  const path = barePath(c.pathname).replace(/(.)\/$/, '$1');
  const url = (l: Lang) => origin + localPath(l, path);
  const og = (property: string, content: string): Tag => ({ name: 'meta', attrs: { property, content } });
  const css = themeCss(c.theme);
  const tags: Tag[] = [
    { name: 'title', text: title },
    { name: 'meta', attrs: { name: 'description', content: description } },
    og('og:type', 'website'),
    og('og:site_name', site),
    og('og:title', c.head.title),
    og('og:description', description),
    og('og:locale', LOCALE[lang]),
  ];
  if (origin) {
    tags.push(og('og:url', url(lang)), og('og:image', origin + (c.head.image ?? '/og.jpg')));
    tags.push({ name: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } });
  }
  if (c.head.noindex) tags.push({ name: 'meta', attrs: { name: 'robots', content: 'noindex' } });
  else {
    tags.push({ name: 'link', attrs: { rel: 'canonical', href: url(lang) } });
    for (const l of LANGS)
      tags.push({ name: 'link', attrs: { rel: 'alternate', hreflang: l, href: url(l) } });
    tags.push({ name: 'link', attrs: { rel: 'alternate', hreflang: 'x-default', href: url('az') } });
  }
  if (css) tags.push({ name: 'style', text: css });
  return tags;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function headHtml(tags: Tag[]): string {
  return tags
    .map(({ name, attrs = {}, text }) => {
      const open = `<${name} data-head${Object.entries(attrs)
        .map(([k, v]) => ` ${k}="${esc(v)}"`)
        .join('')}>`;
      return text === undefined ? open : `${open}${esc(text)}</${name}>`;
    })
    .join('\n    ');
}

/** То же самое при переходе внутри сайта, когда сервер страницу не рисует. */
export function applyHead(tags: Tag[]) {
  document.head.querySelectorAll('[data-head]').forEach((el) => el.remove());
  for (const { name, attrs = {}, text } of tags) {
    const el = document.createElement(name);
    el.dataset.head = '';
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text !== undefined) el.textContent = text;
    document.head.append(el);
  }
}
