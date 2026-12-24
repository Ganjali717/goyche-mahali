import { norm } from '../../shared/norm';

const CYR = Object.fromEntries(
  'а a б b в v г g д d е e ё e ж j з z и i й y к k л l м m н n о o п p р r с s т t у u ф f х x ц ts ч c ш s щ s ъ - ы i ь - э e ю yu я ya'
    .split(' ')
    .reduce<[string, string][]>((out, s, i, all) => (i % 2 ? out : [...out, [s, all[i + 1]!]]), []),
) as Record<string, string>;

/** Предпросмотр адреса, как его построит сервер (domain.Slug). Решает всё равно сервер. */
export function slugify(s: string): string {
  return norm(s)
    .replace(/[а-яё]/g, (c) => (CYR[c] ?? '').replace('-', ''))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
