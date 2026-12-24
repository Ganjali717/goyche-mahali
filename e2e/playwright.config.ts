import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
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
});
