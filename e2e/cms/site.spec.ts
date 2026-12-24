import { accessible, as, expect, site, test, toast, unique, type Item } from './helpers';

test.describe('народный архив', () => {
  test.use({ role: 'moderator' });
  test('заявка читателя становится статьёй на сайте', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 }); // модератор работает с телефона
    const body = `${unique('Nənəmin söhbəti')}. Göl kənarında yaşayırdıq.`;
    const sent = await page.request.post('/api/v1/submissions', {
      headers: { Origin: new URL(baseURL!).origin },
      multipart: {
        kind: 'memory',
        name: 'Oxucu',
        contact: '+994',
        village: 'Ağkilsə',
        body,
        consent: 'true',
      },
    });
    expect(sent.status(), await sent.text()).toBe(201);
    const { id } = (await sent.json()) as { id: number };

    await page.goto('/cms');
    await page.getByRole('link', { name: /yeni göndəriş/ }).click();
    await page.locator(`a[href$="/submissions/${id}"]`).click();
    await expect(page.locator('.ref.chosen')).toContainText('Ağkilsə'); // село подставлено
    await accessible(page);
    await page.getByRole('button', { name: 'Qəbul et və material yarat' }).click();
    await expect(page.getByText('Bu xananı doldurun').first()).toBeVisible();
    const title = unique('Göl kənarında uşaqlıq');
    await page.getByLabel('Xatirənin başlığı').fill(title);
    await page.reload(); // правка до решения не пропадает
    await expect(page.getByLabel('Xatirənin başlığı')).toHaveValue(title);
    await page.getByLabel(/^Yoxladım/).check();
    await page.getByRole('button', { name: 'Qəbul et və material yarat' }).click();
    await toast(page, 'Material yaradıldı');
    const link = page.getByRole('link', { name: /^Materialı aç/ });
    const article = Number((await link.getAttribute('href'))!.split('/').at(-1));

    const editor = await as(browser, 'editor', baseURL!);
    await editor.page.goto(`/cms/content/article/${article}`);
    await editor.page.getByRole('button', { name: 'Saytda dərc et' }).click();
    await toast(editor.page, 'Saytda dərc olundu');
    const it = await editor.api.get<Item>(`/content/article/${article}`);
    const shown = await site<{ title: string; body: string }>(page, `/articles/${String(it.data.slug)}`);
    expect(shown.body.title).toBe(title);
    expect(shown.body.body).toContain('Göl kənarında yaşayırdıq');
    await editor.context.close();
  });

  test('фото: посмотреть, взять в работу, отклонить только с причиной', async ({ page, baseURL }) => {
    await page.goto('/cms/submissions');
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      [c.width, c.height] = [600, 400];
      c.getContext('2d')!.fillRect(0, 0, 300, 400);
      return c.toDataURL('image/png').split(',')[1]!;
    });
    const sent = await page.request.post('/api/v1/submissions', {
      headers: { Origin: new URL(baseURL!).origin },
      multipart: {
        ...{ kind: 'photo', consent: 'true' },
        file: { name: 'sekil.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
      },
    });
    const { id } = (await sent.json()) as { id: number };
    await page.goto(`/cms/submissions/${id}`);
    const img = page.getByAltText('Oxucunun göndərdiyi şəkil');
    await expect.poll(() => img.evaluate((x: HTMLImageElement) => x.naturalWidth)).toBe(600);
    await page.getByRole('button', { name: 'İşə götür' }).click();
    await toast(page, 'Göndəriş sizdədir');
    await page.getByRole('button', { name: 'Rədd et' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Rədd et' }).click();
    await expect(dialog.getByText('Bu xananı doldurun')).toBeVisible();
    await dialog.getByLabel('Səbəb').fill('Bulanıqdır');
    await dialog.getByRole('button', { name: 'Rədd et' }).click();
    await expect(page.getByText('Rədd olunub: Bulanıqdır')).toBeVisible();
  });
});

