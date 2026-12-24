import { CircleUserRound, ExternalLink, LogOut, Menu } from 'lucide-react';
import { Suspense, useEffect, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation, useRouteError } from 'react-router';
import { api } from './api';
import { translate, useI18n } from './i18n';
import { ENTITY_ICONS, EXTRAS, GROUPS } from './nav';
import { useSession } from './session';
import { Btn, Dialog, Loading, Note, Page } from './ui/base';
import { LangSwitch } from './ui/LangSwitch';
import { useToast } from './ui/toast';

export function Shell() {
  const { t, lang } = useI18n();
  const { me } = useSession();
  const { fail } = useToast();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  // язык выбран на экране: запоминаем его в профиле
  useEffect(() => {
    if (lang === me.lang) return;
    api.post('/me/lang', { lang }).then(() => {
      me.lang = lang;
    }, fail);
  }, [lang, me, fail]);

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch (e) {
      return fail(e);
    }
    window.location.assign('/cms');
  };
  const account = (
    <div className="account">
      <NavLink to="/profile">
        <CircleUserRound aria-hidden /> {me.name}
      </NavLink>
      <a href="/" target="_blank" rel="noreferrer">
        <ExternalLink aria-hidden /> {t('openSite')}
      </a>
      <Btn kind="quiet" icon={LogOut} onClick={() => void logout()}>
        {t('logout')}
      </Btn>
      <LangSwitch />
    </div>
  );
  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={() => document.getElementById('main')?.focus()}>
        {t('skip')}
      </a>
      <header className="topbar">
        <span className="brand">{t('app')}</span>
        <Btn icon={Menu} aria-expanded={open} onClick={() => setOpen(true)}>
          {t('menu')}
        </Btn>
      </header>
      <aside className="side">
        <p className="brand">{t('app')}</p>
        <Nav />
        {account}
      </aside>
      {open && (
        <Dialog title={t('menu')} onClose={() => setOpen(false)}>
          <Nav />
          {account}
        </Dialog>
      )}
      <main id="main" tabIndex={-1}>
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

function Nav() {
  const { t, l, code } = useI18n();
  const { schema, can } = useSession();
  const extras = EXTRAS.filter((x) => can(x.perm));
  return (
    <nav aria-label={t('menu')}>
      <ul>
        {extras
          .filter((x) => !x.group)
          .map((x) => (
            <li key={x.path}>
              <NavLink to={x.path} end>
                <x.icon aria-hidden /> {t(x.label)}
              </NavLink>
            </li>
          ))}
      </ul>
      {GROUPS.map((g) => {
        const entities = can('content.read') ? schema.filter((e) => e.group === g) : [];
        const more = extras.filter((x) => x.group === g);
        if (!entities.length && !more.length) return null;
        return (
          <div key={g}>
            <h2>{code('group', g)}</h2>
            <ul>
              {entities.map((e) => {
                const Icon = ENTITY_ICONS[e.name];
                return (
                  <li key={e.name}>
                    <NavLink to={`/content/${e.name}`}>
                      {Icon && <Icon aria-hidden />} {l(e.label)}
                    </NavLink>
                  </li>
                );
              })}
              {more.map((x) => (
                <li key={x.path}>
                  <NavLink to={x.path}>
                    <x.icon aria-hidden /> {t(x.label)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export function Guarded({ perm, page: P }: { perm: string; page: ComponentType }) {
  const { can } = useSession();
  return can(perm) ? <P /> : <NotFound code="forbidden" />;
}

export function NotFound({ code = 'not_found' }: { code?: string }) {
  const { t, err } = useI18n();
  return (
    <Page title={t('notOpen')}>
      <Note kind="warn">{err(code)}</Note>
      <p>
        <NavLink to="/">{t('toHome')}</NavLink>
      </p>
    </Page>
  );
}

/** Ошибка в самом интерфейсе. Словарь здесь недоступен: он мог и сломаться. */
export function Crash() {
  const error = useRouteError();
  useEffect(() => console.error(error), [error]);
  return (
    <main className="alone">
      <Note kind="bad" live>
        <p>{translate('az', 'crash')}</p>
        <p lang="ru">{translate('ru', 'crash')}</p>
        <Btn onClick={() => window.location.reload()}>{translate('az', 'retry')}</Btn>
      </Note>
    </main>
  );
}
