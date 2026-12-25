import { expect, test } from '@playwright/test';
import { canvasColors, countGl, sceneReady, site } from './site';

test.setTimeout(300_000);

// без видеокарты один кадр на сервере проверок рисуется несколько секунд
const slow = { timeout: 60_000 };

const total = (live: Record<string, number>) => Object.values(live).reduce((a, b) => a + b, 0);

test('без движения: полёта нет, готовый кадр есть', async ({ page }) => {
  await page.goto('/');
  await sceneReady(page);
  await expect.poll(() => canvasColors(page), slow).toBeGreaterThan(20);
  const shot = () =>
    page.evaluate(() => document.querySelector<HTMLCanvasElement>('.hero-canvas canvas')!.toDataURL());
  await page.waitForTimeout(1500);
  const before = await shot();
  await page.waitForTimeout(1500);
  expect(await shot()).toBe(before);
  await expect(page.getByRole('button', { name: 'Uçuşu yenidən göstər' })).toHaveCount(0);
});

test('без WebGL2 остаётся постер и работает поиск', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...a: unknown[]
    ) {
      return type === 'webgl2' ? null : (get as (...x: unknown[]) => unknown).call(this, type, ...a);
    } as typeof get;
  });
  await page.goto('/');
  await page.waitForTimeout(2000);
  await expect(page.locator('.hero canvas')).toHaveCount(0);
  await expect(page.locator('.hero-poster')).toBeVisible();
  await expect(page.getByLabel('Kəndinin adını yaz')).toBeVisible();
});

test('потеря контекста возвращает постер', async ({ page }) => {
  await countGl(page);
  await page.goto('/');
  await sceneReady(page);
  await page.evaluate(() =>
    document
      .querySelector<HTMLCanvasElement>('.hero-canvas canvas')!
      .getContext('webgl2')!
      .getExtension('WEBGL_lose_context')!
      .loseContext(),
  );
  await expect(page.locator('.hero canvas')).toHaveCount(0);
  await expect(page.locator('.hero-poster')).toBeVisible();
  expect(await page.evaluate(() => window.gl.contexts())).toBe(0);
});

