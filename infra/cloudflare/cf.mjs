// Запускает cf.sh. Настройки и секреты приходят только через окружение.
//   node cf.mjs plan|apply staging|prod
import { readFile, writeFile } from "node:fs/promises";
import { Api } from "./lib/api.mjs";
import { apply, config } from "./lib/apply.mjs";

const [mode, env] = process.argv.slice(2);
try {
  if (!["plan", "apply"].includes(mode)) throw new Error("нужно plan или apply");
  const c = config(env, process.env);
  const api = new Api({ token: process.env.CLOUDFLARE_API_TOKEN, dry: mode === "plan" });
  const code = await readFile(new URL("./worker/media.mjs", import.meta.url), "utf8");
  const out = await apply(api, c, code);
  if (mode === "apply" && process.env.OUT_FILE) {
    const { buckets, ...secrets } = out;
    const lines = Object.entries(secrets).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`);
    for (const [k, v] of Object.entries(buckets)) lines.push(`R2_BUCKET_${k.toUpperCase()}=${v}`);
    await writeFile(process.env.OUT_FILE, lines.join("\n") + "\n", { mode: 0o600 });
  }
  console.log(`${mode === "plan" ? "Просмотр закончен, ничего не изменено. Изменений будет" : "Готово. Изменений"}: ${api.changes.length}`);
} catch (e) {
  console.error(`ОСТАНОВЛЕНО: ${e.message}`);
  process.exit(1);
}
