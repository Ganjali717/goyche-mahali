const FOLD: Record<string, string> = { ə: 'e', ı: 'i', ğ: 'g', ö: 'o', ü: 'u', ş: 's', ç: 'c' };

/** Ключ поиска. Та же логика в SQL (goyce_norm) и в Go (domain.Norm). */
export function norm(s: string): string {
  return s
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/[əığöüşç]/g, (c) => FOLD[c] ?? c)
    .replace(/['’ʼ`"«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
