import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import '../shared/tokens.css';
import { routes } from './routes';

const hydrationData = JSON.parse(document.getElementById('state')?.textContent ?? '{}');
const router = createBrowserRouter(routes, { hydrationData });

hydrateRoot(
  document.getElementById('root')!,
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
