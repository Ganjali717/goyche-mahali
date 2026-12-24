// Что должно быть в Cloudflare для одного окружения. Каждая функция читает
// текущее состояние, сравнивает и меняет только отличия.
import { createHash } from "node:crypto";
import { GuardError, PREFIX, assertZone, isOurs } from "./guard.mjs";
import { same } from "./api.mjs";

const DAY = 86400;
export const names = (env) => ({
  tunnel: `${PREFIX}${env}`,
  policy: `${PREFIX}${env}-editors`,
  app: `${PREFIX}${env}-cms`,
  worker: `${PREFIX}${env}-media`,
  widget: `${PREFIX}${env}`,
  dns: `${PREFIX}${env}`,
  buckets: Object.fromEntries(["public", "protected", "masters", "quarantine", "backups"].map((b) => [b, `${PREFIX}${env}-${b}`])),
});

const pending = (kind) => `<${kind} появится после apply>`;
const only = (items, what) => {
  if (items.length > 1) throw new Error(`${what}: найдено несколько с одним именем, разберитесь вручную`);
  return items[0];
};

export async function zone(api, c) {
  assertZone(c.domain);
  const z = (await api.list(`/zones?name=${encodeURIComponent(c.domain)}`)).find((x) => x.name === c.domain);
  if (!z) throw new Error(`зоны ${c.domain} нет в аккаунте или токен её не видит`);
  if (z.account?.id && z.account.id !== c.account) throw new Error(`зона ${c.domain} в другом аккаунте`);
  if (c.host !== c.domain && !c.host.endsWith(`.${c.domain}`)) throw new Error(`${c.host} не относится к ${c.domain}`);
  if (z.status !== "active") api.log(`  внимание: зона ${c.domain} в состоянии ${z.status}, сайт откроется после смены серверов имён`);
  api.guard.ownZone(z.id, z.name);
  return z;
}

export async function buckets(api, c, n) {
  const base = `/accounts/${c.account}/r2/buckets`;
  const have = new Set((await api.list(`${base}?name_contains=${PREFIX}`, (r) => r.buckets)).map((b) => b.name));
  for (const [kind, name] of Object.entries(n.buckets)) {
    const fresh = !have.has(name);
    if (fresh) await api.change(`бакет ${name}`, "POST", base, { name, locationHint: "eeur", storageClass: "Standard" });

    // Наружу файлы идут только через Worker, адрес r2.dev закрыт.
    const managed = fresh ? null : await api.getOrNull(`${base}/${name}/domains/managed`);
    if (managed?.enabled) await api.change(`${name}: закрыть адрес r2.dev`, "PUT", `${base}/${name}/domains/managed`, { enabled: false });

    const rules = [
      {
        id: `${PREFIX}abort-multipart`,
        enabled: true,
        conditions: { prefix: "" },
        abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 7 * DAY } },
      },
    ];
    if (kind === "quarantine")
      rules.push({
        // Только части загрузок. В submission/ лежат присланные читателями файлы, часто
        // единственные: заявка может ждать разбора сколько угодно.
        id: `${PREFIX}expire-upload`,
        enabled: true,
        conditions: { prefix: "upload/" },
        deleteObjectsTransition: { condition: { type: "Age", maxAge: 30 * DAY } },
      });
    // Дневные бэкапы 35 дней, месячные год. Медиа в копии хранятся всегда.
    if (kind === "backups")
      for (const [part, days] of [["db/daily/", 35], ["db/monthly/", 370], ["secrets/", 90]])
        rules.push({
          id: `${PREFIX}expire-${part.replaceAll("/", "-").replace(/-$/, "")}`,
          enabled: true,
          conditions: { prefix: part },
          deleteObjectsTransition: { condition: { type: "Age", maxAge: days * DAY } },
        });
    const current = fresh ? [] : ((await api.getOrNull(`${base}/${name}/lifecycle`))?.rules ?? []);
    if (current.length !== rules.length || !rules.every((r) => same(r, current.find((x) => x.id === r.id))))
      await api.change(`${name}: сроки хранения`, "PUT", `${base}/${name}/lifecycle`, { rules });

    // Взломанный сервер не сможет стереть бэкапы: 30 дней их не удалит и не заменит никто.
    if (kind === "backups") {
      const lock = [{ id: `${PREFIX}lock-db`, enabled: true, prefix: "db/", condition: { type: "Age", maxAgeSeconds: 30 * DAY } }];
      const locked = fresh ? [] : ((await api.getOrNull(`${base}/${name}/lock`))?.rules ?? []);
      if (locked.length !== lock.length || !same(lock, locked)) await api.change(`${name}: запрет удаления на 30 дней`, "PUT", `${base}/${name}/lock`, { rules: lock });
    }
  }
}

