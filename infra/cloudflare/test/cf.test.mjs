import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Api } from "../lib/api.mjs";
import { apply, config } from "../lib/apply.mjs";
import { Guard, GuardError, PREFIX } from "../lib/guard.mjs";
import { ACCOUNT, Fake, ZONE } from "./fake.mjs";

const code = readFileSync(new URL("../worker/media.mjs", import.meta.url), "utf8");
const src = {
  CF_ACCOUNT_ID: ACCOUNT,
  CF_ZONE: "goychemahali.az",
  SITE_HOST: "staging.goychemahali.az",
  MEDIA_SIGNING_KEY: randomBytes(32).toString("base64"),
  EDITORS: "a@example.com, B@example.com",
};
const run = async (fake, { dry = false, env = "staging", over = {} } = {}) => {
  const out = [];
  const api = new Api({ token: "test-token", dry, fetch: fake.fetch, log: (l) => out.push(l) });
  const result = await apply(api, config(env, { ...src, ...over }), code);
  return { api, result, out: out.join("\n") };
};
const foreign = (db) =>
  JSON.stringify([
    db.tunnels.filter((x) => !x.name.startsWith(PREFIX)), db.policies.filter((x) => !x.name.startsWith(PREFIX)),
    db.apps.filter((x) => !x.name.startsWith(PREFIX)), db.widgets.filter((x) => !x.name.startsWith(PREFIX)),
    db.buckets["goycheashig-media"], db.scripts["ashig-media"], db.dns.filter((x) => !x.comment), db.org,
    Object.values(db.rulesets).flatMap((s) => s.rules.filter((r) => !r.ref?.startsWith(PREFIX))),
  ]);

test("plan ничего не меняет, apply создаёт, второй apply: 0 изменений, сосед цел", async () => {
  const fake = new Fake();
  const before = JSON.stringify(fake.db);
  const plan = await run(fake, { dry: true });
  assert.equal(JSON.stringify(fake.db), before);
  assert.equal(fake.log.length, 0);
  assert.ok(plan.api.changes.length > 15);

  const neighbour = foreign(fake.db);
  const first = await run(fake);
  assert.match(first.result.TUNNEL_TOKEN, /^token-/);
  assert.match(first.result.TURNSTILE_SECRET_KEY, /^widget-secret/);
  assert.equal(foreign(fake.db), neighbour);

  const second = await run(fake);
  assert.deepEqual(second.api.changes, []);
  assert.equal(second.result.TURNSTILE_SECRET_KEY, first.result.TURNSTILE_SECRET_KEY);

  // prod рядом со staging: своё создаёт, чужое и staging не трогает
  const staging = JSON.stringify([fake.db.apps[1], fake.db.tunnels[1], fake.db.scripts[`${PREFIX}staging-media`]]);
  await run(fake, { env: "prod", over: { SITE_HOST: "goychemahali.az" } });
  assert.equal(JSON.stringify([fake.db.apps[1], fake.db.tunnels[1], fake.db.scripts[`${PREFIX}staging-media`]]), staging);
  assert.equal(foreign(fake.db), neighbour);
  assert.deepEqual((await run(fake)).api.changes, []);
  assert.equal(fake.log.filter((l) => l.startsWith("DELETE")).length, 0);
});

test("CMS закрыта дважды: приложением Access и проверкой в туннеле", async () => {
  const fake = new Fake();
  await run(fake);
  const app = fake.db.apps.find((a) => a.name === `${PREFIX}staging-cms`);
  assert.deepEqual(app.destinations.map((d) => d.uri), ["/cms", "/cms/*", "/api/cms", "/api/cms/*"].map((p) => `staging.goychemahali.az${p}`));
  assert.equal(app.policies[0].id, fake.db.policies.find((p) => p.name === `${PREFIX}staging-editors`).id);
  const [cms, site, rest] = fake.db.tunnels.find((t) => t.name === `${PREFIX}staging`).config.ingress;
  assert.deepEqual(cms.originRequest.access, { required: true, teamName: "neighbour", audTag: [app.aud] });
  assert.equal(site.originRequest, undefined);
  assert.equal(rest.service, "http_status:404");
  const re = new RegExp(cms.path);
  for (const p of ["/cms", "/cms/", "/cms/people/1", "/api/cms", "/api/cms/v1/people"]) assert.match(p, re);
  for (const p of ["/", "/cmsx", "/kend/cms", "/api/v1/villages", "/api/cmsx"]) assert.doesNotMatch(p, re);
});

test("сами удаляются только части загрузок, файлы людей никогда", async () => {
  const fake = new Fake();
  await run(fake);
  const n = `${PREFIX}staging-`;
  const doomed = (bucket, key) =>
    fake.db.buckets[n + bucket].lifecycle.rules.some((r) => r.enabled && r.deleteObjectsTransition && key.startsWith(r.conditions.prefix ?? ""));
  assert.ok(doomed("quarantine", "upload/6f1c/00001"));
  for (const key of ["submission/12/foto.jpg", "submission", "s", "другое"]) assert.ok(!doomed("quarantine", key), key);
  for (const b of ["public", "protected", "masters"]) for (const key of ["upload/x", "2026/a.jpg"]) assert.ok(!doomed(b, key), `${b}/${key}`);
});

