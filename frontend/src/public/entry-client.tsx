import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import {
  createBrowserRouter,
  RouterProvider,
  UNSAFE_ErrorResponseImpl as ErrorResponse,
  type HydrationState,
} from 'react-router';
import '../shared/tokens.css';
import './site.css';
import { routes } from './routes';
import { EnvContext, type Env } from './site';

/** Состояние, которое сервер вложил в страницу (entry-server.tsx). */
export interface State extends Pick<HydrationState, 'loaderData' | 'actionData'> {
  env: Env;
  /** маршрут → статус ошибки */
  errors: Record<string, number> | null;
}

const { env, errors, ...data } = JSON.parse(document.getElementById('state')!.textContent) as State;
const router = createBrowserRouter(routes, {
  hydrationData: {
    ...data,
    errors:
      errors &&
      Object.fromEntries(
        Object.entries(errors).map(([id, status]) => [id, new ErrorResponse(status, '', null)]),
      ),
  },
});

hydrateRoot(
  document.getElementById('root')!,
  <StrictMode>
    <EnvContext value={env}>
      <RouterProvider router={router} />
    </EnvContext>
  </StrictMode>,
);
