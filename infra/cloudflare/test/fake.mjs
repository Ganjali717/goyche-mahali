// Поддельный API Cloudflare в памяти: ровно те ответы, которые нужны нашему коду.
// Каждый запрос с телом сверяется с официальной схемой (schema.json).
import { createHash } from "node:crypto";
import { validate } from "./schema.mjs";

export const ACCOUNT = "a".repeat(32);
export const ZONE = "z".repeat(32);

export class Fake {
  log = [];
  n = 0;
  constructor() {
    // Соседний проект в том же аккаунте.
    this.db = {
      tunnels: [{ id: "t-foreign", name: "goycheashig", config: { ingress: [{ service: "http://web:80" }] } }],
      policies: [{ id: "p-foreign", name: "ashig-editors", decision: "allow", include: [] }],
      apps: [{ id: "a-foreign", name: "ashig-cms", aud: "aud-foreign", policies: [{ id: "p-foreign" }] }],
      buckets: { "goycheashig-media": { lifecycle: { rules: [] }, managed: { enabled: true } } },
      scripts: { "ashig-media": { tags: [] } },
      widgets: [{ sitekey: "w-foreign", name: "goycheashig", secret: "s" }],
      routes: [],
      dns: [{ id: "d-mx", type: "MX", name: "goychemahali.az", content: "mail" }],
      settings: { always_use_https: "off", min_tls_version: "1.0", automatic_https_rewrites: "on", ssl: "full" },
      rulesets: {},
      org: { auth_domain: "neighbour.cloudflareaccess.com", name: "Neighbour" },
      zones: [{ id: ZONE, name: "goychemahali.az", status: "active", account: { id: ACCOUNT } }],
    };
  }
  id(p) {
    return `${p}-${++this.n}`;
  }
  fetch = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/client\/v4/, "");
    const { method } = init;
    let body = init.body;
    if (init.headers.Authorization !== "Bearer test-token") return reply(403, null, [{ code: 9109, message: "Invalid access token" }]);
    if (typeof body === "string") body = JSON.parse(body);
    if (body instanceof FormData) body = { metadata: JSON.parse(await body.get("metadata").text()), code: await body.get("media.mjs").text() };
    if (method !== "GET") {
      this.log.push(`${method} ${path}`);
      validate(method, path, body);
    }
    const r = this.route(method, path, u.searchParams, body);
    return r === undefined ? reply(404, null, [{ code: 10000, message: `нет ${method} ${path}` }]) : reply(200, r);
  };
  route(method, path, q, body) {
    const d = this.db;
    const p = path.split("/").slice(1).map(decodeURIComponent);
    const crud = (list, id, make) => {
      if (method === "GET") return id ? list.find((x) => (x.id ?? x.sitekey) === id) : list;
      if (method === "POST") {
        const o = { ...body, ...make() };
        list.push(o);
        return o;
      }
      if (method === "PUT") return Object.assign(list.find((x) => (x.id ?? x.sitekey) === id), body);
    };
    if (p[0] === "zones" && p.length === 1) return d.zones.filter((z) => z.name === q.get("name"));
    if (p[0] === "accounts") {
      const [, , a, b, c, e] = p;
      if (a === "cfd_tunnel") {
        const t = d.tunnels.find((x) => x.id === b);
        if (c === "configurations") {
          if (method === "PUT") t.config = structuredClone(body.config);
          return { config: t.config ?? null };
        }
        if (c === "token") return `token-${b}`;
        return crud(q.get("name") ? d.tunnels.filter((x) => x.name === q.get("name")) : d.tunnels, b, () => ({ id: this.id("t"), deleted_at: null }));
      }
      if (a === "access") {
        if (b === "organizations") return d.org ?? undefined;
        if (b === "policies") return crud(d.policies, c, () => ({ id: this.id("p") }));
        if (b === "apps") return crud(d.apps, c, () => ({ id: this.id("a"), aud: createHash("sha256").update(String(this.n)).digest("hex") }));
      }
      if (a === "r2") {
        if (!c) {
          if (method === "POST") d.buckets[body.name] = { lifecycle: { rules: [] }, managed: { enabled: false } };
          return method === "POST" ? { name: body.name } : { buckets: Object.keys(d.buckets).filter((x) => x.includes(q.get("name_contains"))).map((name) => ({ name })) };
        }
        const bucket = d.buckets[c];
        if (e === "lifecycle") return method === "PUT" ? (bucket.lifecycle = body) && {} : bucket.lifecycle;
        if (e === "lock") return method === "PUT" ? (bucket.lock = body) && {} : bucket.lock;
        if (e === "domains") return method === "PUT" ? Object.assign(bucket.managed, body) : bucket.managed;
      }
      if (a === "workers") {
        if (method === "PUT") return (d.scripts[c] = { ...body.metadata, code: body.code });
        return Object.entries(d.scripts).map(([id, s]) => ({ id, tags: s.tags }));
      }
      if (a === "challenges") {
        const r = crud(d.widgets, c, () => ({ sitekey: this.id("w"), secret: `widget-secret-${this.n}` }));
        return Array.isArray(r) ? r.map(({ secret: _, ...x }) => x) : r;
      }
    }
    if (p[0] === "zones") {
      const [, , a, b, c, e, f] = p;
      if (a === "dns_records") return crud(q.get("name") ? Object.assign(d.dns.filter((x) => x.name === q.get("name")), { push: (o) => d.dns.push(o) }) : d.dns, b, () => ({ id: this.id("d") }));
      if (a === "workers") return crud(d.routes, c, () => ({ id: this.id("r") }));
      if (a === "settings") {
        if (method === "PATCH") d.settings[b] = body.value;
        return { id: b, value: d.settings[b] };
      }
      if (a === "rulesets") {
        if (b === "phases") return d.rulesets[c];
        if (method === "POST" && !b) return (d.rulesets[body.phase] = { ...body, id: this.id("rs"), rules: body.rules.map((r) => ({ ...r, id: this.id("rule") })) });
        const set = Object.values(d.rulesets).find((s) => s.id === b);
        if (c === "rules" && method === "POST") return set.rules.push({ ...body, id: this.id("rule") }) && set;
        if (c === "rules" && method === "PATCH") return Object.assign(set.rules.find((r) => r.id === e), body) && set;
      }
    }
    return undefined;
  }
}

const reply = (status, result, errors = []) =>
  new Response(JSON.stringify({ success: status < 400, result, errors, result_info: { page: 1, total_pages: 1 } }), { status });