export async function access(api, c, n) {
  const org = await api.getOrNull(`/accounts/${c.account}/access/organizations`);
  if (!org?.auth_domain)
    throw new Error("Zero Trust в аккаунте не включён. Откройте Zero Trust в панели и выберите имя команды, это делается один раз");
  if (c.editors.length === 0) throw new Error("EDITORS пуст: никто не сможет войти в CMS");

  const base = `/accounts/${c.account}/access`;
  const policy = {
    name: n.policy,
    decision: "allow",
    include: c.editors.map((email) => ({ email: { email } })),
    session_duration: "12h",
  };
  const foundPolicy = only((await api.list(`${base}/policies`)).filter((p) => p.name === n.policy), "политика Access");
  let policyId = foundPolicy?.id;
  if (!foundPolicy) policyId = (await api.change(`политика Access ${n.policy}: ${c.editors.length} адр.`, "POST", `${base}/policies`, policy))?.id;
  else {
    api.guard.own(policyId, foundPolicy.name);
    if (!same(policy, foundPolicy)) await api.change(`политика Access ${n.policy}: ${c.editors.length} адр.`, "PUT", `${base}/policies/${policyId}`, policy);
  }

  // Маска /cms/* не закрывает сам /cms, поэтому пути названы по два раза.
  const app = {
    name: n.app,
    type: "self_hosted",
    domain: `${c.host}/cms`,
    destinations: ["/cms", "/cms/*", "/api/cms", "/api/cms/*"].map((p) => ({ type: "public", uri: c.host + p })),
    session_duration: "12h",
    app_launcher_visible: false,
    http_only_cookie_attribute: true,
    same_site_cookie_attribute: "lax",
    options_preflight_bypass: false,
  };
  const withPolicy = { ...app, policies: [{ id: policyId ?? pending("политика"), precedence: 1 }] };
  const found = only((await api.list(`${base}/apps`)).filter((a) => a.name === n.app), "приложение Access");
  let aud = found?.aud;
  if (!found) aud = (await api.change(`приложение Access ${n.app}`, "POST", `${base}/apps`, withPolicy))?.aud;
  else {
    api.guard.own(found.id, found.name);
    if (!same(app, found) || !(found.policies ?? []).some((p) => p.id === policyId) || found.policies.length !== 1)
      await api.change(`приложение Access ${n.app}`, "PUT", `${base}/apps/${found.id}`, withPolicy);
  }
  return { aud: aud ?? pending("приложение"), team: org.auth_domain.replace(/\.cloudflareaccess\.com$/, "") };
}

export async function tunnel(api, c, n, acc) {
  const base = `/accounts/${c.account}/cfd_tunnel`;
  const found = only((await api.list(`${base}?is_deleted=false&name=${n.tunnel}`)).filter((t) => t.name === n.tunnel && !t.deleted_at), "туннель");
  const id = found?.id ?? (await api.change(`туннель ${n.tunnel}`, "POST", base, { name: n.tunnel, config_src: "cloudflare" }))?.id;
  if (id) api.guard.own(id, n.tunnel);

  const service = "http://caddy:8080";
  const config = {
    ingress: [
      // Второй замок: cloudflared сам проверяет пропуск Access. Если приложение
      // Access случайно удалят, CMS закроется, а не откроется всем.
      {
        hostname: c.host,
        path: "^/(cms|api/cms)(/|$)",
        service,
        originRequest: { access: { required: true, teamName: acc.team, audTag: [acc.aud] } },
      },
      { hostname: c.host, service },
      { service: "http_status:404" },
    ],
  };
  if (!id) {
    api.log(`  будет: маршруты туннеля ${n.tunnel}`);
    return { id: null, token: null };
  }
  const current = found ? await api.getOrNull(`${base}/${id}/configurations`) : null;
  const have = current?.config?.ingress ?? [];
  if (!same(config.ingress, have) || have.some((r, i) => i > 0 && r.originRequest?.access))
    await api.change(`маршруты туннеля ${n.tunnel}`, "PUT", `${base}/${id}/configurations`, { config });
  return { id, token: api.dry ? null : await api.get(`${base}/${id}/token`) };
}