test('переходы это перелёты: сцена одна, память не растёт', async ({ page, request, browserName }) => {
  await countGl(page);
  const { villages } = await site(request);
  // подробный снимок приходит после первого кадра: эталон берём, когда он уже в видеопамяти
  let tiles = 0;
  page.on('response', (r) => {
    if (/\/3d\/detail\.\w+\/1_/.test(r.url())) tiles++;
  });
  await page.goto('/');
  const bare = await sceneReady(page).then(() => page.evaluate(() => window.gl.live.Texture!));
  await expect.poll(() => tiles, slow).toBe(16);
  let seen = -1;
  await expect
    .poll(
      async () => {
        const was = seen;
        seen = await page.evaluate(() => window.gl.live.Texture!);
        return seen === was && seen >= bare;
      },
      { ...slow, intervals: [2000] },
    )
    .toBe(true);
  const canvas = await page.locator('.hero-canvas canvas').elementHandle();
  // размер кучи отдаёт только Chromium; объекты видеопамяти считаются везде
  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const heap = async () => {
    if (!cdp) return 0;
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    // то же число, что usedJSHeapSize, но без округления; плюс память массивов
    const use = (await cdp.send('Runtime.getHeapUsage')) as { usedSize: number; backingStorageSize?: number };
    return use.usedSize + (use.backingStorageSize ?? 0);
  };
  const visit = async (slug: string) => {
    const pack = page.waitForResponse((r) => /\/3d\/Q\d+\./.test(r.url()));
    await page.locator('#axtar').fill(villages.find((v) => v.slug === slug)!.name);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/kend/${slug}`);
    await pack;
    // рельеф, снимок и дороги села: ровно три текстуры
    await expect
      .poll(() => page.evaluate(() => window.gl.live.Texture), slow)
      .toBe(home.Texture! + 3);
    const state = await page.evaluate(() => ({ ...window.gl.live }));
    await page.getByRole('link', { name: 'Başqa kənd yaz' }).click();
    await expect(page).toHaveURL('/');
    await expect
      .poll(() => page.evaluate(() => window.gl.live.Texture), { timeout: 30_000 })
      .toBe(home.Texture);
    return state;
  };
  const home = await page.evaluate(() => ({ ...window.gl.live }));
  const names = new Map<string, number>();
  villages.forEach((v) => names.set(v.name, (names.get(v.name) ?? 0) + 1));
  const route = villages.filter((v) => names.get(v.name) === 1).slice(0, 7);

  // прогрев: кэши роутера и движка заполняются на первых переходах
  await visit(route[0]!.slug);
  await visit(route[1]!.slug);
  const heapBefore = await heap();
  const inVillage: number[] = [];
  for (const v of route.slice(2)) inVillage.push(total(await visit(v.slug)));

  expect(new Set(inVillage).size, 'в каждом селе объектов поровну').toBe(1);
  expect(await page.evaluate(() => ({ ...window.gl.live }))).toEqual(home);
  expect(await page.evaluate(() => window.gl.contexts())).toBe(1);
  expect(await page.evaluate((c) => c === document.querySelector('.hero-canvas canvas'), canvas)).toBe(true);
  const grown = ((await heap()) - heapBefore) / 1048576;
  console.log(`куча после десяти перелётов: ${grown.toFixed(1)} МБ, объектов GL ${total(home)}`);
  expect(grown, `куча выросла на ${grown.toFixed(1)} МБ`).toBeLessThan(5);
});

test('уход со сцены освобождает контекст, возврат создаёт один новый', async ({ page }) => {
  await countGl(page);
  await page.goto('/');
  await sceneReady(page);
  for (let i = 0; i < 2; i++) {
    await page.getByRole('link', { name: 'Tarix', exact: true }).click();
    // сразу после появления сцены программная отрисовка держит страницу несколько секунд
    await expect(page).toHaveURL('/tarix', slow);
    await expect.poll(() => page.evaluate(() => window.gl.contexts()), slow).toBe(0);
    await expect(page.locator('canvas')).toHaveCount(0);
    await page.goBack();
    await sceneReady(page);
    expect(await page.evaluate(() => window.gl.contexts())).toBe(1);
  }
});

test.describe('движение включено, видеокарты нет', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('остаётся постер, меню отвечает сразу', async ({ page, request, browserName }) => {
    test.skip(browserName !== 'chromium', 'программную отрисовку просим только у Chromium');
    const { villages } = await site(request);
    await countGl(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(4000); // сцена открывается не позже трёх секунд после загрузки
    await expect(page.locator('.hero-poster')).toBeVisible();
    await expect(page.locator('.hero canvas')).toHaveCount(0);
    expect(await page.evaluate(() => window.gl.contexts())).toBe(0);
    await page.locator('#axtar').fill(villages[0]!.name);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/kend/${villages[0]!.slug}`, { timeout: 2000 });
    await page.getByRole('link', { name: 'Tarix', exact: true }).click({ timeout: 2000 });
    await expect(page).toHaveURL('/tarix', { timeout: 2000 });
  });
});

test('прямой заход в село сразу показывает его в 3D', async ({ page, request }) => {
  const { villages } = await site(request);
  const v = villages[0]!;
  await page.goto(`/kend/${v.slug}`);
  await sceneReady(page);
  await expect(page.locator('.pin[aria-current=page]')).toHaveText(v.name);
  await expect(page.locator('.pin[aria-current=page]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.pin[aria-current=page]')).toBeInViewport();
});

test('лёгкое устройство получает лёгкий комплект', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const files: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/3d/')) files.push(r.url().split('/3d/')[1]!);
  });
  await page.goto('/');
  await sceneReady(page);
  expect(files.filter((f) => /^(relief|sat|shade)-lite\./.test(f))).toHaveLength(3);
  expect(files.filter((f) => /^(relief|sat|shade)\./.test(f))).toEqual([]);
});

test('картины разделов не качаются, пока до них не дошли', async ({ page }) => {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (/\/dusk[-.]/.test(r.url())) seen.push(r.url());
  });
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto('/');
  await page.waitForLoadState('load');
  expect(seen).toEqual([]);
  await page.locator('.dusk').scrollIntoViewIfNeeded();
  await expect.poll(() => seen.length).toBe(1);
});