test.describe('перевод', () => {
  test.use({ role: 'translator' });
  test('переводчик пишет, редактор публикует, правка оригинала помечает перевод', async ({
    page,
    browser,
    baseURL,
  }) => {
    const editor = await as(browser, 'editor', baseURL!);
    const p = await editor.api.create('person', {
      name_az: unique('Tərcümə adamı'),
      living: 'no',
      occupation: 'Şair',
    });
    const read = async () =>
      (await site<{ occupation: string }>(page, `/people/${String(p.data.slug)}?lang=ru`)).body;
    await page.goto(`/cms/translations/person/${p.id}?lang=ru`);
    const ru = page.locator('.tr-field', { hasText: 'Sahəsi' }).locator('.col-ru');
    await ru.getByLabel('Tərcümə', { exact: true }).fill('Поэт');
    await ru.getByLabel(/^Maşın tərcüməsidir/).check();
    await page
      .locator('.savebar .col-ru')
      .getByRole('button', { name: /redaktora göndər/ })
      .click();
    await toast(page, 'redaktor yoxlayacaq');
    await expect(page.getByRole('button', { name: /Dərc et/ })).toHaveCount(0);
    expect((await read()).occupation).toBe('Şair');

    const e = editor.page;
    await e.goto('/cms/translations?entity=person&lang=ru&state=waiting');
    await e.getByRole('link', { name: String(p.data.name_az) }).click();
    const field = e.locator('.tr-field', { hasText: 'Sahəsi' }).locator('.col-ru');
    await expect(field.getByText('Maşın tərcüməsi', { exact: true })).toBeVisible();
    await e.getByRole('button', { name: 'Dərc et: Русский' }).click();
    await expect(field.getByText('Maşın tərcüməsini əvvəlcə yoxlayın')).toBeVisible();
    await field.getByLabel(/^Maşın tərcüməsidir/).uncheck();
    await e.getByRole('button', { name: 'Dərc et: Русский' }).click();
    await toast(e, 'Tərcümə saytda dərc olundu');
    expect((await read()).occupation).toBe('Поэт');

    await editor.api.save('person', p, { occupation: 'Aşıq' });
    await page.reload();
    await expect(ru.getByText('Azərbaycanca mətn tərcümədən sonra dəyişib')).toBeVisible();
    await editor.context.close();
  });
});

