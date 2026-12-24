import type { RouteObject } from 'react-router';
import { langOf } from '../shared/i18n';
import { api, type Api } from './api';
import { HeroLayout } from './hero';
import { lost } from './page';
import { articlePage, culturePage, dialectPage, sectionPages } from './pages/culture';
import { familiesPage, familyPage } from './pages/families';
import { historyPage } from './pages/history';
import { homePage } from './pages/home';
import { booksPage, mediaPage } from './pages/media';
import { cmsPage, documentPage, placePage, searchPage } from './pages/other';
import { peoplePage, personPage } from './pages/people';
import { rayonPage } from './pages/rayon';
import { submitPage } from './pages/submit';
import { villagePage } from './pages/village';
import { Plain, Problem, Root, RootProblem } from './root';

const root = (path: string): RouteObject => ({
  path,
  loader: ({ request }) =>
    api<Api['Bootstrap']>('/site', langOf(new URL(request.url).pathname), request.signal),
  shouldRevalidate: ({ currentUrl, nextUrl }) => langOf(currentUrl.pathname) !== langOf(nextUrl.pathname),
  Component: Root,
  ErrorBoundary: RootProblem,
  children: [
    {
      ErrorBoundary: Problem,
      children: [
        { Component: HeroLayout, children: [homePage, rayonPage, villagePage] },
        {
          Component: Plain,
          children: [
            peoplePage,
            personPage,
            familiesPage,
            familyPage,
            historyPage,
            culturePage,
            dialectPage,
            ...sectionPages,
            articlePage,
            mediaPage,
            booksPage,
            documentPage,
            placePage,
            searchPage,
            submitPage,
            cmsPage,
            lost,
          ],
        },
      ],
    },
  ],
});

/** Одно и то же дерево на трёх языках: React сохраняет страницу и 3D при смене языка. */
export const routes: RouteObject[] = [root('/ru'), root('/en'), root('/')];
