import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';

export type Role = 'owner' | 'admin' | 'editor' | 'author' | 'moderator' | 'translator';
export const ROLES: Role[] = ['owner', 'admin', 'editor', 'author', 'moderator', 'translator'];

interface User {
  email: string;
  role: Role;
  password: string;
  totp: string;
}

export function user(role: Role): User {
  // e2e/setup.sh кладёт файл сюда
  const file = process.env.E2E_USERS ?? fileURLToPath(new URL('../../var/e2e-users.json', import.meta.url));
  return (JSON.parse(readFileSync(file, 'utf8')) as User[]).find((u) => u.role === role)!;
}

export const stateFile = (role: Role) => `.auth/${role}.json`;

const STEP = 30_000;
export function totp(secret: string, at = Date.now()): string {
  const bits = [...secret.replace(/[\s=]/g, '')]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / STEP)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const from = mac[19]! & 15;
  return String((mac.readUInt32BE(from) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Код одноразовый: если им уже вошли, ждём следующий. */
export async function login(page: Page, role: Role) {
  const u = user(role);
  await page.getByLabel('E-poçt').fill(u.email);
  await page.getByLabel('Parol', { exact: true }).fill(u.password);
  await page.getByRole('button', { name: 'Davam et' }).click();
  await enterCode(page, u.totp);
}

export async function enterCode(page: Page, secret: string) {
  const code = page.getByLabel('6 rəqəmli kod');
  const refused = page.getByText('Kod uyğun gəlmədi');
  await code.fill(totp(secret));
  await code.press('Enter');
  await expect(code.or(page.getByRole('navigation', { name: 'Menyu' })).first()).toBeVisible();
  if (
    await refused.waitFor({ timeout: 2_000 }).then(
      () => true,
      () => false,
    )
  ) {
    await page.waitForTimeout(STEP - (Date.now() % STEP) + 500);
    await code.fill(totp(secret));
    await code.press('Enter');
  }
  await expect(code).toBeHidden();
}

const API = '/api/cms/v1';

/** Запросы к API от имени роли: подготовить данные, не проходя весь интерфейс. */
export class Api {
  private csrf = '';
  constructor(
    private readonly http: APIRequestContext,
    private readonly origin: string,
  ) {}
  async send<T>(method: string, path: string, data: unknown = {}): Promise<T> {
    if (!this.csrf && method !== 'GET')
      this.csrf = (await this.send<{ csrf: string }>('GET', '/auth/session')).csrf;
    const res = await this.http.fetch(API + path, {
      method,
      headers: { Origin: this.origin, 'X-CSRF-Token': this.csrf },
      ...(method === 'GET' ? {} : { data }),
    });
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return (await res.json()) as T;
  }
  get = <T>(path: string) => this.send<T>('GET', path);
  async create(entity: string, data: object, publish = true, citations: object[] = []): Promise<Item> {
    const it = await this.send<Item>('POST', `/content/${entity}`, { version: 0, data, fact: '', citations });
    return publish ? this.status(entity, it, 'published') : it;
  }
  /** Черновик новой записи с прошлого, упавшего прогона открыл бы окно «вернуть написанное». */
  dropDraft(entity: string) {
    return this.send('DELETE', `/drafts/${entity}/0`);
  }
  status(entity: string, it: Item, status: string) {
    return this.send<Item>('POST', `/content/${entity}/${it.id}/status`, { version: it.version, status });
  }
  save(entity: string, it: Item, set: object) {
    const { version, fact, citations } = it;
    return this.send<Item>('PUT', `/content/${entity}/${it.id}`, {
      version,
      fact,
      citations,
      data: { ...it.data, ...set },
    });
  }
}

export interface Item {
  id: number;
  version: number;
  fact: string;
  status: string;
  citations: object[];
  data: Record<string, unknown>;
}

export const unique = (name: string) =>
  `${name} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

/** Тест от имени роли: test.use({ role: 'author' }). api ходит с той же cookie. */
export const test = base.extend<{ role: Role; api: Api }>({
  role: ['editor', { option: true }],
  storageState: async ({ role }, use) => use(stateFile(role)),
  api: async ({ context, baseURL }, use) => use(new Api(context.request, new URL(baseURL!).origin)),
});

export async function as(browser: import('@playwright/test').Browser, role: Role, baseURL: string) {
  const context = await browser.newContext({ storageState: stateFile(role), baseURL });
  return { context, page: await context.newPage(), api: new Api(context.request, new URL(baseURL).origin) };
}

/** Гость без входа. browser.newContext() без этого унаследовал бы cookie роли. */
export const guest = { storageState: { cookies: [], origins: [] } };

/** Публичное API: то, что увидит читатель. */
export async function site<T>(page: Page, path: string): Promise<{ status: number; body: T }> {
  const res = await page.request.get(`/api/v1${path}`);
  return { status: res.status(), body: (await res.json()) as T };
}

/** Доступность и ширина: серьёзных нарушений нет, страница не шире экрана. */
export async function accessible(page: Page, name = page.url()) {
  await page.waitForLoadState('networkidle');
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const found = bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`);
  expect.soft(found, name).toEqual([]);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(wide, `${name}: страница шире экрана`).toBeLessThanOrEqual(0);
}

export async function toast(page: Page, text: string | RegExp) {
  await expect(page.locator('.toast').filter({ hasText: text }).first()).toBeVisible();
}

export { expect };
