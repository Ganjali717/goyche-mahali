import { expect, test, unique, type Item } from './helpers';

test('слово без пробелов не распирает страницы сайта и CMS', async ({ page, api }) => {
  const word = 'Ğ'.repeat(100);
  const { items } = await api.get<{ items: Item[] }>('/content/rayon');
  const place = { rayon_id: items[0]!.id, lon: 45, lat: 40 };
  const village = await api.create('village', { name_az: unique(word), name_current: 'W'.repeat(120), ...place });
  const at = { village_id: village.id };
  const family = await api.create('family', { name_az: unique(word), ...at });
  const life = { living: 'no', born_year: 1850, died_year: 1900 };
  const person = await api.create('person', {
    name_az: unique(word),
    occupation: 'Ş'.repeat(80),
    family_id: family.id,
    ...life,
    ...at,
  });
  const move = await api.create('migration', { destination: 'K'.repeat(110), ...at });
  const name = await api.create('village_name', { name: 'N'.repeat(110), era: 'soviet', ...at });
  const slug = (i: Item) => String(i.data.slug);
  try {
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of [
        '/',
        `/kend/${slug(village)}`,
        `/insan/${slug(person)}`,
        `/nesil/${slug(family)}`,
        '/insanlar',
        '/nesiller',
        '/tarix',
        '/cms',
        '/cms/content/village',
        `/cms/content/village/${village.id}`,
        `/cms/content/village/${village.id}/history`,
        `/cms/content/person/${person.id}`,
        `/cms/content/family/${family.id}`,
        `/cms/translations/village/${village.id}`,
      ]) {
        await page.goto(path);
        await expect(page.locator('h1')).toBeVisible();
        await page.waitForLoadState('networkidle');
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect.soft(over, `${path}, ${width} px: шире экрана`).toBeLessThanOrEqual(0);
      }
    }
  } finally {
    // снять с сайта: длинные слова мешали бы другим тестам и снимкам
    for (const [entity, it] of [
      ['village_name', name],
      ['migration', move],
      ['person', person],
      ['family', family],
      ['village', village],
    ] as const)
      await api.status(entity, it, 'archived');
  }
});
