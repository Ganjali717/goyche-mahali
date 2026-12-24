import { same, type Values } from './form';

export interface Change {
  key: string;
  mine: unknown;
  theirs: unknown;
  /** Кто менял эту часть. both: решает человек. */
  by: 'mine' | 'theirs' | 'both';
}

/** Что изменилось у меня и у другого редактора с тех пор, как материал был прочитан. */
export function compare(base: Values, mine: Values, theirs: Values): Change[] {
  const keys = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]);
  const out: Change[] = [];
  for (const key of keys) {
    const [b, m, t] = [base[key], mine[key], theirs[key]];
    if (same(m, t)) continue;
    out.push({ key, mine: m, theirs: t, by: same(m, b) ? 'theirs' : same(t, b) ? 'mine' : 'both' });
  }
  return out;
}

/** Собирает итог: за основу берётся чужая версия, поверх ложится выбранное своё. */
export function resolve(theirs: Values, changes: Change[], pick: Record<string, 'mine' | 'theirs'>): Values {
  const out = { ...theirs };
  for (const c of changes) if ((pick[c.key] ?? c.by) === 'mine') out[c.key] = c.mine;
  return out;
}
