import { defineConfig } from '@playwright/test';

// Firefox и WebKit (движок Safari): E2E_BROWSERS=firefox,webkit. По умолчанию только Chromium.
const more = (process.env.E2E_BROWSERS ?? '').split(',').filter(Boolean) as ('firefox' | 'webkit')[];
const launch = {
  // без видеокарты Firefox отключает WebGL, пока его не попросить
  firefox: { firefoxUserPrefs: { 'webgl.force-enabled': true } },
  webkit: {},
};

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
    // свой сертификат на своём компьютере: в WebKit вход работает только по https
    ignoreHTTPSErrors: new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').hostname === 'localhost',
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
    ...more.flatMap((browserName) => {
      const use = { browserName, launchOptions: launch[browserName] };
      return [
        { name: `public-${browserName}`, testMatch: 'public/*.spec.ts', use },
        { name: `cms-${browserName}`, testMatch: 'cms/*.spec.ts', dependencies: ['cms-login'], use },
      ];
    }),
  ],
});
