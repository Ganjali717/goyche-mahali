import { use, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  isRouteErrorResponse,
  Link,
  Outlet,
  ScrollRestoration,
  useLoaderData,
  useLocation,
  useMatches,
  useRouteError,
} from 'react-router';
import { barePath, LANGS, langOf, localPath, makeT, type Lang, type T } from '../shared/i18n';
import type { Api } from './api';
import { applyHead, headTags, type Head } from './head';
import { EMPTY_SITE, EnvContext, SiteContext, useSite } from './site';
import { A, Page } from './ui';

export interface RouteInfo {
  head: (data: never, t: T, lang: Lang) => Head;
}

interface Match {
  loaderData?: unknown;
  handle?: unknown;
}

/** Заголовок даёт самая глубокая страница. Данных нет: вместо неё показана ошибка. */
export function headOf(matches: Match[], t: T, lang: Lang, status = 404): Head {
  const m = matches.at(-1);
  if (!m || m.loaderData === undefined)
    return { title: t(status === 404 ? 'error.404.title' : 'error.503.title'), noindex: true };
  return (m.handle as RouteInfo).head(m.loaderData as never, t, lang);
}

function Shell({ site, children }: { site: Api['Bootstrap']; children: ReactNode }) {
  const lang = langOf(useLocation().pathname);
  const value = useMemo(() => ({ lang, site, t: makeT(lang, site.texts) }), [lang, site]);
  return (
    <SiteContext value={value}>
      <a className="skip" href="#main">
        {value.t('nav.skip')}
      </a>
      {children}
      <Footer />
    </SiteContext>
  );
}

export function Root() {
  return (
    <Shell site={useLoaderData<Api['Bootstrap']>()}>
      <PageChange />
      <Outlet />
      <ScrollRestoration />
    </Shell>
  );
}

/** После перехода внутри сайта: заголовок вкладки, язык страницы и фокус в начале новой страницы. */
function PageChange() {
  const { t, lang, site } = useSite();
  const { origin } = use(EnvContext);
  const { pathname, state } = useLocation();
  const matches = useMatches();
  const [title, setTitle] = useState('');
  const before = useRef(pathname);

  useEffect(() => {
    if (before.current === pathname) return;
    before.current = pathname;
    const head = headOf(matches, t, lang);
    applyHead(headTags({ head, t, lang, pathname, origin, theme: site.theme }));
    document.documentElement.lang = lang;
    setTitle(document.title);
    if (!(state as { search?: boolean } | null)?.search)
      document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname, state, matches, t, lang, origin, site.theme]);

  return (
    <p className="hidden" role="status">
      {title}
    </p>
  );
}

export function Header({ over = false }: { over?: boolean }) {
  const { t, lang, site } = useSite();
  const { pathname, search } = useLocation();
  const here = barePath(pathname);
  return (
    <header className={over ? 'header header-over' : 'header'}>
      <div className="header-in">
        <nav className="menu" aria-label={t('nav.main')}>
          {here !== '/' && (
            <A to="/" className="brand">
              {t('site.name')}
            </A>
          )}
          {site.menu
            .filter((m) => m.place === 'header')
            .map((m) => (
              <A key={m.href} to={m.href} aria-current={m.href === here ? 'page' : undefined}>
                {m.label}
              </A>
            ))}
        </nav>
        <div className="tools">
          <A to="/axtaris" className="tool" aria-current={here === '/axtaris' ? 'page' : undefined}>
            {t('nav.search')}
          </A>
          <BigFont />
          <nav className="langs" aria-label={t('nav.language')}>
            {LANGS.map((l) => (
              <Link
                key={l}
                to={localPath(l, here) + search}
                lang={l}
                hrefLang={l}
                className="tool"
                aria-current={l === lang ? 'true' : undefined}
              >
                {l[0]!.toUpperCase() + l[1]}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </header>
  );
}

/** Выбор хранится в cookie: сервер сразу отдаёт крупную страницу, она не мигает. */
function BigFont() {
  const { t } = useSite();
  const env = use(EnvContext);
  const root = () => document.documentElement;
  // шапка пересоздаётся при переходах, а выбор уже стоит на странице: на сервере он из cookie, в браузере с неё
  const [big, setBig] = useState(() =>
    typeof document === 'undefined' ? env.big : root().hasAttribute('data-big'),
  );
  return (
    <button
      type="button"
      className="tool tool-big"
      aria-pressed={big}
      onClick={() => {
        root().toggleAttribute('data-big', !big);
        document.cookie = `big=${big ? 0 : 1}; path=/; max-age=31536000; samesite=lax`;
        setBig(!big);
      }}
    >
      {t('nav.bigFont')}
    </button>
  );
}

function Footer() {
  const { t, site } = useSite();
  const { email, phone } = site.contact;
  const menu = site.menu.filter((m) => m.place === 'footer');
  return (
    <footer className="footer">
      <Page className="footer-in">
        <div>
          <p className="footer-name">{t('site.name')}</p>
          {email && (
            <p>
              {t('footer.contact')} <a href={`mailto:${email}`}>{email}</a>
            </p>
          )}
          {phone && (
            <p>
              {t('footer.contact')} <a href={`tel:${phone.replace(/[^+\d]/g, '')}`}>{phone}</a>
            </p>
          )}
          {menu.length > 0 && (
            <nav className="footer-menu" aria-label={t('footer.menu')}>
              {menu.map((m) => (
                <A key={m.href} to={m.href}>
                  {m.label}
                </A>
              ))}
            </nav>
          )}
        </div>
        <p className="footer-legal">
          {t('footer.terrain')} <a href="https://dataspace.copernicus.eu">Copernicus Sentinel-2, 2025–2026</a>{' '}
          {t('footer.satellite')}
        </p>
      </Page>
    </footer>
  );
}

/** Обычная страница без 3D. */
export function Plain() {
  return (
    <>
      <Header />
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}

function Problem() {
  const { t } = useSite();
  const { pathname, search } = useLocation();
  const error = useRouteError();
  const lost = isRouteErrorResponse(error) && error.status === 404;
  return (
    <>
      <Header />
      <main id="main" tabIndex={-1}>
        <Page className="narrow">
          <h1 className="h1">{lost ? t('error.404.title') : t('error.503.title')}</h1>
          <p className="lead">{lost ? t('error.404.text') : t('error.503.text')}</p>
          <p className="actions">
            {lost ? (
              <>
                <A className="button" to="/axtaris">
                  {t('nav.search')}
                </A>
                <A className="act" to="/">
                  {t('nav.home')}
                </A>
              </>
            ) : (
              // обычная ссылка: страница запрашивается у сервера заново
              <a className="button" href={pathname + search}>
                {t('error.retry')}
              </a>
            )}
          </p>
        </Page>
      </main>
    </>
  );
}

export { Problem };

/** Упал сам /api/v1/site: рисуем страницу без меню из CMS. */
export function RootProblem() {
  return (
    <Shell site={EMPTY_SITE}>
      <Problem />
    </Shell>
  );
}
