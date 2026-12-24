import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../shared/tokens.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main style={{ padding: 40 }}>
      <h1>Göyçə idarəetmə</h1>
    </main>
  </StrictMode>,
);
