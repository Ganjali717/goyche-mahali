import { expect, test, type Page } from '@playwright/test';

/** Ответ API подставной: тест проверяет форму, а не приём заявок. */
async function answer(page: Page, status: number, body: unknown) {
  const sent: string[] = [];
  await page.route('**/api/v1/submissions', async (route) => {
    sent.push(route.request().postDataBuffer()!.toString());
    await route.fulfill({ status, json: body });
  });
  return sent;
}
const send = (page: Page) => page.getByRole('button', { name: 'Xatirəni göndər' }).click();

test('без согласия и текста не отправляется, ошибки у полей', async ({ page }) => {
  const sent = await answer(page, 201, { id: 1 });
  await page.goto('/xatire');
  await send(page);
  await expect(page.getByText('Bir neçə söz yaz')).toBeVisible();
  await expect(page.getByText('razılıq lazımdır')).toBeVisible();
  await expect(page.getByLabel('Xatirə', { exact: true })).toBeFocused();
  expect(sent).toHaveLength(0);
});

test('заявка уходит со всеми полями договора', async ({ page }) => {
  const sent = await answer(page, 201, { id: 7 });
  await page.goto('/xatire?nov=photo&kend=Zod');
  await page.getByLabel('Adın').fill('Sınaq');
  await page.getByLabel('Telefon və ya e-poçt').fill('sinaq@example.az');
  await page.getByLabel('Xatirə', { exact: true }).fill('Bir xatirə');
  await page.locator('input[type=file]').setInputFiles({
    name: 'sekil.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('jpeg'),
  });
  await expect(page.getByText('sekil.jpg')).toBeVisible();
  await page.getByLabel('Bu material mənimdir').check();
  await send(page);
  await expect(page.getByText('Xatirə göndərildi')).toBeVisible();
  const field = (name: string, value: string) =>
    expect(sent[0]).toMatch(new RegExp(`name="${name}"\\r\\n\\r\\n${value}\\r\\n`));
  field('kind', 'photo');
  field('name', 'Sınaq');
  field('contact', 'sinaq@example.az');
  field('village', 'Zod');
  field('body', 'Bir xatirə');
  field('consent', 'true');
  field('lang', 'az');
  field('website', '');
  expect(sent[0]).toContain('filename="sekil.jpg"');
  await page.getByRole('button', { name: 'Birini də yaz' }).click();
  await expect(page.getByLabel('Xatirə', { exact: true })).toHaveValue('');
});

for (const [name, status, body, text] of [
  ['слишком часто', 429, { error: { code: 'rate_limited' } }, 'Çox tez-tez'],
  ['сервер упал', 500, null, 'Göndərmək alınmadı'],
  ['файл велик', 413, { error: { code: 'too_large' } }, '25 MB-dan böyükdür'],
  ['поле отклонено', 422, { error: { code: 'invalid', fields: { contact: 'bad' } } }, 'Bu sahəni yoxla'],
] as const)
  test(`ошибка «${name}» понятна, черновик цел`, async ({ page }) => {
    await answer(page, status, body);
    await page.goto('/xatire');
    await page.getByLabel('Xatirə', { exact: true }).fill('Uzun xatirə');
    await page.getByLabel('Bu material mənimdir').check();
    await send(page);
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.getByLabel('Xatirə', { exact: true })).toHaveValue('Uzun xatirə');
    await page.reload();
    await expect(page.getByLabel('Xatirə', { exact: true })).toHaveValue('Uzun xatirə');
  });

test('ловушка для роботов скрыта от людей', async ({ page }) => {
  await page.goto('/xatire');
  const trap = page.locator('input[name=website]');
  await expect(trap).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('textbox', { name: 'boş saxla' })).toHaveCount(0);
});
