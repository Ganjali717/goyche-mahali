import { accessible, expect, guest as nobody, site, test, toast, totp, unique, type Item } from './helpers';

test.describe('автор', () => {
  test.use({ role: 'author' });
  test('пишет и отправляет на проверку, но не публикует', async ({ page, api }) => {
    const name = unique('Müəllifin işi');
    await api.dropDraft('person');
    await page.goto('/cms/content/person/new');
    await page.getByLabel(/^Adı və soyadı/).fill(name);
    await page.getByRole('button', { name: 'Yadda saxla', exact: true }).click();
    await toast(page, 'Yadda saxlandı');
    await expect(page.getByRole('button', { name: 'Yoxlamaya göndər' })).toBeVisible();
    await expect(page.getByRole('button', { name: /dərc et/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Yoxlamaya göndər' }).click();
    await toast(page, 'Yoxlamaya göndərildi');
    const id = page.url().split('/').at(-1)!;
    const it = await api.get<Item>(`/content/person/${id}`);
    await expect(api.status('person', it, 'published')).rejects.toThrow('403');
    expect((await site(page, `/people/${String(it.data.slug)}`)).status).toBe(404);
    // чужое опубликованное открывается только для чтения
    await page.goto('/cms/content/village/1');
    await expect(page.getByText('Onu yalnız redaktor dəyişə bilər')).toBeVisible();
    await expect(page.getByLabel(/^Tarixi adı/)).toHaveCount(0);
  });
});

test.describe('переводчик', () => {
  test.use({ role: 'translator' });
  test('не видит лишнего', async ({ page }) => {
    await page.goto('/cms/content/village');
    await expect(page.getByRole('link', { name: 'Abdalağalı' })).toBeVisible();
    const menu = page.getByRole('navigation', { name: 'Menyu' });
    await expect(menu.getByRole('link', { name: 'İstifadəçilər' })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Kim nə edib' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Əlavə et/ })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /Seç/ })).toHaveCount(0);
    for (const path of ['/cms/users', '/cms/content/person/new']) {
      await page.goto(path);
      await expect(page.getByText('Buna icazəniz yoxdur')).toBeVisible();
    }
  });
});

test.describe('владелец', () => {
  test.use({ role: 'owner' });
  test('приглашение, пароль, код и запасные коды нового пользователя', async ({ page, browser }) => {
    const name = unique('Yeni redaktor');
    const email = `${Date.now()}@demo.invalid`;
    await page.goto('/cms/users');
    await page.getByRole('button', { name: 'İstifadəçi dəvət et' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Adı və soyadı').fill(name);
    await dialog.getByLabel('E-poçt').fill('səhv');
    await dialog.getByRole('button', { name: 'Dəvət linki yarat' }).click();
    await expect(dialog.getByText('E-poçt ünvanı düzgün deyil')).toBeVisible();
    await dialog.getByLabel('E-poçt').fill(email);
    await dialog.getByRole('radio', { name: /^Redaktor/ }).check();
    await dialog.getByRole('button', { name: 'Dəvət linki yarat' }).click();
    const link = await dialog.getByLabel('Link', { exact: true }).inputValue();

    const guest = await (await browser.newContext(nobody)).newPage();
    await guest.goto(link);
    const words = ['sinaq', crypto.randomUUID()].join(' ');
    await guest.getByLabel('Yeni parol', { exact: true }).fill('qısa');
    await guest.getByLabel('Yeni parolu təkrar yazın').fill('qısa');
    await guest.getByRole('button', { name: 'Parolu saxla' }).click();
    await expect(guest.getByText('Parol qısadır')).toBeVisible();
    await guest.getByLabel('Yeni parol', { exact: true }).fill(words);
    await guest.getByLabel('Yeni parolu təkrar yazın').fill(words);
    await guest.getByRole('button', { name: 'Parolu saxla' }).click();
    await guest.getByRole('link', { name: 'Girişə keç' }).click();
    await guest.getByLabel('E-poçt').fill(email);
    await guest.getByLabel('Parol', { exact: true }).fill(words);
    await guest.getByRole('button', { name: 'Davam et' }).click();

    await expect(guest.getByAltText('Kod tətbiqi üçün QR kod')).toBeVisible();
    await guest.getByText('Kamera işləmir?').click();
    const secret = (await guest.locator('.secret').innerText()).replace(/\s/g, '');
    await accessible(guest);
    await guest.getByLabel('6 rəqəmli kod').fill(totp(secret));
    await guest.getByRole('button', { name: 'Yoxla və davam et' }).click();
    await expect(guest.locator('.codes li')).toHaveCount(10);
    const spare = await guest.locator('.codes code').first().innerText();
    const go = guest.getByRole('button', { name: 'İşə başla' });
    await expect(go).toBeDisabled();
    const [file] = await Promise.all([
      guest.waitForEvent('download'),
      guest.getByRole('link', { name: 'Fayl kimi yüklə' }).click(),
    ]);
    expect(file.suggestedFilename()).toBe('goyce-kodlar.txt');
    await guest.getByLabel('Kodları saxladım').check();
    await go.click();
    await expect(guest.getByRole('heading', { level: 1 })).toContainText(name);

    // телефона нет: вход с запасным кодом
    await guest.getByRole('button', { name: 'Çıxış' }).click();
    await guest.getByLabel('E-poçt').fill(email);
    await guest.getByLabel('Parol', { exact: true }).fill(words);
    await guest.getByRole('button', { name: 'Davam et' }).click();
    await guest.getByRole('button', { name: 'Telefon yanımda deyil' }).click();
    await guest.getByLabel('Ehtiyat kod').fill(spare);
    await guest.getByRole('button', { name: 'Daxil ol' }).click();
    await expect(guest.getByRole('heading', { level: 1 })).toContainText(name);

    // смена своего пароля
    const fresh = [...words.split(' '), 'yeni'].join(' ');
    await guest.goto('/cms/profile');
    await guest.getByLabel('İndiki parol').fill(words);
    await guest.getByLabel('Yeni parol', { exact: true }).fill(fresh);
    await guest.getByLabel('Yeni parolu təkrar yazın').fill(fresh);
    await guest.getByRole('button', { name: 'Parolu saxla' }).click();
    await toast(guest, 'Parol dəyişdi');

    // телефон потерян: владелец сбрасывает код, человек настраивает его заново
    await dialog.getByRole('button', { name: 'Bağla' }).last().click();
    await page.reload();
    await page.getByRole('button', { name: `Telefon itib: kodu sıfırla: ${name}` }).click();
    await dialog.getByRole('button', { name: 'Telefon itib: kodu sıfırla' }).click();
    await expect(dialog).toBeHidden();
    await guest.goto('/cms');
    await guest.getByLabel('E-poçt').fill(email);
    await guest.getByLabel('Parol', { exact: true }).fill(fresh);
    await guest.getByRole('button', { name: 'Davam et' }).click();
    await guest.getByText('Kamera işləmir?').click();
    const again = (await guest.locator('.secret').innerText()).replace(/\s/g, '');
    expect(again).not.toBe(secret);
    await guest.getByLabel('6 rəqəmli kod').fill(totp(again));
    await guest.getByRole('button', { name: 'Yoxla və davam et' }).click();
    await guest.getByLabel('Kodları saxladım').check();
    await guest.getByRole('button', { name: 'İşə başla' }).click();
    await expect(guest.getByRole('heading', { level: 1 })).toContainText(name);

    // отключение закрывает доступ сразу
    await page.getByRole('button', { name: `Dəyiş: ${name}` }).click();
    await dialog.getByLabel('Daxil ola bilər').uncheck();
    await dialog.getByRole('button', { name: 'Yadda saxla' }).click();
    await expect(dialog).toBeHidden();
    await guest.reload();
    await expect(guest.getByLabel('E-poçt')).toBeVisible();

    await page.goto('/cms/audit?action=user_created');
    await expect(page.getByRole('cell', { name }).first()).toBeVisible();
  });
});

test('язык интерфейса запоминается в профиле', async ({ browser, baseURL }) => {
  // свой вход: язык общего пользователя роли менять нельзя, рядом идут другие тесты
  const context = await browser.newContext({ ...nobody, baseURL });
  const page = await context.newPage();
  await page.goto('/cms');
  await page.getByRole('button', { name: 'Русский' }).click();
  await expect(page.getByLabel('Почта')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Почта')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await context.close();
});
