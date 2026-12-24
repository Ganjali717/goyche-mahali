import { expect, type APIRequestContext, type Page } from '@playwright/test';

export interface VillageRef {
  slug: string;
  name: string;
  rayon: string;
}
export interface Site {
  rayons: { slug: string; name: string }[];
  villages: VillageRef[];
}

/** Данные берём из того же API, что и сайт: тест не привязан к содержимому базы. */
export async function getJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`/api/v1${path}`);
  expect(res.ok(), path).toBe(true);
  return res.json() as Promise<T>;
}

export const site = (request: APIRequestContext) => getJson<Site>(request, '/site');

/** По одному адресу на каждый тип страницы. */
export async function samples(request: APIRequestContext): Promise<Record<string, string>> {
  const s = await site(request);
  const people = await getJson<{ slug: string }[]>(request, '/people');
  const families = await getJson<{ slug: string; members: number }[]>(request, '/families');
  const big = families.reduce((a, b) => (b.members > a.members ? b : a));
  return {
    'Ana səhifə': '/',
    Rayon: `/rayon/${s.rayons[0]!.slug}`,
    Kənd: `/kend/${s.villages[0]!.slug}`,
    İnsanlar: '/insanlar',
    İnsan: `/insan/${people[0]!.slug}`,
    Nəsillər: '/nesiller',
    Nəsil: `/nesil/${big.slug}`,
    Tarix: '/tarix',
    Mədəniyyət: '/medeniyyet',
    Şivə: '/medeniyyet/sive',
    Mətbəx: '/medeniyyet/metbex',
    Mediateka: '/mediateka',
    Biblioqrafiya: '/mediateka/biblioqrafiya',
    Axtarış: '/axtaris?q=a%C5%9F%C4%B1q',
    Forma: '/xatire',
    'По-русски': '/ru/kend/' + s.villages[0]!.slug,
    404: '/bele-sehife-yoxdur-1',
  };
}

/** Кадр 3D готов: движок загрузился и первый кадр показан. */
export async function sceneReady(page: Page) {
  await expect(page.locator('.hero-live canvas')).toBeAttached({ timeout: 60_000 });
}

/** Картинка рисуется: на холсте много разных цветов, а не одна заливка. */
export function canvasColors(page: Page): Promise<number> {
  return page.evaluate(() => {
    const from = document.querySelector<HTMLCanvasElement>('.hero-canvas canvas')!;
    const to = document.createElement('canvas');
    to.width = to.height = 48;
    const ctx = to.getContext('2d')!;
    ctx.drawImage(from, 0, 0, 48, 48);
    const d = ctx.getImageData(0, 0, 48, 48).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4)
      seen.add(((d[i]! >> 4) << 8) | ((d[i + 1]! >> 4) << 4) | (d[i + 2]! >> 4));
    return seen.size;
  });
}

declare global {
  interface Window {
    gl: { live: Record<string, number>; contexts: () => number };
  }
}

/** Считает живые объекты WebGL и живые контексты. Ставится до загрузки страницы. */
export function countGl(page: Page) {
  return page.addInitScript(() => {
    const live: Record<string, number> = {};
    const contexts: WebGL2RenderingContext[] = [];
    const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const kind of ['Texture', 'Buffer', 'VertexArray', 'Framebuffer', 'Renderbuffer', 'Program']) {
      live[kind] = 0;
      const create = proto[`create${kind}`]!;
      const remove = proto[`delete${kind}`]!;
      proto[`create${kind}`] = function (...a) {
        live[kind]!++;
        return create.apply(this, a);
      };
      proto[`delete${kind}`] = function (...a) {
        if (a[0]) live[kind]!--;
        return remove.apply(this, a);
      };
    }
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
      const c = (get as (...x: unknown[]) => unknown).apply(this, a);
      if (c instanceof WebGL2RenderingContext && !contexts.includes(c)) contexts.push(c);
      return c;
    } as typeof get;
    window.gl = { live, contexts: () => contexts.filter((c) => !c.isContextLost()).length };
  });
}
