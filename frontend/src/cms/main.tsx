import { StrictMode, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import '../shared/tokens.css';
import './cms.css';
import { isLang, LangProvider, type Lang } from './i18n';
import { EXTRAS } from './nav';
import { InvitePage } from './pages/login';
import { Gate } from './session';
import { Crash, Guarded, NotFound, Shell } from './Shell';
import { ToastProvider } from './ui/toast';

const LANG_KEY = 'cms-lang';

function Root() {
  const [lang, set] = useState<Lang>(() => {
    const saved = localStorage.getItem(LANG_KEY);
    return isLang(saved) ? saved : 'az';
  });
  // язык нужен и на странице входа, где профиля ещё нет, поэтому помним его и в браузере
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(LANG_KEY, l);
    document.documentElement.lang = l;
    set(l);
  }, []);
  return (
    <LangProvider lang={lang} setLang={setLang}>
      <ToastProvider>
        <Outlet />
      </ToastProvider>
    </LangProvider>
  );
}

const router = createBrowserRouter(
  [
    {
      element: <Root />,
      errorElement: <Crash />,
      children: [
        { path: '/invite', element: <InvitePage /> },
        {
          element: (
            <Gate>
              <Shell />
            </Gate>
          ),
          children: [
            ...EXTRAS.map((x) => ({ path: x.path, element: <Guarded perm={x.perm} page={x.page} /> })),
            {
              path: '/profile',
              lazy: async () => ({ Component: (await import('./pages/profile')).ProfilePage }),
            },
            {
              path: '/content/:entity',
              lazy: async () => ({ Component: (await import('./pages/list')).ListRoute }),
            },
            {
              path: '/content/:entity/:id',
              lazy: async () => ({ Component: (await import('./pages/editor')).EditorRoute }),
            },
            {
              path: '/content/:entity/:id/history',
              lazy: async () => ({ Component: (await import('./pages/history')).HistoryRoute }),
            },
            {
              path: '/content/village/:id/population',
              lazy: async () => ({ Component: (await import('./pages/population')).PopulationRoute }),
            },
            {
              path: '/content/village/:id/population/history',
              lazy: async () => ({ Component: (await import('./pages/history')).PopulationHistoryRoute }),
            },
            {
              path: '/submissions/:id',
              lazy: async () => ({ Component: (await import('./pages/submissions')).SubmissionRoute }),
            },
            {
              path: '/translations/:entity/:id',
              lazy: async () => ({ Component: (await import('./pages/translations')).TranslationRoute }),
            },
            { path: '*', element: <NotFound /> },
          ],
        },
      ],
    },
  ],
  { basename: '/cms' },
);

document.documentElement.lang = localStorage.getItem(LANG_KEY) ?? 'az';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
