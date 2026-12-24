import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  // 3D рисует процессор: параллельные страницы мешают друг другу
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    locale: 'az-AZ',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    launchOptions: {
      // готовый браузер вместо скачанного: E2E_CHROMIUM=/opt/pw-browsers/chromium
      executablePath: process.env.E2E_CHROMIUM || undefined,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  projects: [
    { name: 'public', testMatch: 'public/*.spec.ts' },
    // вход в CMS один на роль: код одноразовый, а число входов ограничено
    { name: 'cms-login', testMatch: 'cms/login.setup.ts' },
    { name: 'cms', testMatch: 'cms/*.spec.ts', dependencies: ['cms-login'] },
    // меняет владельца, поэтому после всех
    { name: 'cms-last', testMatch: 'cms/*.last.ts', dependencies: ['cms'] },
  ],
});
