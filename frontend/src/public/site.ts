import { createContext, use } from 'react';
import type { Lang, T } from '../shared/i18n';
import type { Api } from './api';

/** То, что знает только веб-сервер: он передаёт это странице вместе с данными. */
export interface Env {
  /** PUBLIC_URL; пусто, если адрес сайта ещё не задан */
  origin: string;
  big: boolean;
}
export const EnvContext = createContext<Env>({ origin: '', big: false });

export interface SiteValue {
  lang: Lang;
  t: T;
  site: Api['Bootstrap'];
}
export const SiteContext = createContext<SiteValue | null>(null);

export function useSite(): SiteValue {
  const v = use(SiteContext);
  if (!v) throw new Error('страница вне Root');
  return v;
}

/** Если API недоступен, шапка и подвал всё равно показываются. */
export const EMPTY_SITE: Api['Bootstrap'] = {
  menu: [],
  texts: {},
  theme: {},
  contact: {},
  rayons: [],
  villages: [],
  people: 0,
  turnstile_site_key: '',
};

export const GOYCHE_ASHIG = 'https://goycheashig.az';
