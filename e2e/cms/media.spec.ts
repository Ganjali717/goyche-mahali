import { accessible, expect, site, test, toast, unique, type Item } from './helpers';

/** Настоящий JPEG, каждый раз другой: одинаковые файлы медиатека считает дублями. */
async function photo(page: import('@playwright/test').Page, text: string): Promise<Buffer> {
  const url = await page.evaluate((t) => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [1200, 800];
    const g = c.getContext('2d')!;
    g.fillStyle = '#0e5a86';
    g.fillRect(0, 0, 1200, 800);
    g.fillStyle = '#fff';
    g.font = '60px sans-serif';
    g.fillText(t, 60, 400);
    return c.toDataURL('image/jpeg', 0.8);
  }, text);
  return Buffer.from(url.split(',')[1]!, 'base64');
}
interface Media {
  id: number;
  title: string;
  variants: { url: string }[];
}

test('фото: обрыв, продолжение, права открывают и закрывают файл на сайте', async ({ page, api }) => {
  const title = unique('Göl kənarı');
  await page.goto('/cms/content/media');
  await page.getByRole('main').getByRole('link', { name: 'Fayl yüklə' }).click();
  const buffer = await photo(page, title);
  const file = { name: 'gol.jpg', mimeType: 'image/jpeg', buffer };

  let drops = 2; // связь пропала дважды: загрузка повторяется сама
  await page.route('**/parts/*', (route) => (drops-- > 0 ? route.abort() : route.continue()));
  await page.locator('input[type=file]').setInputFiles([file]);
  await expect(page.getByText('Fayl yükləndi')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Hüquqlar göstərilməyib')).toBeVisible();
  await accessible(page);
  await page.getByLabel(/^Başlıq/).fill(title);
  await page.getByText('Dərc etmək olar', { exact: true }).click();
  await page.getByLabel('Sahibi').fill('Demo ailəsi');
  await page.getByRole('button', { name: 'Yadda saxla və dərc et' }).click();
  await expect(page.getByText('Saytda açıqdır')).toBeVisible();

  const open = async () => (await site<Media[]>(page, '/media')).body.find((m) => m.title === title);
  const shown = await open();
  expect(shown).toBeDefined();
  const url = shown!.variants[0]!.url;
  expect((await page.request.get(url)).status()).toBe(200);

  // тот же файл ещё раз: предупреждение о повторе
  await page.locator('input[type=file]').setInputFiles([file]);
  await expect(page.getByText('Belə fayl artıq mediatekada var')).toBeVisible({ timeout: 20_000 });

  await page.goto(`/cms/content/media/${shown!.id}`);
  await expect(page.locator('.media-view img')).toBeVisible();
  await accessible(page);
  await page.getByText('Dərc etmək olmaz', { exact: true }).click();
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await expect(page.getByText('Hüquqlara görə dərc etmək olmaz')).toBeVisible();
  expect(await open()).toBeUndefined();
  expect((await page.request.get(url)).status()).toBe(404);
  // права вернули: копия появляется без новой загрузки
  await page.getByText('Dərc etmək olar', { exact: true }).click();
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await expect(page.getByText('Saytda açıqdır')).toBeVisible();
  expect(await open()).toBeDefined();

  // портрет из медиатеки, поиск с картинкой
  const p = await api.create('person', { name_az: unique('Portretli'), living: 'no' });
  await page.goto(`/cms/content/person/${p.id}`);
  await page.getByRole('combobox', { name: 'Portret' }).fill(title);
  await page.getByRole('option', { name: title }).first().click();
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(page, 'Yadda saxlandı');
  await page.goto(`/cms/content/media/${shown!.id}`);
  await expect(page.getByRole('link', { name: String(p.data.name_az) })).toBeVisible();
});

test('загрузка из формы: ответ потерялся, принятые части второй раз не отправляются', async ({
  page,
  api,
}) => {
  await api.dropDraft('person');
  await page.goto('/cms/content/person/new');
  const buffer = await photo(page, unique('forma'));
  const file = { name: 'portret.jpg', mimeType: 'image/jpeg', buffer, lastModified: 1 };
  await page.route('**/finish', (route) => route.abort()); // файл дошёл, а ответ потерялся
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Yeni fayl yüklə' }).click();
  await dialog.locator('input[type=file]').setInputFiles([file]);
  await expect(dialog.getByText('Göndərilən hissə itməyib: 100%')).toBeVisible({ timeout: 20_000 });
  await page.unroute('**/finish');
  let parts = 0;
  await page.route('**/parts/*', (route) => {
    parts++;
    return route.continue();
  });
  await dialog.getByRole('button', { name: 'Davam et' }).click();
  await expect(dialog.getByText('Fayl yükləndi')).toBeVisible({ timeout: 20_000 });
  expect(parts).toBe(0); // принятые части второй раз не отправляются
  const title = unique('Formadan');
  await dialog.getByLabel(/^Başlıq/).fill(title);
  await dialog.getByRole('button', { name: 'Yadda saxla' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.ref.chosen')).toContainText(title);
});

test('не картинка: понятный отказ', async ({ page }) => {
  await page.goto('/cms/upload');
  await page
    .locator('input[type=file]')
    .setInputFiles([{ name: 'proqram.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('MZ program') }]);
  await expect(page.getByText('Bu növ fayl qəbul olunmur')).toBeVisible({ timeout: 20_000 });
});

test('видео с YouTube по ссылке', async ({ page, api }) => {
  await api.dropDraft('media');
  await page.goto('/cms/content/media/new');
  const title = unique('Video');
  await page.getByLabel(/^Başlıq/).fill(title);
  await page.getByText('Dərc etmək olar', { exact: true }).click();
  await page.getByLabel('YouTube ünvanı').fill('səhv');
  await page.getByRole('button', { name: 'Yadda saxla və dərc et' }).click();
  await expect(page.locator('.field .error')).toContainText('YouTube ünvanı düzgün deyil');
  await page.getByLabel('YouTube ünvanı').fill('https://youtu.be/dQw4w9WgXcQ?t=5');
  await page.getByRole('button', { name: 'Yadda saxla və dərc et' }).click();
  await toast(page, 'Saytda dərc olundu');
  const it = await api.get<{ items: Item[] }>(`/content/media?q=${encodeURIComponent(title)}`);
  expect(it.items[0]!.data.youtube_id).toBe('dQw4w9WgXcQ');
});
