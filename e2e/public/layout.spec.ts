import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { samples } from './site';

test.setTimeout(300_000);

for (const width of [390, 1440])
  test(`axe: нет серьёзных нарушений, ${width} px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const found: string[] = [];
    for (const [name, path] of Object.entries(await samples(request))) {
      await page.goto(path);
      const { violations } = await new AxeBuilder({ page }).analyze();
      for (const v of violations)
        if (v.impact === 'serious' || v.impact === 'critical')
          found.push(`${name}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' '))}`);
    }
    expect(found).toEqual([]);
  });

for (const width of [320, 390, 768, 1440, 1920])
  for (const big of [false, true])
    test(`страница не едет вбок: ${width} px${big ? ', крупный шрифт' : ''}`, async ({
      page,
      request,
      context,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      if (big) await context.addCookies([{ name: 'big', value: '1', url: baseURL! }]);
      const wide: string[] = [];
      for (const path of Object.values(await samples(request))) {
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => document.fonts.ready);
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        if (over > 0) wide.push(`${path} +${over}`);
      }
      expect(wide).toEqual([]);
    });

test('кнопки, поля и ссылки-действия не ниже 48 px', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const small: string[] = [];
  for (const path of Object.values(await samples(request))) {
    await page.goto(path);
    small.push(
      ...(await page
        .locator(
          'button, input:not([type=hidden],[type=checkbox],[tabindex="-1"],.file-input), select, summary, .act, .chip, .button, .tool, .menu a',
        )
        .evaluateAll(
          (els, p) =>
            els
              .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 47.5)
              .map((e) => `${p} ${e.className} ${e.textContent} ${e.getBoundingClientRect().height}`),
          path,
        )),
    );
  }
  expect(small).toEqual([]);
});
