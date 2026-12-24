import type { ComponentType } from 'react';
import { redirect, useLoaderData, type LoaderFunctionArgs, type RouteObject } from 'react-router';
import { barePath, langOf, localPath, type Lang, type T } from '../shared/i18n';
import { api, type Api } from './api';
import type { Head } from './head';

export interface Ctx {
  lang: Lang;
  /** часть адреса: /kend/:slug */
  slug: string;
  query: URLSearchParams;
  get: <R>(path: string, query?: Record<string, string>) => Promise<R>;
}

interface PageDef<D> {
  load: (c: Ctx) => Promise<D>;
  head: (data: D, t: T, lang: Lang) => Head;
  View: ComponentType<{ data: D }>;
  /** вид 3D над страницей */
  hero?: 'home' | 'rayon' | 'village';
  /** данные зависят от строки запроса; иначе фильтры не ходят на сервер */
  byQuery?: boolean;
}

/** Адрес мог переехать: редактор задаёт это в CMS. Спрашиваем до того, как показать 404. */
async function moved(url: URL, get: Ctx['get']): Promise<Response | null> {
  const lang = langOf(url.pathname);
  try {
    const to = await get<Api['Redirect']>('/redirect', { path: decodeURI(barePath(url.pathname)) });
    return redirect(localPath(lang, to.to), to.permanent ? 301 : 302);
  } catch {
    return null;
  }
}

export function page<D>(path: string | undefined, def: PageDef<D>): RouteObject {
  const { View, load, head, hero, byQuery } = def;
  const loader = async ({ request, params }: LoaderFunctionArgs) => {
    const url = new URL(request.url);
    const lang = langOf(url.pathname);
    const get: Ctx['get'] = (p, query) => api(p, lang, request.signal, query);
    try {
      return await load({ lang, slug: encodeURIComponent(params.slug ?? ''), query: url.searchParams, get });
    } catch (e) {
      if (e instanceof Response && e.status === 404) throw (await moved(url, get)) ?? e;
      throw e;
    }
  };
  function View_() {
    return <View data={useLoaderData() as D} />;
  }
  return {
    ...(path === undefined ? { index: true as const } : { path }),
    loader,
    Component: View_,
    handle: { head, hero },
    shouldRevalidate: ({ currentUrl, nextUrl, defaultShouldRevalidate }) =>
      byQuery ? defaultShouldRevalidate : currentUrl.pathname !== nextUrl.pathname,
  };
}

/** Адреса, которых на сайте нет. */
export const lost = page<never>('*', {
  load: () => Promise.reject(new Response(null, { status: 404 })),
  head: () => ({ title: '' }),
  View: () => null,
});
