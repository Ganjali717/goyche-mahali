import { accessible, expect, site, test, unique, type Item } from './helpers';

test.describe('переводчик', () => {
  test.use({ role: 'translator' });
  test('недописанный перевод переживает закрытую вкладку', async ({ page, api, context }) => {
    const { items } = await api.get<{ items: Item[] }>('/content/village?per=1');
    const id = items[0]!.id;
    await api.send('DELETE', `/drafts/tr.village/${id}`);
    const text = unique('Проба');
    const box = (p: typeof page) => p.locator('.col-ru textarea').first();
    await page.goto(`/cms/translations/village/${id}?lang=ru`);
    await box(page).fill(text);
    await expect(page.getByRole('status').filter({ hasText: /qaralamada saxlandı/ })).toBeVisible();

    // вкладку закрыли, не сохранив: в другой вкладке работа ждёт на главной
    const again = await context.newPage();
    await page.close({ runBeforeUnload: false });
    await again.goto('/cms');
    await again.locator(`a[href$="/translations/village/${id}"]`).first().click();
    await again.getByRole('button', { name: 'Yazdıqlarımı qaytar' }).click();
    await expect(box(again)).toHaveValue(text);
    await accessible(again);

    await again.getByRole('button', { name: /redaktora göndər/ }).first().click();
    await expect(again.getByRole('status').filter({ hasText: 'Hamısı yadda saxlanıb' })).toBeVisible();
    // отправленное больше не черновик
    await expect
      .poll(async () => (await api.get<{ found: boolean }>(`/drafts/tr.village/${id}`)).found)
      .toBe(false);
  });
});

test('спорный факт: сайт показывает слова обоих источников', async ({ page, api }) => {
  const source = async (n: number) =>
    (await api.create('source', { title: unique(`Mənbə ${n}`), kind: 'book' })) as Item;
  const [a, b] = [await source(1), await source(2)];
  const { items } = await api.get<{ items: Item[] }>('/content/rayon');
  const v = await api.create('village', { name_az: unique('Mübahisə'), rayon_id: items[0]!.id, lon: 45, lat: 40 });
  const cite = (s: Item, claim: string) => ({ source_id: s.id, field: '', page: '7', claim });
  const name = await api.send<Item>('POST', '/content/village_name', {
    version: 0,
    data: { village_id: v.id, name: 'Köhnə ad', era: 'soviet' },
    fact: 'disputed',
    citations: [cite(a, 'Ad 1935-ci ildə dəyişib'), cite(b, 'Ad 1978-ci ildə dəyişib')],
  });
  await api.status('village_name', name, 'published');
  const path = `/kend/${String(v.data.slug)}`;
  expect((await site(page, `/villages/${String(v.data.slug)}`)).status).toBe(200);
  await page.goto(path);
  await expect(page.getByText('Ad 1935-ci ildə dəyişib')).toBeVisible();
  await expect(page.getByText('Ad 1978-ci ildə dəyişib')).toBeVisible();
  await expect(page.getByText(String(b.data.title)).first()).toBeVisible();
  await accessible(page);
});
