import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  build: {
    emptyOutDir: true,
    manifest: !isSsrBuild,
    // публичный сайт и CMS собираются отдельно: читатель не качает код админки
    rollupOptions: isSsrBuild ? {} : { input: { site: file('index.html'), cms: file('cms.html') } },
  },
}));