test.describe('настройки сайта', () => {
  test.use({ role: 'admin' });
  test('меню: порядок, скрытие, новая ссылка; сайт видит, потом всё возвращается', async ({ page, api }) => {
    const before = await api.get<object>('/menu');
    const labels = async () =>
      (await site<{ menu: { label: string }[] }>(page, '/site')).body.menu.map((m) => m.label);
    const first = await labels();
    try {
      await page.goto('/cms/menu');
      await page.getByRole('button', { name: `Aşağı: ${first[0]}` }).click();
      await page.getByRole('button', { name: `Dəyiş: ${first[2]}` }).click();
      await page.getByLabel('Saytda göstər').uncheck();
      await page.getByRole('button', { name: 'Keçid əlavə et' }).last().click();
      await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
      await expect(page.getByText('Bu xananı doldurun')).toBeVisible();
      const added = page.locator('.menu-list li').last();
      await added.getByLabel('Azərbaycanca').fill('Yeni keçid');
      await added.getByLabel('Səhifənin ünvanı').fill('/insanlar');
      await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
      await toast(page, 'sayt yeniləndi');
      const now = await labels();
      expect(now.slice(0, 2)).toEqual([first[1], first[0]]);
      expect(now).not.toContain(first[2]);
      expect(now).toContain('Yeni keçid');

      // возврат прежнего меню из истории
      await page.getByText('Dəyişikliklər tarixçəsi').click();
      await page
        .getByRole('button', { name: /^Bu versiyanı qaytar/ })
        .first()
        .click();
      await page.getByRole('dialog').getByRole('button', { name: 'Bu versiyanı qaytar' }).click();
      await expect.poll(labels).toEqual(first);
    } finally {
      await api.send('PUT', '/menu', before);
    }
    expect(await labels()).toEqual(first);
  });

  test('надпись сайта: найти, изменить, вернуть исходную', async ({ page }) => {
    const read = async () =>
      (await site<{ texts: Record<string, string> }>(page, '/site')).body.texts['nav.bigFont'];
    await page.goto('/cms/texts');
    await page.getByLabel('Yazını tapın').fill('boyuk srift');
    await page.getByRole('button', { name: 'Dəyiş: Böyük şrift' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Azərbaycanca', { exact: true }).fill('İri hərflər');
    await dialog.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
    await expect(dialog).toBeHidden();
    expect(await read()).toBe('İri hərflər');
    await page.getByRole('button', { name: 'Dəyiş: İri hərflər' }).click();
    await dialog.getByRole('button', { name: 'İlkin yazını qaytar: Azərbaycanca' }).click();
    await dialog.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
    await expect(dialog).toBeHidden();
    expect(await read()).toBeUndefined();
  });

  test('цвета: плохой контраст не сохранить, исходные возвращаются', async ({ page }) => {
    const theme = async () => (await site<{ theme: Record<string, string> }>(page, '/site')).body.theme;
    await page.goto('/cms/theme');
    const lake = page.getByLabel('Göl', { exact: true });
    await lake.fill('#eeeeee');
    await expect(page.getByText('Bu rənglə yazı oxunmur')).toBeVisible();
    await lake.fill('#0a4a70');
    await expect(page.getByText('Bu rənglə yazı oxunmur')).toBeHidden();
    await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
    await toast(page, 'sayt yeniləndi');
    expect(await theme()).toEqual({ lake: '#0a4a70' });
    await page.getByRole('button', { name: 'İlkin rəngləri qaytar' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'İlkin rəngləri qaytar' }).click();
    await expect.poll(theme).toEqual({});
  });

  test('переезд адреса: круг запрещён, удаление можно отменить', async ({ page }) => {
    const from = `/kohne-${Date.now().toString(36)}`;
    await page.goto('/cms/redirects');
    await page.getByLabel('Köhnə ünvan').fill(from);
    await page.getByLabel('Yeni ünvan').fill(from);
    await page.getByRole('button', { name: 'Əlavə et' }).click();
    await expect(page.getByText('Ünvanlar bir-birinə qayıdır')).toBeVisible();
    await page.getByLabel('Yeni ünvan').fill('/insanlar');
    await page.getByRole('button', { name: 'Əlavə et' }).click();
    await expect(page.getByRole('cell', { name: from, exact: true })).toBeVisible();
    const status = async () => (await site(page, `/redirect?path=${from}`)).status;
    expect(await status()).toBe(200);
    await page.getByRole('button', { name: `Sil: ${from}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sil' }).click();
    await expect.poll(status).toBe(404);
    await page.locator('.toast').getByRole('button', { name: 'Geri qaytar' }).click();
    await expect.poll(status).toBe(200);
  });
});

test('выгрузка списка с отбором и населения', async ({ page }) => {
  await page.goto('/cms/content/village?q=agkilse');
  await page.getByText('Fayl kimi yüklə').click();
  const get = async (name: string, i: number) => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name, exact: true }).nth(i).click(),
    ]);
    const chunks: Buffer[] = [];
    for await (const c of await file.createReadStream()) chunks.push(c as Buffer);
    return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
  };
  const csv = await get('CSV', 0);
  expect(csv.name).toMatch(/^village-.*\.csv$/);
  expect(csv.data.toString()).toContain('Ağkilsə');
  expect(csv.data.toString()).not.toContain('Şorca');
  expect((await get('Excel', 0)).data.subarray(0, 2).toString()).toBe('PK');
  expect((await get('PDF', 0)).data.subarray(0, 4).toString()).toBe('%PDF');
  expect((await get('CSV', 1)).name).toMatch(/^population-/);
});
