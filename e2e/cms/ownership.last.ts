import { accessible, as, expect, test, user } from './helpers';

/**
 * Идёт последним (проект cms-last): на время проверки владелец меняется, а остальные тесты рассчитывают
 * на прежние роли. В конце новый владелец возвращает сайт обратно, и это тоже проверка.
 */
test.use({ role: 'owner' });

test('передача владения: пароль, новые права, возврат', async ({ page, browser, baseURL }) => {
  const card = (p: typeof page, email: string) => p.getByRole('listitem').filter({ hasText: email });
  const dialog = page.getByRole('dialog');
  const owner = user('owner');
  const admin = user('admin');

  await page.goto('/cms/users');
  await card(page, admin.email).getByRole('button', { name: /^Sahibliyi ötür/ }).click();
  await expect(dialog).toContainText('Sahibliyi ötür');
  await accessible(page);
  // без верного пароля ничего не меняется
  await dialog.getByLabel('Təsdiq üçün öz parolunuzu yazın').fill('başqa sözlər');
  await dialog.getByRole('button', { name: 'Sahibliyi ötür' }).click();
  await expect(dialog.getByText('Parol səhvdir.')).toBeVisible();
  await page.reload();
  await expect(card(page, owner.email).getByText('Sahib', { exact: true })).toBeVisible();

  await card(page, admin.email).getByRole('button', { name: /^Sahibliyi ötür/ }).click();
  await dialog.getByLabel('Təsdiq üçün öz parolunuzu yazın').fill(owner.password);
  await dialog.getByRole('button', { name: 'Sahibliyi ötür' }).click();
  await expect(card(page, admin.email).getByText('Sahib', { exact: true })).toBeVisible();
  await expect(card(page, owner.email).getByText('Administrator', { exact: true })).toBeVisible();

  const next = await as(browser, 'admin', baseURL!);
  try {
    // прежний владелец передать владение больше не может: ни кнопкой, ни запросом
    await expect(page.getByRole('button', { name: /^Sahibliyi ötür/ })).toHaveCount(0);
    await next.page.goto('/cms/users');
    await expect(card(next.page, owner.email)).toBeVisible();
    const users = await next.api.get<{ id: number; email: string }[]>('/users');
    const me = users.find((u) => u.email === admin.email)!;
    const before = await as(browser, 'owner', baseURL!);
    await expect(
      before.api.send('POST', '/ownership', { user_id: me.id, password: owner.password }),
    ).rejects.toThrow(/: 403/);
    await before.context.close();
  } finally {
    await next.page.goto('/cms/users');
    const back = next.page.getByRole('dialog');
    await card(next.page, owner.email).getByRole('button', { name: /^Sahibliyi ötür/ }).click();
    await back.getByLabel('Təsdiq üçün öz parolunuzu yazın').fill(admin.password);
    await back.getByRole('button', { name: 'Sahibliyi ötür' }).click();
    await expect(card(next.page, owner.email).getByText('Sahib', { exact: true })).toBeVisible();
    await next.context.close();
  }
  await page.goto('/cms/audit?action=ownership_transferred');
  await expect(page.getByRole('row')).not.toHaveCount(0);
  expect(await page.getByRole('row').count()).toBeGreaterThanOrEqual(3); // шапка и две передачи
});
