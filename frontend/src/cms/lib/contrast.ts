/** Контраст по WCAG. Та же формула, что в app.contrast: ошибку показываем до отправки. */
export function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return [0.0722, 0.7152, 0.2126].reduce((sum, w, i) => {
      const v = ((n >> (8 * i)) & 255) / 255;
      return sum + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const THEME = {
  ink: '#0b2a3f',
  lake: '#0e5a86',
  action: '#b01e55',
  status: '#f2b33d',
  paper: '#f7fafb',
};
export type Theme = Record<keyof typeof THEME, string>;

/** Цвета, на которых текст не прочитать. Пары те же, что проверяет сервер. */
export function badColors(theme: Theme): (keyof Theme)[] {
  const pairs: [keyof Theme, string][] = [
    ['ink', theme.paper],
    ['lake', theme.paper],
    ['action', '#ffffff'],
    ['status', '#2a1230'],
  ];
  return pairs.filter(([name, other]) => contrast(theme[name], other) < 4.5).map(([name]) => name);
}