test("отклонения исправляются, чужие правила в наборе остаются", async () => {
  const fake = new Fake();
  fake.db.rulesets.http_request_firewall_custom = { id: "rs-old", phase: "http_request_firewall_custom", rules: [{ id: "x", ref: "someone", action: "log", expression: "true" }] };
  await run(fake);
  const n = foreign(fake.db);
  assert.match(n, /someone/);
  fake.db.rulesets.http_request_firewall_custom.rules.find((r) => r.ref === `${PREFIX}waf-probes`).enabled = false;
  fake.db.buckets[`${PREFIX}staging-masters`].managed.enabled = true;
  fake.db.tunnels.find((t) => t.name === `${PREFIX}staging`).config.ingress[0].originRequest = {};
  const { api } = await run(fake);
  assert.equal(api.changes.length, 3);
  assert.equal(foreign(fake.db), n);
  assert.equal(fake.db.buckets["goycheashig-media"].managed.enabled, true);
});

test("чужая запись DNS, чужой Worker на маршруте, чужой сайт в зоне: отказ", async () => {
  const dns = new Fake();
  dns.db.dns.push({ id: "d1", type: "A", name: "staging.goychemahali.az", content: "192.0.2.1", proxied: false });
  await assert.rejects(run(dns), GuardError);

  const route = new Fake();
  route.db.routes.push({ id: "r1", pattern: "staging.goychemahali.az/media/*", script: "ashig-media" });
  await assert.rejects(run(route), GuardError);
  assert.equal(route.db.routes[0].script, "ashig-media");

  const site = new Fake();
  site.db.dns.push({ id: "d2", type: "A", name: "blog.goychemahali.az", content: "192.0.2.1", proxied: true });
  await assert.rejects(run(site), /чужие сайты/);
  assert.equal(site.db.settings.min_tls_version, "1.0");
  assert.ok(!site.log.some((l) => /settings|rulesets/.test(l)));

  const zone = new Fake();
  zone.db.zones.push({ id: "f".repeat(32), name: "goycheashig.az", status: "active", account: { id: ACCOUNT } });
  await assert.rejects(run(zone, { over: { CF_ZONE: "goycheashig.az", SITE_HOST: "x.goycheashig.az" } }), /другому проекту/);
  assert.equal(zone.log.length, 0);
});

test("Guard: только разрешённые изменения и только наши имена", () => {
  const g = new Guard();
  const acc = `/accounts/${ACCOUNT}`;
  const no = (...a) => assert.throws(() => g.check(...a), GuardError, a.slice(0, 2).join(" "));
  for (const m of ["DELETE"]) for (const p of [`${acc}/r2/buckets/${PREFIX}x`, `${acc}/cfd_tunnel/t1`, `/zones/${ZONE}`]) no(m, p);
  no("POST", `${acc}/r2/buckets`, { name: "goycheashig-media" });
  no("POST", `${acc}/r2/buckets`, { name: PREFIX });
  no("POST", `${acc}/r2/buckets`, { name: `x-${PREFIX}media` });
  no("PUT", `${acc}/r2/buckets/goycheashig-media/lifecycle`, { rules: [] });
  no("PUT", `${acc}/workers/scripts/ashig-media`, {});
  no("PUT", `${acc}/workers/scripts/${PREFIX}x%2F..%2Fashig/extra`, {});
  no("PUT", `${acc}/access/apps/a-foreign`, { name: `${PREFIX}staging-cms` }); // чужой id под нашим именем
  no("PUT", `${acc}/cfd_tunnel/t-foreign/configurations`, {});
  no("PATCH", `/zones/${ZONE}/settings/ssl`, { value: "off" }); // зона ещё не опознана
  no("POST", "/zones", { name: `${PREFIX}x` });
  no("POST", "/user/tokens", { name: `${PREFIX}x` });
  no("PUT", `${acc}/access/organizations`, { name: `${PREFIX}x` });
  assert.throws(() => g.own("a", "ashig-cms"), GuardError);
  assert.throws(() => g.ownZone("z", "goycheashig.az"), GuardError);
  assert.throws(() => g.ownZone("z", "www.goycheashig.az"), GuardError);
  g.ownZone(ZONE, "goychemahali.az");
  no("POST", `/zones/${ZONE}/rulesets`, { name: `${PREFIX}x`, rules: [{ ref: "someone" }] });
  no("POST", `/zones/${ZONE}/dns_records`, { name: "www", comment: "" });
  g.check("PUT", `${acc}/r2/buckets/${PREFIX}staging-public/lifecycle`, {});
});

test("настройки: понятный отказ, токен не попадает в ошибки", async () => {
  for (const bad of [{ CF_ACCOUNT_ID: "x" }, { SITE_HOST: "https://a.az" }, { MEDIA_SIGNING_KEY: "c2hvcnQ=" }, { EDITORS: "не почта" }])
    assert.throws(() => config("staging", { ...src, ...bad }));
  assert.throws(() => config("dev", src));
  await assert.rejects(run(new Fake(), { over: { EDITORS: "" } }), /EDITORS пуст/);
  await assert.rejects(run(new Fake(), { over: { SITE_HOST: "staging.other.az" } }), /не относится/);
  const noOrg = new Fake();
  noOrg.db.org = null;
  await assert.rejects(run(noOrg), /Zero Trust/);
  const api = new Api({ token: "very-secret", fetch: new Fake().fetch, log() {} });
  await assert.rejects(api.get("/zones"), (e) => !String(e.stack).includes("very-secret") && e.status === 403);
  assert.ok(!JSON.stringify(api).includes("very-secret"));
});
