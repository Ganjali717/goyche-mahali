import { expect, test } from '@playwright/test';
import { getJson, samples, site } from './site';

test('каждое село отдаёт готовую страницу без JavaScript', async ({ request }) => {
  const { villages } = await site(request);
  expect(villages.length).toBeGreaterThanOrEqual(104);
  for (const v of villages) {
    const res = await request.get(`/kend/${v.slug}`);
    expect(res.status(), v.slug).toBe(200);
    const html = await res.text();
    const body = html.slice(html.indexOf('<div id="root">'), html.indexOf('id="state"'));
    expect(body, v.slug).toContain(`<h1 lang="az">${v.name}</h1>`);
    expect(html, v.slug).toContain(`<title data-head>${v.name} kəndi`);
  }
});

test('каждый тип страницы: один h1, свой заголовок, нет ошибок в консоли', async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  page.on(
    'console',
    (m) => m.type() === 'error' && !/404/.test(m.text()) && errors.push(`${page.url()}: ${m.text()}`),
  );
  for (const [name, path] of Object.entries(await samples(request))) {
    const res = await page.goto(path);
    expect(res!.status(), path).toBe(name === '404' ? 404 : 200);
    await expect(page.locator('h1'), path).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('lang', path.startsWith('/ru') ? 'ru' : 'az');
    await expect(page.locator('main')).toHaveCount(1);
    expect(await page.title(), path).toContain(path.startsWith('/ru') ? 'Гёйчинский махал' : 'Göyçə');
  }
  expect(errors).toEqual([]);
});

test('поиск на главной ведёт в село, ошибка в названии объясняется', async ({ page, request }) => {
  const { villages } = await site(request);
  const v = villages.find((x) => x.slug === 'agkilse') ?? villages[0]!;
  await page.goto('/');
  const input = page.getByLabel('Kəndinin adını yaz');
  await input.fill('qqqq');
  await page.getByRole('button', { name: 'Kəndimə apar' }).click();
  await expect(page.getByText('Bu kənd hələ siyahıda yoxdur')).toBeVisible();
  await input.fill(v.slug === 'agkilse' ? 'AGKILSE' : v.name);
  await input.press('Enter');
  await expect(page).toHaveURL(`/kend/${v.slug}`);
  await expect(page.locator('h1')).toHaveText(v.name);
  await expect(page).toHaveTitle(new RegExp(v.name));
  await page.getByRole('link', { name: 'Başqa kənd yaz' }).click();
  await expect(page).toHaveURL('/');
  await expect(input).toBeFocused();
});

test('район показывает все свои сёла', async ({ page, request }) => {
  const { rayons, villages } = await site(request);
  for (const r of rayons) {
    await page.goto(`/rayon/${r.slug}`);
    await expect(page.locator('h1')).toHaveText(r.name);
    await expect(page.locator('.wall a')).toHaveCount(villages.filter((v) => v.rayon === r.slug).length);
  }
});

test('фильтры людей живут в адресе', async ({ page, request }) => {
  const people = await getJson<{ occupation_az: string; rayon: string }[]>(request, '/people');
  await page.goto('/insanlar');
  await expect(page.locator('.people > li')).toHaveCount(people.length);
  await page.getByRole('button', { name: 'Şair', exact: true }).click();
  await expect(page).toHaveURL(/sahe=/);
  const poets = people.filter((p) => p.occupation_az === 'Şair');
  await expect(page.locator('.people > li')).toHaveCount(poets.length);
  await page.getByLabel('Rayon və ya kənd').selectOption('r:cemberek');
  const both = poets.filter((p) => p.rayon === 'cemberek').length;
  await expect(page.locator('.people > li')).toHaveCount(both);
  await page.reload();
  await expect(page.locator('.people > li')).toHaveCount(both);
  await page.getByLabel('Ad və ya kənd', { exact: true }).fill('qqqq');
  await expect(page.getByText('Heç kim tapılmadı')).toBeVisible();
  await expect(page).toHaveURL(/q=qqqq/);
});

test('непроверенное помечено на списках и на странице человека', async ({ page, request }) => {
  const people = await getJson<{ slug: string; fact: string }[]>(request, '/people');
  const p = people.find((x) => x.fact === 'yoxlanilir')!;
  await page.goto(`/insan/${p.slug}`);
  await expect(page.locator('.badge').first()).toHaveText('Yoxlanılır');
  await page.goto('/insanlar');
  await expect(page.locator('.badge').first()).toHaveText('Yoxlanılır');
});

test('дерево: карточки не накладываются, на телефоне список', async ({ page, request }) => {
  const path = (await samples(request))['Nəsil']!;
  await page.goto(path);
  const boxes = await page.locator('.tree-card').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    }),
  );
  expect(boxes.length).toBeGreaterThan(1);
  boxes.forEach((a, i) =>
    boxes
      .slice(i + 1)
      .forEach((b) => expect(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t).toBe(true)),
  );
  const scale = await page
    .locator('.tree-card')
    .evaluateAll((els) => els.every((e) => e.scrollHeight <= e.clientHeight));
  expect(scale, 'текст помещается в карточку').toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.tree-card').first()).toBeHidden();
  await expect(page.locator('.tree-list .kin-card')).toHaveCount(boxes.length);
  await expect(page.locator('.tree-list .kin-card').first()).toBeVisible();
});

test('на главной род меняется на месте', async ({ page }) => {
  await page.goto('/');
  const chip = page.locator('#nesiller .chip').nth(1);
  const name = await chip.innerText();
  await chip.click();
  await expect(chip).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#nesiller .kin-root b')).toHaveText(name);
  await expect(page).toHaveURL('/');
});

test('история показывает события с пометками', async ({ page }) => {
  await page.goto('/tarix');
  for (const year of ['1918–1920', '1948–1953', '1988'])
    await expect(page.getByRole('heading', { name: year })).toBeVisible();
  await expect(page.locator('.events .badge').first()).toBeVisible();
});

test('крупный шрифт запоминается и приходит с сервера', async ({ page, request }) => {
  const button = page.getByRole('button', { name: 'Böyük şrift' });
  // страница приходит готовой раньше, чем оживает: первый щелчок может прийтись на ещё неживую кнопку
  const turn = (on: boolean) =>
    expect(async () => {
      if ((await button.getAttribute('aria-pressed')) !== String(on)) await button.click();
      await expect(button).toHaveAttribute('aria-pressed', String(on), { timeout: 1_000 });
      // кнопка и сама страница должны говорить одно и то же
      expect(await page.evaluate(() => document.documentElement.hasAttribute('data-big'))).toBe(on);
    }).toPass();
  await page.goto('/tarix');
  await turn(true);
  const size = () =>
    page
      .locator('.events p')
      .first()
      .evaluate((e) => e.getBoundingClientRect().height);
  const big = await size();
  await page.goto('/insanlar');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  const html = await (await request.get('/insanlar', { headers: { cookie: 'big=1' } })).text();
  expect(html).toContain('<html lang="az" data-big>');
  await page.goto('/tarix');
  await turn(false);
  expect(await size()).toBeLessThan(big);
});

test('язык переключается на той же странице', async ({ page }) => {
  await page.goto('/insanlar');
  await page.getByRole('link', { name: 'Ru', exact: true }).click();
  await expect(page).toHaveURL('/ru/insanlar');
  await expect(page.locator('h1')).toHaveText('Люди Гёйчи');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/ru\/insanlar$/);
});

test('клавиатура: первой идёт ссылка к содержанию', async ({ page }) => {
  await page.goto('/insanlar');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Əsas mətnə keç' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});
