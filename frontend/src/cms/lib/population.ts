import type { PopRow } from '../api';

export const COLS = ['year', 'total', 'male', 'female', 'households'] as const;
export type Col = (typeof COLS)[number];

/** Строка таблицы на экране: числа строками, пока их набирают. */
export type Row = Record<Col, string> & {
  key: number;
  source_id: number | null;
  source_title: string;
  page: string;
  note: string;
  checked: boolean;
  imported: boolean;
};

let nextKey = 1;
const str = (n: number | null) => (n == null ? '' : String(n));

export const fromServer = (r: PopRow): Row => ({
  key: nextKey++,
  year: str(r.year),
  total: str(r.total),
  male: str(r.male),
  female: str(r.female),
  households: str(r.households),
  source_id: r.source_id,
  source_title: r.source_title ?? '',
  page: r.page,
  note: r.note,
  checked: r.fact === 'verified',
  imported: r.imported,
});

export const emptyRow = (from?: Partial<Row>): Row => ({
  key: nextKey++,
  year: '',
  total: '',
  male: '',
  female: '',
  households: '',
  source_id: null,
  source_title: '',
  page: '',
  note: '',
  checked: false,
  imported: false,
  ...from,
});

/** «1 234», «1.234» и «1,234» это тысяча двести тридцать четыре. undefined: не число. */
export function parseCount(raw: string): number | null | undefined {
  const s = raw.replace(/[\s\u00a0\u202f\u2009]/g, '');
  if (s === '' || /^[-–—]+$/.test(s)) return null;
  if (/^\d+$/.test(s) || /^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  return undefined;
}

/** «1897», «1897-ci il», «1897 г.» */
export function parseYear(raw: string): number | undefined {
  const m = /^\s*(\d{4})(?!\d)/.exec(raw);
  return m ? Number(m[1]) : undefined;
}

type Errors = Partial<Record<Col, string>>;

/** Те же проверки, что на сервере (checkRows): ошибка видна сразу, а не после отправки. */
export function checkRow(r: Record<Col, string>): Errors {
  const errors: Errors = {};
  const year = parseYear(r.year);
  if (!r.year.trim()) errors.year = 'required';
  else if (year === undefined) errors.year = 'wrong_type';
  else if (year < 1500 || year > 2100) errors.year = 'out_of_range';
  const total = parseCount(r.total);
  if (total === null) errors.total = 'required';
  else if (total === undefined) errors.total = 'wrong_type';
  const [male, female, households] = [parseCount(r.male), parseCount(r.female), parseCount(r.households)];
  for (const [name, v] of Object.entries({ male, female, households })) {
    if (v === undefined) errors[name as Col] = 'wrong_type';
    else if (v !== null && typeof total === 'number' && v > total) errors[name as Col] = 'more_than_total';
  }
  if (
    typeof male === 'number' &&
    typeof female === 'number' &&
    typeof total === 'number' &&
    male + female !== total
  )
    errors.total = 'sum_mismatch';
  return errors;
}

/** Ошибки всей таблицы с ключами сервера: «3.total». */
export function checkRows(rows: Row[]): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Set<number>();
  rows.forEach((r, i) => {
    for (const [col, code] of Object.entries(checkRow(r))) out[`${i}.${col}`] = code;
    const year = parseYear(r.year);
    if (year !== undefined && seen.has(year)) out[`${i}.year`] = 'duplicate_year';
    if (year !== undefined) seen.add(year);
  });
  return out;
}

export const toServer = (r: Row): PopRow => ({
  year: parseYear(r.year) ?? 0,
  total: parseCount(r.total) ?? 0,
  male: parseCount(r.male) ?? null,
  female: parseCount(r.female) ?? null,
  households: parseCount(r.households) ?? null,
  source_id: r.source_id,
  page: r.page.trim(),
  note: r.note.trim(),
  fact: r.checked && r.source_id ? 'verified' : 'yoxlanilir',
  imported: r.imported,
});

export interface Pasted {
  cells: Record<Col, string>;
  errors: Errors;
  state: 'new' | 'changed' | 'same' | 'bad';
}

/** Разбор вставки из Excel: год, всего, мужчины, женщины, семьи. Строка заголовка пропускается. */
export function parsePaste(text: string, existing: Row[]): Pasted[] {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
  const sep = lines.some((l) => l.includes('\t')) ? '\t' : ';';
  const table = lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1')));
  const first = table[0];
  if (first && parseYear(first[0] ?? '') === undefined && typeof parseCount(first[1] ?? '') !== 'number')
    table.shift();

  const byYear = new Map(existing.map((r) => [parseYear(r.year), r]));
  const seen = new Set<number>();
  return table.map((row) => {
    const year = parseYear(row[0] ?? '');
    const old = byYear.get(year);
    // вставили только год и число: остальные колонки строки остаются прежними
    const cells = Object.fromEntries(COLS.map((c, i) => [c, row[i] ?? old?.[c] ?? ''])) as Record<
      Col,
      string
    >;
    const errors = checkRow(cells);
    if (year !== undefined && seen.has(year)) errors.year = 'duplicate_year';
    if (year !== undefined) seen.add(year);
    // пишем в таблицу уже чистые числа
    if (year !== undefined) cells.year = String(year);
    for (const c of COLS.slice(1)) {
      const n = parseCount(cells[c]);
      if (n !== undefined) cells[c] = str(n);
    }
    const equal = old && COLS.every((c) => cells[c] === old[c]);
    const state = Object.keys(errors).length ? 'bad' : !old ? 'new' : equal ? 'same' : 'changed';
    return { cells, errors, state };
  });
}

/** Кладёт вставленное в таблицу: год уже есть, числа меняются, источник строки остаётся. */
export function applyPaste(rows: Row[], pasted: Pasted[]): Row[] {
  const out = [...rows];
  for (const p of pasted) {
    if (p.state === 'bad' || p.state === 'same') continue;
    const i = out.findIndex((r) => parseYear(r.year) === Number(p.cells.year));
    if (i >= 0) out[i] = { ...out[i]!, ...p.cells, checked: false, imported: false };
    else out.push(emptyRow(p.cells));
  }
  return out
    .filter((r) => COLS.some((c) => r[c].trim()))
    .sort((a, b) => (parseYear(a.year) ?? 9999) - (parseYear(b.year) ?? 9999));
}
