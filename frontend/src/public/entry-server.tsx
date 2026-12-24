import { renderToString } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { routes } from './routes';

export type Rendered =
  | { status: number; redirect: string }
  | { status: number; redirect?: undefined; lang: string; head: string; html: string; state: string };

/** Данные для гидратации лежат в JSON-скрипте: инлайновый код запретил бы CSP. */
const embed = (v: unknown) =>
  `<script type="application/json" id="state">${JSON.stringify(v).replace(/</g, '\\u003c')}</script>`;

export async function render(url: URL): Promise<Rendered> {
  const handler = createStaticHandler(routes);
  const ctx = await handler.query(new Request(url));
  if (ctx instanceof Response) return { status: ctx.status, redirect: ctx.headers.get('Location') ?? '/' };
  const router = createStaticRouter(handler.dataRoutes, ctx);
  const html = renderToString(<StaticRouterProvider router={router} context={ctx} hydrate={false} />);
  const { loaderData, actionData, errors } = ctx;
  return {
    status: ctx.statusCode,
    lang: 'az',
    head: '<title>Göyçə</title>',
    html,
    state: embed({ loaderData, actionData, errors }),
  };
}
