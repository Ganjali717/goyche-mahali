// Клиент API Cloudflare. Чтение свободно, каждое изменение сначала проверяет Guard.
import { Guard } from "./guard.mjs";

export class ApiError extends Error {
  constructor(method, path, status, errors) {
    super(`${method} ${path}: ${status} ${(errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ")}`);
    this.status = status;
  }
}

export class Api {
  guard = new Guard();
  changes = [];

  constructor({ token, base = "https://api.cloudflare.com/client/v4", dry = false, log = console.log, fetch: f = fetch }) {
    if (!token) throw new Error("нет токена Cloudflare");
    Object.assign(this, { base, dry, log, fetch: f });
    // Токен не должен попасть в вывод ошибок и отладки.
    Object.defineProperty(this, "token", { value: token, enumerable: false });
  }

  async #call(method, path, body) {
    const form = body instanceof FormData;
    const res = await this.fetch(this.base + path, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body && !form ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined || form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      if (res.ok) throw new Error(`${method} ${path}: ответ не JSON`);
    }
    if (!res.ok || data.success === false) throw new ApiError(method, path, res.status, data.errors);
    return data;
  }

  async get(path) {
    return (await this.#call("GET", path)).result;
  }

  async getOrNull(path) {
    try {
      return await this.get(path);
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async list(path, pick = (r) => r) {
    const all = [];
    for (let page = 1; ; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const data = await this.#call("GET", `${path}${sep}page=${page}&per_page=50`);
      const items = pick(data.result) ?? [];
      all.push(...items);
      const info = data.result_info;
      const pages = info?.total_pages ?? (info?.total_count ? Math.ceil(info.total_count / (info.per_page || 50)) : 1);
      if (page >= pages || items.length === 0) return all;
    }
  }

  // Возвращает результат или null в режиме просмотра.
  async change(what, method, path, body, guardBody = body) {
    this.guard.check(method, path, guardBody);
    this.changes.push(what);
    this.log(`  ${this.dry ? "будет" : "сделано"}: ${what}`);
    return this.dry ? null : ((await this.#call(method, path, body)).result ?? {});
  }
}

// Совпадают ли поля want с тем, что есть. Лишние поля в have не важны.
export function same(want, have) {
  if (want === have) return true;
  if (Array.isArray(want)) return Array.isArray(have) && want.length === have.length && want.every((w, i) => same(w, have[i]));
  if (want && typeof want === "object") return !!have && typeof have === "object" && Object.keys(want).every((k) => same(want[k], have[k]));
  return false;
}
