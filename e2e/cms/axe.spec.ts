import { expect } from '@playwright/test';
import { accessible, as, test, type Role } from './helpers';

const SCREENS: Partial<Record<Role, string[]>> = {
  editor: [
    '/cms',
    '/cms/content/village',
    '/cms/content/village/1',
    '/cms/content/village/1/population',
    '/cms/content/village/1/history',
    '/cms/content/person/new',
    '/cms/content/person/1',
    '/cms/content/source/1',
    '/cms/content/media',
    '/cms/content/media/new',
    '/cms/upload',
    '/cms/translations/person/1',
    '/cms/tree',
    '/cms/tree?family=1',
    '/cms/tree?family=1&view=list',
  ],
  owner: [
    '/cms/users',
    '/cms/audit',
    '/cms/profile',
    '/cms/menu',
    '/cms/texts',
    '/cms/theme',
    '/cms/contacts',
    '/cms/redirects',
  ],
  moderator: ['/cms', '/cms/submissions?state=accepted'],
  translator: ['/cms/content/village/1', '/cms/translations', '/cms/translations/person/1'],
};

for (const width of [390, 1440])
  for (const [role, paths] of Object.entries(SCREENS))
    test(`axe ${width}: ${role}`, async ({ browser, baseURL }) => {
      test.setTimeout(paths.length * 15_000);
      const { context, page } = await as(browser, role as Role, baseURL!);
      await page.setViewportSize({ width, height: 850 });
      for (const path of paths)
        await test.step(path, async () => {
          await page.goto(path);
          await accessible(page, path);
        });
      await context.close();
    });

// Языки различаются длиной слов, поэтому каждый экран проверяется на всех трёх.
for (const lang of ['az', 'ru', 'en'])
  test(`экран не едет вбок: ${lang}`, async ({ browser, baseURL }) => {
    test.setTimeout(300_000);
    const wide: string[] = [];
    for (const [role, paths] of Object.entries(SCREENS)) {
      const { context, page, api } = await as(browser, role as Role, baseURL!);
      await api.send('POST', '/me/lang', { lang });
      try {
        for (const path of paths) {
          await page.goto(path);
          await page.locator('h1').first().waitFor();
          await page.waitForLoadState('networkidle');
          for (const width of [320, 390, 768, 1920]) {
            await page.setViewportSize({ width, height: 850 });
            const over = await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            );
            if (over > 0) wide.push(`${role} ${path} ${width}px: +${over}`);
          }
        }
      } finally {
        await api.send('POST', '/me/lang', { lang: 'az' });
        await context.close();
      }
    }
    expect(wide).toEqual([]);
  });