export async function dns(api, c, n, z, tunnelId) {
  const base = `/zones/${z.id}/dns_records`;
  const at = (await api.list(`${base}?name=${encodeURIComponent(c.host)}`)).filter((r) => ["A", "AAAA", "CNAME"].includes(r.type));
  const foreign = at.filter((r) => !isOurs(r.comment));
  if (foreign.length)
    throw new GuardError(`на ${c.host} уже есть запись ${foreign.map((r) => `${r.type} ${r.content}`).join(", ")}, её создавали не мы. Уберите её сами, если она не нужна`);
  const want = { type: "CNAME", name: c.host, content: `${tunnelId ?? pending("туннель")}.cfargotunnel.com`, proxied: true, ttl: 1, comment: n.dns };
  const have = only(at, "запись DNS");
  if (!have) await api.change(`DNS ${c.host} → туннель`, "POST", base, want);
  else {
    api.guard.own(have.id, have.comment);
    if (!same(want, have)) await api.change(`DNS ${c.host} → туннель`, "PUT", `${base}/${have.id}`, want);
  }
}

export async function worker(api, c, n, z, code) {
  const metadata = {
    main_module: "media.mjs",
    compatibility_date: "2026-08-01",
    bindings: [
      { type: "r2_bucket", name: "PUBLIC", bucket_name: n.buckets.public },
      { type: "r2_bucket", name: "PROTECTED", bucket_name: n.buckets.protected },
      { type: "secret_text", name: "MEDIA_SIGNING_KEY", text: c.signingKey },
    ],
  };
  // Секрет обратно не прочитать, поэтому сравниваем отпечаток всего вместе.
  const hash = createHash("sha256").update(JSON.stringify([code, metadata])).digest("hex").slice(0, 32);
  metadata.tags = [`${PREFIX}${hash}`];
  const base = `/accounts/${c.account}/workers/scripts`;
  const have = (await api.get(base)).find((s) => s.id === n.worker);
  if (!have?.tags?.includes(metadata.tags[0])) {
    const form = new FormData();
    form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    form.set("media.mjs", new Blob([code], { type: "application/javascript+module" }), "media.mjs");
    await api.change(`Worker ${n.worker}`, "PUT", `${base}/${n.worker}`, form, {});
  }

  const routes = `/zones/${z.id}/workers/routes`;
  const want = { pattern: `${c.host}/media/*`, script: n.worker };
  const at = (await api.get(routes)).find((r) => r.pattern === want.pattern);
  if (!at) await api.change(`маршрут ${want.pattern} → Worker`, "POST", routes, want);
  else if (at.script !== want.script) {
    api.guard.own(at.id, at.script, "маршрут Worker");
    await api.change(`маршрут ${want.pattern} → Worker`, "PUT", `${routes}/${at.id}`, want);
  }
}

export async function turnstile(api, c, n) {
  const base = `/accounts/${c.account}/challenges/widgets`;
  const want = { name: n.widget, domains: [c.host], mode: "managed" };
  const found = only((await api.list(base)).filter((w) => w.name === n.widget), "виджет Turnstile");
  if (!found) {
    const w = await api.change(`виджет Turnstile ${n.widget}`, "POST", base, want);
    return { sitekey: w?.sitekey, secret: w?.secret };
  }
  api.guard.own(found.sitekey, found.name);
  if (!same(want, found)) await api.change(`виджет Turnstile ${n.widget}`, "PUT", `${base}/${found.sitekey}`, want);
  return { sitekey: found.sitekey, secret: (await api.get(`${base}/${found.sitekey}`)).secret };
}

