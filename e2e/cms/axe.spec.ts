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
