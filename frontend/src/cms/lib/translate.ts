import type { FieldTranslation } from '../api';

export interface Edit {
  value: string;
  machine: boolean;
}

/** Что переводчик видит в поле: правка поверх опубликованного, если она есть. */
export const current = (f: FieldTranslation): Edit => ({
  value: f.pending ?? f.value,
  machine: f.is_machine,
});

const changed = (f: FieldTranslation, e: Edit) => {
  const was = current(f);
  return e.value !== was.value || e.machine !== was.machine;
};

/** Черновик: только то, что изменили. Публикация: ещё и всё, чего на сайте пока нет или что устарело. */
export function toSend(fields: FieldTranslation[], edits: Record<string, Edit>, publish: boolean) {
  return fields.flatMap((f) => {
    const e = edits[f.field] ?? current(f);
    const waits = publish && e.value !== '' && (f.status !== 'published' || f.pending !== null || f.stale);
    return changed(f, e) || waits ? [{ field: f.field, value: e.value, is_machine: e.machine }] : [];
  });
}

export const isDirty = (fields: FieldTranslation[], edits: Record<string, Edit>) =>
  fields.some((f) => edits[f.field] !== undefined && changed(f, edits[f.field]!));

/** Подстановки вида {name} и {n|село|села|сёл}: без них на сайте пропадут числа и имена. */
export function lostHoles(original: string, edited: string): string[] {
  const names = (s: string) => new Set([...s.matchAll(/\{(\w+)[^{}]*\}/g)].map((m) => m[1]!));
  const has = names(edited);
  return [...names(original)].filter((n) => !has.has(n));
}
