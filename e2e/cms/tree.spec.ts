import { expect, site, test, toast, unique } from './helpers';

type Person = { parents: { name: string }[]; children: { name: string }[]; spouses: { name: string }[] };

test('дерево: добавить родню, понятные ошибки, убрать и вернуть связь', async ({ page, api }) => {
  const [father, mother, son] = [unique('Ata'), unique('Ana'), unique('Oğul')];
  const a = await api.create('person', { name_az: father, living: 'no', born_year: 1850 });
  await api.create('person', { name_az: mother, living: 'no', born_year: 1855 });
  const read = async () => (await site<Person>(page, `/people/${String(a.data.slug)}`)).body;
  await page.goto(`/cms/tree?person=${a.id}`);
  const panel = page.getByRole('complementary', { name: father });
  const dialog = page.getByRole('dialog');

  await panel.getByRole('button', { name: 'Övlad əlavə et' }).click();
  await dialog.getByLabel(/^Adı və soyadı/).fill(son);
  await dialog.getByLabel('Doğum ili').fill('1840');
  await dialog.getByText('Vəfat edib').click();
  await dialog.getByRole('button', { name: 'Övlad əlavə et' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Övlad valideynindən əvvəl doğula bilməz');
  await dialog.getByLabel('Doğum ili').fill('1880');
  await dialog.getByRole('button', { name: 'Övlad əlavə et' }).click();
  await toast(page, `Əlavə olundu: ${son}`);
  await expect(page.locator('.canvas').getByRole('button', { name: son })).toBeVisible();

  await panel.getByRole('button', { name: 'Həyat yoldaşı əlavə et' }).click();
  await dialog.getByText('Artıq saytda olan insanı seç').click();
  await dialog.getByRole('combobox').fill(mother);
  await dialog.getByRole('option', { name: mother }).click();
  await dialog.getByRole('button', { name: 'Həyat yoldaşı əlavə et' }).click();
  await toast(page, `Əlavə olundu: ${mother}`);
  await expect.poll(read).toMatchObject({ children: [{ name: son }], spouses: [{ name: mother }] });

  // сын не может стать отцом собственного отца
  await panel.getByRole('button', { name: 'Valideyn əlavə et' }).click();
  await dialog.getByText('Artıq saytda olan insanı seç').click();
  await dialog.getByRole('combobox').fill(son);
  await dialog.getByRole('option', { name: son }).click();
  await dialog.getByRole('button', { name: 'Valideyn əlavə et' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: 'Ləğv et' }).click();

  await panel.getByRole('button', { name: `Əlaqəni götür: ${mother}` }).click();
  await dialog.getByRole('button', { name: 'Əlaqəni götür' }).click();
  await toast(page, 'Əlaqə götürüldü');
  await expect.poll(async () => (await read()).spouses).toHaveLength(0);
  await page.locator('.toast').getByRole('button', { name: 'Geri qaytar' }).click();
  await expect.poll(async () => (await read()).spouses).toHaveLength(1);

  await page.getByRole('button', { name: 'Siyahı', exact: true }).click();
  await expect(page.getByText(`Övladları: ${son}`)).toBeVisible();
});

test('связь родства: правка и прошлая версия', async ({ page, api }) => {
  const a = await api.create('person', { name_az: unique('Baba'), living: 'no' });
  const b = await api.create('person', { name_az: unique('Nəvə'), living: 'no' });
  const link = await api.create('kinship', { kind: 'parent', person_a: a.id, person_b: b.id }, false);
  await page.goto(`/cms/content/kinship/${link.id}`);
  await page.getByRole('button', { name: 'Saytda dərc et' }).click();
  await toast(page, 'Saytda dərc olundu');
  const read = async () => (await site<Person>(page, `/people/${String(a.data.slug)}`)).body;
  expect((await read()).children).toHaveLength(1);
  await page.getByText('Ər-arvad').click();
  await page.getByRole('button', { name: 'Yadda saxla və saytı yenilə' }).click();
  await toast(page, 'sayt yeniləndi');
  expect(await read()).toMatchObject({ children: [], spouses: [{}] });
  await page.goto(`/cms/content/kinship/${link.id}/history`);
  await page.getByRole('button', { name: 'Bu versiyanı qaytar' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bu versiyanı qaytar' }).click();
  await toast(page, 'versiyası qaytarıldı');
  expect((await read()).children).toHaveLength(1);
});
