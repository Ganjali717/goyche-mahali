import type { components } from '../shared/api.gen';
import type { Lang } from '../shared/i18n';

export type Api = components['schemas'];

const base = import.meta.env.SSR ? (process.env.API_URL ?? '') : '';

/** 404 остаётся 404, всё остальное читатель видит как «страница сейчас не открывается». */
export async function api<R>(
  path: string,
  lang: Lang,
  signal: AbortSignal,
  query: Record<string, string> = {},
): Promise<R> {
  const url = `${base}/api/v1${path}?${new URLSearchParams({ lang, ...query })}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new Response(null, { status: 503 });
  }
  if (!res.ok) throw new Response(null, { status: res.status === 404 ? 404 : 503 });
  return res.json() as Promise<R>;
}