// Правила одни на всю зону: бесплатный план даёт 5 своих правил WAF и 1 ограничение частоты.
export const zoneRules = {
  http_request_firewall_custom: [
    {
      ref: `${PREFIX}waf-probes`,
      description: "Перебор чужих уязвимостей: таких адресов у сайта нет",
      expression:
        '(ends_with(lower(http.request.uri.path), ".php")) or (lower(http.request.uri.path) contains "/wp-") or (lower(http.request.uri.path) contains "/.env") or (lower(http.request.uri.path) contains "/.git") or (lower(http.request.uri.path) contains "/cgi-bin")',
      action: "block",
      enabled: true,
    },
    {
      ref: `${PREFIX}waf-methods`,
      description: "Методы, которые сайт не использует",
      expression: 'not http.request.method in {"GET" "HEAD" "POST" "PUT" "PATCH" "DELETE" "OPTIONS"}',
      action: "block",
      enabled: true,
    },
  ],
  http_ratelimit: [
    {
      ref: `${PREFIX}rate-api`,
      description: "Не больше 100 запросов к API за 10 секунд с одного адреса",
      expression: 'starts_with(http.request.uri.path, "/api/")',
      action: "block",
      ratelimit: { characteristics: ["ip.src", "cf.colo.id"], period: 10, requests_per_period: 100, mitigation_timeout: 10 },
      enabled: true,
    },
  ],
  http_request_cache_settings: [
    {
      ref: `${PREFIX}cache-bypass`,
      description: "CMS и API не кэшируются никогда",
      expression: '(starts_with(http.request.uri.path, "/api/")) or (http.request.uri.path eq "/cms") or (starts_with(http.request.uri.path, "/cms/"))',
      action: "set_cache_settings",
      action_parameters: { cache: false },
      enabled: true,
    },
    {
      ref: `${PREFIX}cache-assets`,
      description: "Файлы сборки: имя меняется вместе с содержимым",
      expression: 'starts_with(http.request.uri.path, "/assets/")',
      action: "set_cache_settings",
      action_parameters: { cache: true, edge_ttl: { mode: "respect_origin" }, browser_ttl: { mode: "respect_origin" } },
      enabled: true,
    },
  ],
};

export const zoneSettings = { always_use_https: "on", min_tls_version: "1.2", automatic_https_rewrites: "on" };

export async function zoneWide(api, c, z) {
  // Настройки действуют на всю зону. Если в ней живёт чужой сайт, не лезем.
  const foreign = (await api.list(`/zones/${z.id}/dns_records`)).filter((r) => ["A", "AAAA", "CNAME"].includes(r.type) && r.proxied && !isOurs(r.comment));
  if (foreign.length)
    throw new GuardError(`в зоне ${z.name} есть чужие сайты: ${foreign.map((r) => r.name).join(", ")}. WAF, кэш и TLS не меняю`);

  for (const [id, value] of Object.entries(zoneSettings)) {
    const have = await api.get(`/zones/${z.id}/settings/${id}`);
    if (have.value !== value) await api.change(`${id} = ${value}`, "PATCH", `/zones/${z.id}/settings/${id}`, { value });
  }

  for (const [phase, rules] of Object.entries(zoneRules)) {
    const set = await api.getOrNull(`/zones/${z.id}/rulesets/phases/${phase}/entrypoint`);
    if (!set) {
      await api.change(`${phase}: ${rules.length} прав.`, "POST", `/zones/${z.id}/rulesets`, {
        name: `${PREFIX}${phase.replaceAll("_", "-")}`,
        kind: "zone",
        phase,
        rules,
      });
      continue;
    }
    for (const rule of rules) {
      const have = (set.rules ?? []).find((r) => r.ref === rule.ref);
      if (!have) await api.change(`правило ${rule.ref}`, "POST", `/zones/${z.id}/rulesets/${set.id}/rules`, rule);
      else if (!same(rule, have)) {
        api.guard.own(have.id, have.ref);
        await api.change(`правило ${rule.ref}`, "PATCH", `/zones/${z.id}/rulesets/${set.id}/rules/${have.id}`, rule);
      }
    }
  }
}
