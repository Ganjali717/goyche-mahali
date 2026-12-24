const two = (n: number) => String(n).padStart(2, '0');

/** Свои функции вместо Intl: азербайджанской локали в браузере может не быть. */
export function day(iso: string | Date): string {
  const d = new Date(iso);
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function clock(iso: string | Date): string {
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function when(iso: string, words: { today: string; yesterday: string }, now = new Date()): string {
  const d = day(iso);
  const before = new Date(now);
  before.setDate(now.getDate() - 1);
  const name = d === day(now) ? words.today : d === day(before) ? words.yesterday : d;
  return `${name}, ${clock(iso)}`;
}

export const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
