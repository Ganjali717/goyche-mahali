import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { ErrorInfo, L } from './api';
import { az } from './texts/az';
import { en } from './texts/en';
import { ru } from './texts/ru';

export type Key = keyof typeof az;
export type Lang = 'az' | 'ru' | 'en';
type Vars = Record<string, string | number>;

export const LANGS: { id: Lang; name: string }[] = [
  { id: 'az', name: 'Azərbaycanca' },
  { id: 'ru', name: 'Русский' },
  { id: 'en', name: 'English' },
];
export const isLang = (s: string | null): s is Lang => LANGS.some((l) => l.id === s);

const TEXTS: Record<Lang, Record<Key, string>> = { az, ru, en };

export function translate(lang: Lang, key: Key, vars?: Vars): string {
  return TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''));
}

export interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: Key, vars?: Vars) => string;
  /** Подпись из /schema. */
  l: (label: L) => string;
  /** Код ошибки API словами. */
  err: (code: string, vars?: Vars) => string;
  /** Текст для кода, у которого может не быть перевода: действие журнала, роль. */
  code: (prefix: string, code: string) => string;
}

const Ctx = createContext<I18n | null>(null);

export function LangProvider(props: { lang: Lang; setLang: (l: Lang) => void; children: ReactNode }) {
  const { lang, setLang } = props;
  const value = useMemo<I18n>(() => {
    const code = (prefix: string, c: string) => {
      const key = `${prefix}.${c}`;
      return key in az ? translate(lang, key as Key) : c;
    };
    return {
      lang,
      setLang,
      t: (key, vars) => translate(lang, key, vars),
      l: (label) => label[lang] || label.az,
      err: (c, vars) => translate(lang, (`err.${c}` in az ? `err.${c}` : 'err.internal') as Key, vars),
      code,
    };
  }, [lang, setLang]);
  return <Ctx value={value}>{props.children}</Ctx>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('нет LangProvider');
  return v;
}

/** Общая ошибка запроса одним предложением. */
export function errorText(i18n: I18n, info: ErrorInfo): string {
  return i18n.err(info.code, { by: info.by || i18n.t('someone') });
}
