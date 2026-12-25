import { as, expect, site, test, toast, unique, type Api, type Item } from './helpers';

type Village = { population: { year: number; total: number }[] };

async function village(api: Api): Promise<Item> {
  const { items } = await api.get<{ items: Item[] }>('/content/rayon');
  return api.create('village', { name_az: unique('Əhali kəndi'), rayon_id: items[0]!.id, lon: 45, lat: 40 });
}
const cell = (page: import('@playwright/test').Page, row: number, col: number) =>
  page.locator(`[data-cell="${row}.${col}"]`);

test('население: клавиатура, вставка из Excel, источник всем, сайт, возврат', async ({ page, api }) => {
  const v = await village(api);
  const read = async () => (await site<Village>(page, `/villages/${String(v.data.slug)}`)).body.population;
  await page.goto(`/cms/content/village/${v.id}/population`);
  await page.getByRole('button', { name: 'İl əlavə et' }).click();
  await expect(cell(page, 0, 0)).toBeFocused();
  await page.keyboard.type('1897');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('120');
  await page.keyboard.press('Enter'); // последняя строка: появляется новая
  await expect(cell(page, 1, 1)).toBeFocused();
  // Фокус обязан перейти в том же событии: иначе первая цифра при быстром наборе уходит в соседнюю ячейку.
  const next = await cell(page, 0, 1).evaluate((input: HTMLInputElement) => {
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return (document.activeElement as HTMLElement).dataset.cell;
  });
  expect(next).toBe('1.1');
  await expect(cell(page, 0, 0)).toHaveValue('1897');
  await expect(cell(page, 0, 1)).toHaveValue('120');
  await page.keyboard.type('5');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await expect(cell(page, 1, 0)).toHaveAttribute('aria-invalid', 'true');
  await expect(cell(page, 1, 0)).toBeFocused();
  await page.keyboard.type('1914');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(page, 'sayt yeniləndi');
  await expect.poll(read).toMatchObject([
    { year: 1897, total: 120 },
    { year: 1914, total: 5 },
  ]);

  const table = 'İl\tCəmi\tKişi\tQadın\n1914\t1 250\t650\t600\n1926\t1.300\n19x9\t7\n';
  // копируем по-настоящему, клавишами: так буфер работает во всех браузерах и без разрешений
  await page.evaluate((text) => {
    const from = document.body.appendChild(document.createElement('textarea'));
    from.value = text;
    from.select();
  }, table);
  await page.keyboard.press('ControlOrMeta+C');
  await page.evaluate(() => document.querySelector('body > textarea')!.remove());
  await cell(page, 0, 1).click();
  await page.keyboard.press('ControlOrMeta+V');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('status')).toHaveText('Yeni: 1. Dəyişəcək: 1. Səhvdir, yazılmayacaq: 1');
  await dialog.getByRole('button', { name: 'Cədvələ yaz: 2' }).click();
  await page.getByRole('button', { name: 'Hamısına mənbə qoy' }).click();
  await dialog.getByRole('combobox').fill('vikidata');
  await dialog
    .getByRole('option', { name: /Vikidata/ })
    .first()
    .click();
  await dialog.getByRole('button', { name: 'Hazırdır' }).click();
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await expect
    .poll(read)
    .toMatchObject([{ total: 120 }, { year: 1914, total: 1250 }, { year: 1926, total: 1300 }]);

  await page.getByRole('link', { name: 'Cədvəlin tarixçəsi' }).click();
  await page.getByRole('button', { name: 'Nə dəyişib' }).first().click();
  await expect(page.getByText('1926-ci il')).toBeVisible();
  await page.getByRole('button', { name: 'Bu versiyanı qaytar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bu versiyanı qaytar' }).click();
  await toast(page, 'versiyası qaytarıldı');
  expect(await read()).toMatchObject([{ total: 120 }, { year: 1914, total: 5 }]);
});

test('население: два редактора, правки разных лет сходятся', async ({ page, api, browser, baseURL }) => {
  const v = await village(api);
  const row = (year: number, total: number) => ({
    ...{ year, total, male: null, female: null, households: null, source_id: null },
    ...{ page: '', note: '', fact: 'yoxlanilir', imported: false },
  });
  const url = `/villages/${v.id}/population`;
  await api.send('PUT', url, { version: 0, rows: [row(1897, 100), row(1926, 200)] });
  await page.goto(`/cms/content/village/${v.id}/population`);
  await cell(page, 0, 1).fill('111');
  const other = await as(browser, 'admin', baseURL!);
  await other.api.send('PUT', url, { version: 1, rows: [row(1897, 100), row(1926, 222), row(1939, 300)] });
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Seçilənləri yadda saxla' }).click();
  await toast(page, 'sayt yeniləndi');
  const now = await api.get<{ rows: { total: number }[] }>(url);
  expect(now.rows.map((r) => r.total)).toEqual([111, 222, 300]);
  await other.context.close();
});
