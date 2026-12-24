import { renderToString } from 'react-dom/server';
import {
  createStaticHandler,
  createStaticRouter,
  isRouteErrorResponse,
  StaticRouterProvider,
} from 'react-router';
import { langOf, makeT } from '../shared/i18n';
import type { Api } from './api';
import type { State } from './entry-client';
import { headHtml, headTags } from './head';
import { headOf } from './root';
import { routes } from './routes';
import { EMPTY_SITE, EnvContext, type Env } from './site';

export type Rendered =
  | { status: number; redirect: string }
  | { status: number; redirect?: undefined; lang: string; head: string; html: string; state: string };

/** Данные для гидратации лежат в JSON-скрипте: инлайновый код запретил бы CSP. */
const embed = (v: State) =>
  `<script type="application/json" id="state">${JSON.stringify(v).replace(/</g, '\\u003c')}</script>`;

const handler = createStaticHandler(routes);

export async function render(url: URL, env: Env): Promise<Rendered> {
  const ctx = await handler.query(new Request(url));
  if (ctx instanceof Response) return { status: ctx.status, redirect: ctx.headers.get('Location') ?? '/' };

  const errors = ctx.errors && Object.entries(ctx.errors);
  // не ответ API, а ошибка в коде: пусть попадёт в журнал сервера
  const bug = errors?.find(([, e]) => !isRouteErrorResponse(e));
  if (bug) throw bug[1];

  const router = createStaticRouter(handler.dataRoutes, ctx);
  const html = renderToString(
    <EnvContext value={env}>
      <StaticRouterProvider router={router} context={ctx} hydrate={false} />
    </EnvContext>,
  );

  const lang = langOf(url.pathname);
  const site = (ctx.loaderData[ctx.matches[0]!.route.id] as Api['Bootstrap'] | undefined) ?? EMPTY_SITE;
  const t = makeT(lang, site.texts);
  const matches = ctx.matches.map((m) => ({
    loaderData: ctx.loaderData[m.route.id] as unknown,
    handle: m.route.handle as unknown,
  }));
  return {
    status: ctx.statusCode,
    lang,
    head: headHtml(
      headTags({
        head: headOf(matches, t, lang, ctx.statusCode),
        lang,
        t,
        pathname: url.pathname,
        origin: env.origin,
        theme: site.theme,
      }),
    ),
    html,
    state: embed({
      env,
      loaderData: ctx.loaderData,
      actionData: ctx.actionData,
      errors: errors && Object.fromEntries(errors.map(([id, e]) => [id, (e as { status: number }).status])),
    }),
  };
}
