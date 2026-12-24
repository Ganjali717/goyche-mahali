import { norm } from './norm';
import { az, type TextKey, type Texts } from './texts/az';
import { en } from './texts/en';
import { ru } from './texts/ru';

export type { TextKey };
export const LANGS = ['az', 'ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export type T = (key: TextKey, vars?: Record<string, string | number>) => string;

export const TEXTS: Record<Lang, Texts> = { az, ru, en };

/** Язык стоит в начале адреса: /ru/insanlar. У азербайджанского префикса нет. */
export function langOf(pathname: string): Lang {
  const m = /^\/(ru|en)(?=\/|$)/.exec(pathname);
  return m ? (m[1] as Lang) : 'az';
}

/** Адрес без языка: /ru/insanlar → /insanlar. */
export const barePath = (pathname: string) => pathname.replace(/^\/(ru|en)(?=\/|$)/, '') || '/';

/** Адрес на нужном языке. Внешние ссылки не трогает. */
export function localPath(lang: Lang, href: string): string {
  if (lang === 'az' || !/^\/(?!\/)/.test(href)) return href;
  return `/${lang}${href.replace(/^\/(?=$|[#?])/, '')}`;
}

function plural(lang: Lang, n: number, forms: string[]): string {
  let i = n === 1 ? 0 : 1;
  if (lang === 'ru') {
    const d = n % 10;
    const h = n % 100;
    i = d === 1 && h !== 11 ? 0 : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 1 : 2;
  }
  return forms[Math.min(i, forms.length - 1)] ?? '';
}

/** Тексты редактора из CMS перекрывают словарь. Пустое значение не считается заменой. */
export function makeT(lang: Lang, edited: Record<string, string> = {}): T {
  return (key, vars = {}) =>
    (edited[key] || TEXTS[lang][key]).replace(
      /\{(\w+)((?:\|[^|{}]*)*)\}/g,
      (all, name: string, forms: string) => {
        const v = vars[name];
        if (v === undefined) return all;
        if (forms) return plural(lang, Number(v), forms.slice(1).split('|'));
        return typeof v === 'number' ? num(v, lang) : v;
      },
    );
}

/** 2053 → 2 053, дробная часть через запятую; в английском 2,053 и точка. */
export function num(n: number, lang: Lang): string {
  const [int = '', frac] = String(n).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'en' ? ',' : '\u00a0');
  return frac ? grouped + (lang === 'en' ? '.' : ',') + frac : grouped;
}

/** Занятие: перевод редактора, если есть, иначе словарь, иначе как записано. */
export function occupation(t: T, p: { occupation: string; occupation_az: string }): string {
  if (p.occupation !== p.occupation_az) return p.occupation;
  const key = `occupation.${norm(p.occupation_az).replace(/ /g, '-')}`;
  return key in az ? t(key as TextKey) : p.occupation;
}
