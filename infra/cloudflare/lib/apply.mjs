import * as r from "./resources.mjs";

export function config(env, src) {
  if (!["staging", "prod"].includes(env)) throw new Error("окружение: staging или prod");
  const need = (k, re, hint) => {
    const v = (src[k] ?? "").trim();
    if (!re.test(v)) throw new Error(`${k}: ${hint}`);
    return v;
  };
  const host = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
  return {
    env,
    account: need("CF_ACCOUNT_ID", /^[0-9a-f]{32}$/, "32 символа, видны в адресе панели Cloudflare"),
    domain: need("CF_ZONE", host, "домен зоны, например goychemahali.az"),
    host: need("SITE_HOST", host, "адрес сайта без https://"),
    signingKey: need("MEDIA_SIGNING_KEY", /^[A-Za-z0-9+/]{43}=$/, "32 байта в base64"),
    editors: (src.EDITORS ?? "").split(/[\s,]+/).filter(Boolean).map((e) => {
      if (!/^[^@\s"]+@[^@\s"]+\.[^@\s"]+$/.test(e)) throw new Error("EDITORS: есть строка, не похожая на почту");
      return e.toLowerCase();
    }),
  };
}

export async function apply(api, c, code) {
  const n = r.names(c.env);
  const step = async (title, fn) => {
    api.log(`== ${title}`);
    return fn();
  };
  const z = await step("зона", () => r.zone(api, c));
  await step("R2", () => r.buckets(api, c, n));
  const acc = await step("Access", () => r.access(api, c, n));
  const t = await step("Tunnel", () => r.tunnel(api, c, n, acc));
  const widget = await step("Turnstile", () => r.turnstile(api, c, n));
  await step("Worker", () => r.worker(api, c, n, z, code));
  await step("WAF, кэш, TLS", () => r.zoneWide(api, c, z));
  // DNS последним: сайт открывается, когда всё остальное уже на месте.
  await step("DNS", () => r.dns(api, c, n, z, t.id));
  return { TUNNEL_TOKEN: t.token, TURNSTILE_SITE_KEY: widget.sitekey, TURNSTILE_SECRET_KEY: widget.secret, buckets: n.buckets };
}
