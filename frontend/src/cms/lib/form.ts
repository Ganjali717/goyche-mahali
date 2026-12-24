import type { Citation, Entity, FieldDef, Item } from '../api';

export type Values = Record<string, unknown>;

/** То, что редактор держит на экране. Числа лежат строками: «12,» во время набора ещё не число. */
export interface Work {
  data: Values;
  labels: Record<string, string>;
  fact: string;
  citations: Citation[];
}

const isNumber = (f: FieldDef) => f.kind === 'int' || f.kind === 'float';

export function toForm(e: Entity, data: Values): Values {
  const out: Values = {};
  for (const f of e.fields) {
    const v = data[f.name];
    if (isNumber(f)) out[f.name] = v == null ? '' : String(v);
    else if (f.kind === 'bool') out[f.name] = v === true;
    else if (f.kind === 'tags') out[f.name] = Array.isArray(v) ? v : [];
    else if (f.kind === 'ref') out[f.name] = v ?? null;
    else out[f.name] = v ?? '';
  }
  return out;
}

/** Данные для сервера. Нечисло уходит как есть: сервер вернёт ошибку к нужному полю. */
export function toData(e: Entity, form: Values): Values {
  const out: Values = {};
  for (const f of e.fields) {
    if (f.readOnly) continue;
    const v = form[f.name];
    if (isNumber(f)) {
      const s = String(v ?? '')
        .replace(/\s/g, '')
        .replace(',', '.');
      out[f.name] = s === '' ? null : Number.isFinite(Number(s)) ? Number(s) : s;
    } else if (f.kind === 'date') out[f.name] = v || null;
    else if (f.kind === 'text') out[f.name] = typeof v === 'string' ? v.trim() : v;
    else out[f.name] = v;
  }
  return out;
}

export function emptyWork(e: Entity, preset: Values = {}): Work {
  const data: Values = { ...preset };
  for (const f of e.fields) {
    if (f.kind !== 'enum' || data[f.name]) continue;
    // «Неизвестно» и «не указан» честнее, чем первый вариант из списка
    const neutral = f.options?.find((o) => o.value === '' || o.value === 'unknown');
    data[f.name] = neutral?.value ?? '';
  }
  return { data: toForm(e, data), labels: {}, fact: 'yoxlanilir', citations: [] };
}

export const workOf = (e: Entity, it: Item): Work => ({
  data: toForm(e, it.data),
  labels: it.labels,
  fact: it.fact || 'yoxlanilir',
  citations: it.citations,
});

const bare = (c: Citation) => ({ source_id: c.source_id, field: c.field, page: c.page, claim: c.claim });

export const FACT = '_fact';
export const CITES = '_citations';

/** Материал как набор частей: по ним сравниваются версии и решается конфликт. */
export function partsOf(e: Entity, w: Pick<Work, 'data' | 'fact' | 'citations'>): Values {
  const parts = toData(e, w.data);
  if (e.fact) {
    parts[CITES] = w.citations.map(bare);
    parts[FACT] = settleFact(w.fact, w.citations.length);
  }
  return parts;
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

/** То же правило, что на сервере (domain.SettleFact): показываем итог заранее. */
export function settleFact(want: string, sources: number): string {
  if (!want || sources === 0 || (want === 'disputed' && sources < 2)) return 'yoxlanilir';
  return want;
}

/** Виден ли на сайте год рождения и родня. То же правило, что в domain.Life.Protected. */
export function isProtected(form: Values, year = new Date().getFullYear()): boolean {
  if (form.consent_on || form.living === 'no' || form.died_year) return false;
  const born = Number(form.born_year);
  return form.living === 'yes' || !born || year - born < 110;
}

const NAMES = ['name_az', 'title_az', 'title', 'word', 'name'];
export const titleField = (e: Entity) => e.fields.find((f) => NAMES.includes(f.name));
