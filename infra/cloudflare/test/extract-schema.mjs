// node test/extract-schema.mjs <openapi.json из cloudflare/api-schemas> > test/schema.json
import { readFileSync } from "node:fs";
const doc = JSON.parse(readFileSync(process.argv[2], "utf8"));
const A = "/accounts/{account_id}";
const Z = "/zones/{zone_id}";
const wanted = [
  ["POST", `${A}/cfd_tunnel`], ["PUT", `${A}/cfd_tunnel/{tunnel_id}/configurations`],
  ["POST", `${A}/access/policies`], ["PUT", `${A}/access/policies/{policy_id}`],
  ["POST", `${A}/access/apps`], ["PUT", `${A}/access/apps/{app_id}`],
  ["POST", `${A}/r2/buckets`], ["PUT", `${A}/r2/buckets/{bucket_name}/lifecycle`], ["PUT", `${A}/r2/buckets/{bucket_name}/domains/managed`],
  ["PUT", `${A}/r2/buckets/{bucket_name}/lock`],
  ["PUT", `${A}/workers/scripts/{script_name}`, "metadata"],
  ["POST", `${A}/challenges/widgets`], ["PUT", `${A}/challenges/widgets/{sitekey}`],
  ["POST", `${Z}/workers/routes`], ["PUT", `${Z}/workers/routes/{route_id}`],
  ["POST", `${Z}/dns_records`], ["PUT", `${Z}/dns_records/{dns_record_id}`],
  ["POST", `${Z}/rulesets`], ["POST", `${Z}/rulesets/{ruleset_id}/rules`], ["PATCH", `${Z}/rulesets/{ruleset_id}/rules/{rule_id}`],
  ["PATCH", `${Z}/settings/{setting_id}`],
];
const components = {};
const at = (ref) => ref.slice(2).split("/").reduce((o, k) => o[k.replaceAll("~1", "/").replaceAll("~0", "~")], doc);
function clean(x) {
  if (Array.isArray(x)) return x.map(clean);
  if (!x || typeof x !== "object") return x;
  const o = {};
  for (const [k, v] of Object.entries(x)) {
    if (["description", "example", "examples", "title", "externalDocs", "discriminator"].includes(k) && typeof v !== "object") continue;
    if (["example", "examples", "discriminator"].includes(k) || k.startsWith("x-")) continue;
    // Эти поля назначает сам Cloudflare, в схеме запроса они обязательны по ошибке.
    if (k === "required" && Array.isArray(v)) {
      o[k] = v.filter((f) => !["id", "version", "last_updated"].includes(f));
      continue;
    }
    if (k === "$ref") {
      const [, , group, name] = v.split("/");
      components[group] ??= {};
      if (!components[group][name]) {
        components[group][name] = {};
        components[group][name] = clean(at(v));
      }
    }
    // В схеме Cloudflare варианты oneOf местами пересекаются, строгое «ровно один» врёт.
    o[k === "oneOf" ? "anyOf" : k] = clean(v);
  }
  return o;
}
const operations = wanted.map(([method, path, part]) => {
  let b = doc.paths[path][method.toLowerCase()].requestBody;
  if (b.$ref) b = at(b.$ref);
  let schema = (b.content["multipart/form-data"] ?? b.content["application/json"]).schema;
  while (schema.$ref) schema = at(schema.$ref);
  if (part) schema = schema.properties[part];
  return { method, path, ...(part && { part }), schema: clean(schema) };
});
process.stdout.write(JSON.stringify({ source: "github.com/cloudflare/api-schemas", operations, components }));
