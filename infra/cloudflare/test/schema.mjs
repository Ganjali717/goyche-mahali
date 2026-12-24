// Проверка тел запросов по официальной схеме Cloudflare. schema.json это вырезка
// из github.com/cloudflare/api-schemas, её собирает extract-schema.mjs.
import { readFileSync } from "node:fs";
import Ajv from "ajv/dist/2020.js";

const { operations, components } = JSON.parse(readFileSync(new URL("./schema.json", import.meta.url), "utf8"));
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, discriminator: false });
ajv.addSchema({ $id: "cf", components });
const compiled = operations.map((o) => ({
  ...o,
  re: new RegExp(`^${o.path.replace(/\{[^}]+\}/g, "[^/]+")}$`),
  check: ajv.compile(JSON.parse(JSON.stringify(o.schema).replaceAll('"#/', '"cf#/'))),
}));

export function validate(method, path, body) {
  const o = compiled.find((x) => x.method === method && x.re.test(path));
  if (!o) throw new Error(`в схеме Cloudflare нет ${method} ${path}`);
  let subject = o.part ? body[o.part] : body;
  // Схема требует hostname у каждого правила туннеля, а документация требует,
  // чтобы последнее правило было без него. Верим документации, остальное сверяем.
  if (path.endsWith("/configurations")) {
    const rules = body.config.ingress;
    if (rules.at(-1).hostname) throw new Error("последнее правило туннеля должно ловить всё");
    subject = { config: { ...body.config, ingress: rules.slice(0, -1) } };
  }
  if (!o.check(subject)) {
    const e = o.check.errors.slice(0, 6).map((x) => `${x.instancePath || "/"} ${x.message}`);
    throw new Error(`${method} ${path} не по схеме: ${e.join("; ")}`);
  }
}
