// Аккаунт Cloudflare общий с другим проектом. Любое изменение проходит через
// этот файл, и он отказывает, если ресурс не наш. Удалять отсюда нельзя ничего.

export const PREFIX = "goyce-mahali-";
// Зоны соседа, даже если их по ошибке впишут в настройки.
const FOREIGN_ZONES = ["goycheashig.az"];

export class GuardError extends Error {}

export const isOurs = (name) => typeof name === "string" && name.startsWith(PREFIX) && name.length > PREFIX.length;

export function assertOurs(name, what) {
  if (!isOurs(name)) throw new GuardError(`${what} «${name ?? "без имени"}» без префикса ${PREFIX}: не трогаю`);
  return name;
}

export function assertZone(name) {
  if (FOREIGN_ZONES.some((z) => name === z || name.endsWith(`.${z}`)))
    throw new GuardError(`зона ${name} принадлежит другому проекту`);
}

const seg = "([^/]+)";
const acc = `^/accounts/${seg}`;
const zone = `^/zones/${seg}`;

// Единственные разрешённые изменения и то, как из каждого достать имя ресурса.
//   name: имя в пути или в теле;  id: ресурс должен быть раньше опознан как наш
const RULES = [
  { m: "POST", re: `${acc}/cfd_tunnel$`, name: (_, b) => b.name, what: "туннель" },
  { m: "PUT", re: `${acc}/cfd_tunnel/${seg}/configurations$`, id: 2, what: "туннель" },
  { m: "POST", re: `${acc}/access/policies$`, name: (_, b) => b.name, what: "политика Access" },
  { m: "PUT", re: `${acc}/access/policies/${seg}$`, id: 2, name: (_, b) => b.name, what: "политика Access" },
  { m: "POST", re: `${acc}/access/apps$`, name: (_, b) => b.name, what: "приложение Access" },
  { m: "PUT", re: `${acc}/access/apps/${seg}$`, id: 2, name: (_, b) => b.name, what: "приложение Access" },
  { m: "POST", re: `${acc}/r2/buckets$`, name: (_, b) => b.name, what: "бакет" },
  { m: "PUT", re: `${acc}/r2/buckets/${seg}/lifecycle$`, name: (p) => p[2], what: "бакет" },
  { m: "PUT", re: `${acc}/r2/buckets/${seg}/lock$`, name: (p) => p[2], what: "бакет" },
  { m: "PUT", re: `${acc}/r2/buckets/${seg}/domains/managed$`, name: (p) => p[2], what: "бакет" },
  { m: "PUT", re: `${acc}/workers/scripts/${seg}$`, name: (p) => p[2], what: "Worker" },
  { m: "POST", re: `${acc}/challenges/widgets$`, name: (_, b) => b.name, what: "виджет Turnstile" },
  { m: "PUT", re: `${acc}/challenges/widgets/${seg}$`, id: 2, name: (_, b) => b.name, what: "виджет Turnstile" },
  { m: "POST", re: `${zone}/workers/routes$`, zone: 1, name: (_, b) => b.script, what: "маршрут Worker" },
  { m: "PUT", re: `${zone}/workers/routes/${seg}$`, zone: 1, id: 2, name: (_, b) => b.script, what: "маршрут Worker" },
  { m: "POST", re: `${zone}/dns_records$`, zone: 1, name: (_, b) => b.comment, what: "запись DNS" },
  { m: "PUT", re: `${zone}/dns_records/${seg}$`, zone: 1, id: 2, name: (_, b) => b.comment, what: "запись DNS" },
  // Набор правил фазы создаём только с нуля, дальше правим поштучно свои правила.
  { m: "POST", re: `${zone}/rulesets$`, zone: 1, name: (_, b) => b.name, all: (b) => b.rules.map((r) => r.ref), what: "набор правил" },
  { m: "POST", re: `${zone}/rulesets/${seg}/rules$`, zone: 1, name: (_, b) => b.ref, what: "правило" },
  { m: "PATCH", re: `${zone}/rulesets/${seg}/rules/${seg}$`, zone: 1, id: 3, name: (_, b) => b.ref, what: "правило" },
  { m: "PATCH", re: `${zone}/settings/${seg}$`, zone: 1, what: "настройка зоны" },
].map((r) => ({ ...r, re: new RegExp(r.re) }));

export class Guard {
  #ids = new Set(); // ресурсы, чьё имя мы видели и оно наше
  #zones = new Set();

  own(id, name, what = "ресурс") {
    assertOurs(name, what);
    this.#ids.add(id);
    return id;
  }

  ownZone(id, name) {
    assertZone(name);
    this.#zones.add(id);
  }

  check(method, path, body) {
    const rule = RULES.find((r) => r.m === method && r.re.test(path));
    if (!rule) throw new GuardError(`${method} ${path}: такое изменение не разрешено`);
    const parts = rule.re.exec(path).map((p) => (p === undefined ? p : decodeURIComponent(p)));
    if (rule.zone && !this.#zones.has(parts[rule.zone])) throw new GuardError(`${rule.what}: зона не наша`);
    if (rule.id && !this.#ids.has(parts[rule.id]))
      throw new GuardError(`${rule.what} ${parts[rule.id]}: не опознан как наш, не трогаю`);
    if (rule.name) assertOurs(rule.name(parts, body), rule.what);
    for (const n of rule.all?.(body) ?? []) assertOurs(n, rule.what);
  }
}
