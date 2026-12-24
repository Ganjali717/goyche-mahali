import type { RouteObject } from 'react-router';

export function Skeleton() {
  return (
    <main style={{ maxWidth: 'var(--page)', margin: '0 auto', padding: '72px var(--gutter)' }}>
      <h1 style={{ font: '500 clamp(62px, 12vw, 180px)/1 var(--font-display)', margin: 0 }}>Göyçə</h1>
      <p>Sayt hazırlanır.</p>
    </main>
  );
}

export const routes: RouteObject[] = [{ path: '*', element: <Skeleton /> }];
