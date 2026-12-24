import { as, enterCode, expect, site, test, toast, unique, user, type Item } from './helpers';

interface Revision {
  id: number;
  version: number;
}

test('село: создать, изменить, опубликовать, увидеть на сайте, вернуть прошлую версию', async ({
  page,
  api,
}) => {
  await api.dropDraft('village');
  const name = unique('Sınaq kəndi');
  await page.goto('/cms/content/village');
  await page.getByRole('link', { name: 'Əlavə et: kənd' }).click();
  await page.getByLabel(/^Tarixi adı/).fill(name);

  // забытое обязательное поле: сводка сверху и ошибка у поля
  await page.getByRole('button', { name: 'Yadda saxla', exact: true }).click();
  await expect(page.locator('#problems')).toBeFocused();
  await expect(page.getByLabel(/^Uzunluq dairəsi/)).toHaveAttribute('aria-invalid', 'true');

  await page.getByRole('combobox', { name: /^Rayon/ }).fill('kever');
  await page.getByRole('option', { name: /Kəvər/ }).click();
  await page.getByLabel(/^Uzunluq dairəsi/).fill('45,1');
  await page.getByLabel(/^En dairəsi/).fill('40.3');
  await page.getByRole('button', { name: 'Yadda saxla', exact: true }).click();
  await toast(page, 'Yadda saxlandı');
  await expect(page).toHaveURL(/\/content\/village\/\d+$/);
  const id = page.url().split('/').at(-1)!;
  const slug = await page.getByLabel(/^Səhifənin ünvanı/).inputValue();
  expect(slug).toMatch(/^sinaq-kendi-/);
  expect((await site(page, `/villages/${slug}`)).status).toBe(404);

  await page.getByRole('button', { name: 'Saytda dərc et' }).click();
  await toast(page, 'Saytda dərc olundu');
  const text = page.getByRole('textbox', { name: 'Kəndin tarixi' });
  await text.click();
  await page.keyboard.type('Birinci cümlə.');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(page, 'sayt yeniləndi');
  await expect
    .poll(async () => (await site<{ description: string }>(page, `/villages/${slug}`)).body.description)
    .toContain('Birinci cümlə.');

  await text.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' İkinci cümlə.');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await expect
    .poll(async () => (await site<{ description: string }>(page, `/villages/${slug}`)).body.description)
    .toContain('İkinci');

  await page.goto(`/cms/content/village/${id}/history`);
  await page.getByRole('button', { name: 'Nə dəyişib' }).first().click();
  await expect(page.locator('.diff ins')).toContainText('İkinci cümlə.');
  await page.getByRole('button', { name: 'Bu versiyanı qaytar' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bu versiyanı qaytar' }).click();
  await toast(page, 'versiyası qaytarıldı');
  const back = await site<{ description: string }>(page, `/villages/${slug}`);
  expect(back.body.description).toContain('Birinci');
  expect(back.body.description).not.toContain('İkinci');
});

test('человек: источник создаётся на месте, архив и возврат', async ({ page, api }) => {
  const name = unique('Sınaq insan');
  const book = unique('Sınaq kitabı');
  await api.dropDraft('person');
  await page.goto('/cms/content/person/new');
  await page.getByLabel(/^Adı və soyadı/).fill(name);
  await page.getByLabel('Doğum ili').fill('1960');
  await page.getByText('Sağdır', { exact: true }).click();
  await expect(page.getByText('doğum ili və qohumlar gizlidir')).toBeVisible();
  await expect(page.getByLabel(/^Yoxlanılıb/)).toBeDisabled(); // без источника проверенным не бывает

  await page.getByRole('combobox', { name: 'Mənbəni tapın' }).fill(book);
  await page.getByRole('option', { name: /Yeni mənbə yarat/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/^Başlıq/)).toHaveValue(book);
  await dialog.getByLabel(/^Növü/).selectOption('book');
  await dialog.getByRole('button', { name: 'Mənbəni yarat' }).click();
  await expect(page.getByText(book)).toBeVisible();
  await page.getByLabel('Səhifə və ya yeri').fill('s. 7');
  await page.getByRole('radio', { name: /^Yoxlanılıb/ }).check();
  await page.getByRole('button', { name: 'Yadda saxla və dərc et' }).click();
  await toast(page, 'Saytda dərc olundu');
  await expect(page).toHaveURL(/\/content\/person\/\d+$/);

  const id = Number(page.url().split('/').at(-1));
  const it = await api.get<Item>(`/content/person/${id}`);
  expect(it).toMatchObject({ fact: 'verified', status: 'published', citations: [{ page: 's. 7' }] });
  const slug = String(it.data.slug);
  const shown = await site<{ born: number | null; sources: { page: string }[] }>(page, `/people/${slug}`);
  expect(shown.body.born).toBeNull(); // живой без согласия
  expect(shown.body.sources).toHaveLength(1);

  await page.getByRole('button', { name: 'Arxivə göndər' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Arxivə göndər' }).click();
  await toast(page, 'Arxivə göndərildi');
  expect((await site(page, `/people/${slug}`)).status).toBe(404);
  await page.locator('.toast').getByRole('button', { name: 'Geri qaytar' }).click();
  await expect.poll(async () => (await site(page, `/people/${slug}`)).status).toBe(200);
});

test('источник: где используется и прошлая версия', async ({ page, api }) => {
  const src = await api.create('source', { title: unique('Arxiv işi'), kind: 'archive' });
  const p = await api.create('person', { name_az: unique('Arxiv adamı'), living: 'no' }, true, [
    { source_id: src.id, field: '', page: 'v. 3', claim: '' },
  ]);
  await page.goto(`/cms/content/source/${src.id}`);
  await expect(page.getByRole('link', { name: String(p.data.name_az) })).toBeVisible();
  await page.getByLabel('Müəllif').fill('Yeni müəllif');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(page, 'Yadda saxlandı');
  type Sources = { sources: { author: string }[] };
  const read = async () =>
    (await site<Sources>(page, `/people/${String(p.data.slug)}`)).body.sources[0]!.author;
  expect(await read()).toBe('Yeni müəllif');
  const revs = await api.get<Revision[]>(`/content/source/${src.id}/revisions`);
  expect(revs[0]!.version).toBe(3);
  await page.getByRole('link', { name: 'Dəyişikliklər tarixçəsi' }).click();
  await page.getByRole('button', { name: 'Bu versiyanı qaytar' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bu versiyanı qaytar' }).click();
  await toast(page, 'versiyası qaytarıldı');
  expect(await read()).toBe('');
});

test('автосохранение переживает перезагрузку', async ({ page, api }) => {
  const it = await api.create('person', { name_az: unique('Qaralama'), living: 'no' });
  await page.goto(`/cms/content/person/${it.id}`);
  await page.getByLabel('Sahəsi').fill('Dəmirçi');
  await expect(page.getByText('Dəyişikliklər qaralamada saxlandı')).toBeVisible();
  page.on('dialog', (d) => void d.accept()); // браузер спрашивает про несохранённое
  await page.reload();
  await page.getByRole('button', { name: 'Yazdıqlarımı qaytar' }).click();
  await expect(page.getByLabel('Sahəsi')).toHaveValue('Dəmirçi');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(page, 'Yadda saxlandı');
  await expect
    .poll(async () => (await api.get<{ found: boolean }>(`/drafts/person/${it.id}`)).found)
    .toBe(false);
  expect((await api.get<Item>(`/content/person/${it.id}`)).data.occupation).toBe('Dəmirçi');
});

test('уход со страницы с правками предупреждает', async ({ page, api }) => {
  const it = await api.create('person', { name_az: unique('Gedən'), living: 'no' });
  await page.goto(`/cms/content/person/${it.id}`);
  await page.getByLabel('Sahəsi').fill('Çoban');
  await page.getByRole('link', { name: '← İnsanlar' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Burada qal' }).click();
  await expect(page.getByLabel('Sahəsi')).toHaveValue('Çoban');
  await page.getByRole('link', { name: '← İnsanlar' }).click();
  await dialog.getByRole('button', { name: 'Yadda saxla və çıx' }).click();
  await expect(page).toHaveURL(/\/content\/person$/);
  expect((await api.get<Item>(`/content/person/${it.id}`)).data.occupation).toBe('Çoban');
});

test('два редактора правят один материал', async ({ page, api, browser, baseURL }) => {
  const it = await api.create('person', { name_az: unique('Mübahisə'), living: 'no', occupation: 'Köhnə' });
  const path = `/cms/content/person/${it.id}`;
  const other = await as(browser, 'admin', baseURL!);
  await other.page.goto(path);
  await page.goto(path);
  await expect(page.getByText('Demo admin də açıb')).toBeVisible();

  await other.page.getByLabel('Sahəsi').fill('Onun sahəsi');
  await other.page.getByLabel('Doğum ili').fill('1850');
  await other.page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(other.page, 'Yadda saxlandı');

  await page.getByLabel('Sahəsi').fill('Mənim sahəm');
  await page.getByLabel('Vəfat ili').fill('1920');
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Demo admin bu materialı yadda saxlayıb');
  await expect(dialog.getByRole('group', { name: /Sahəsi/ })).toContainText('hər ikiniz dəyişmisiniz');
  await dialog
    .getByRole('group', { name: /Sahəsi/ })
    .getByText('Mənimki qalsın')
    .click();
  await dialog.getByRole('button', { name: 'Seçilənləri yadda saxla' }).click();
  await toast(page, 'Yadda saxlandı');
  expect((await api.get<Item>(`/content/person/${it.id}`)).data).toMatchObject({
    occupation: 'Mənim sahəm',
    born_year: 1850, // чужая правка другого поля не потерялась
    died_year: 1920,
  });
  await other.context.close();
});

test('сеанс закончился: окно входа поверх, форма цела', async ({ browser, baseURL }) => {
  test.setTimeout(120_000); // код одноразовый: может понадобиться дождаться следующего
  // отдельный вход, чтобы не закрыть общий сеанс роли
  const { context, page, api } = await as(browser, 'editor', baseURL!);
  const it = await api.create('person', { name_az: unique('Sessiya'), living: 'no' });
  await page.goto(`/cms/content/person/${it.id}`);
  await page.getByLabel('Sahəsi').fill('Dərzi');
  await context.clearCookies();
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await expect(page.getByRole('dialog', { name: 'Yenidən daxil olun' })).toBeVisible();
  await expect(page.getByLabel('E-poçt')).toHaveValue('editor@demo.invalid');
  await expect(page.getByLabel('Sahəsi')).toHaveValue('Dərzi');
  // вошли тут же: сохранение, начатое до входа, доходит само
  await page.getByLabel('Parol', { exact: true }).fill(user('editor').password);
  await page.getByRole('button', { name: 'Davam et' }).click();
  await enterCode(page, user('editor').totp);
  await toast(page, 'Yadda saxlandı');
  const after = await site<{ occupation: string }>(page, `/people/${String(it.data.slug)}`);
  expect(after.body.occupation).toBe('Dərzi');
  await context.close();
});

test('списки: поиск, отбор в адресе, массовое действие с отчётом', async ({ page, api }) => {
  const mark = crypto.randomUUID().slice(0, 13); // поиск нечёткий: похожие имена прошлых прогонов не должны найтись
  const items = [];
  for (const n of ['a', 'b', 'c'])
    items.push(await api.create('person', { name_az: `${mark} ${n}`, living: 'no' }, false));
  await page.goto('/cms/content/person');
  await page.getByRole('searchbox', { name: 'Axtarış' }).fill(mark);
  await expect(page.getByText('Tapıldı: 3')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`q=${mark}`));
  await page.getByRole('checkbox', { name: 'Səhifədəkilərin hamısını seç' }).check();
  await api.save('person', items[0]!, { occupation: 'x' }); // пока выбирали, один изменили
  await page.getByRole('button', { name: 'Saytda dərc et' }).click();
  await page.getByRole('button', { name: 'Bəli, 3 material' }).click();
  const report = page.getByRole('dialog', { name: 'Alınmadı: 1' });
  await expect(report).toContainText(`${mark} a`);
  await report.getByRole('button', { name: 'Aydındır' }).click();
  await page.getByText('Seçim', { exact: true }).click();
  await page.getByLabel('Vəziyyəti').selectOption('published');
  await expect(page.getByText('Tapıldı: 2')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Vəziyyəti')).toHaveValue('published');
  await expect(page.getByText('Tapıldı: 2')).toBeVisible();
});

test('числа на главной ведут на отобранные списки', async ({ page }) => {
  await page.goto('/cms');
  for (const name of [
    /kəndin əhalisi yazılmayıb/,
    /kəndin tarixi yazılmayıb/,
    /insanın məlumatı yoxlanılmayıb/,
  ]) {
    const link = page.getByRole('link', { name });
    const n = (await link.locator('strong').innerText()).trim();
    await link.click();
    await expect(page.getByText(`Tapıldı: ${n}`, { exact: true })).toBeVisible();
    await page.goBack();
  }
});
