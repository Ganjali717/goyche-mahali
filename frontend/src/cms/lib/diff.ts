export interface Piece {
  op: 'same' | 'add' | 'del';
  text: string;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  '#34': '"',
  nbsp: ' ',
};

/** HTML редактора в обычный текст: абзац с новой строки, пункт списка с точкой. */
export function htmlText(html: string): string {
  return html
    .replace(/<li[^>]*>/g, '• ')
    .replace(/<hr\s*\/?>/g, '———\n')
    .replace(/<br\s*\/?>|<\/(p|h2|h3|li|blockquote)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#?\w+);/g, (all, name: string) => ENTITIES[name] ?? all)
    .replace(/\n{2,}/g, '\n')
    .trim();
}

const LIMIT = 4_000_000;

/** Сравнение по словам. Очень длинные тексты сравниваются по абзацам: иначе таблица не влезет в память. */
export function diffText(a: string, b: string, split = /(\s+)/): Piece[] {
  const x = a.split(split).filter(Boolean);
  const y = b.split(split).filter(Boolean);
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x.at(-1 - end) === y.at(-1 - end)) end++;
  const mx = x.slice(start, x.length - end);
  const my = y.slice(start, y.length - end);
  if (mx.length * my.length > LIMIT && split.source !== '(\\n)') return diffText(a, b, /(\n)/);

  const out: Piece[] = [];
  const push = (op: Piece['op'], text: string) => {
    const last = out.at(-1);
    if (!text) return;
    if (last?.op === op) last.text += text;
    else out.push({ op, text });
  };
  push('same', x.slice(0, start).join(''));
  if (mx.length * my.length > LIMIT) {
    push('del', mx.join(''));
    push('add', my.join(''));
  } else {
    const w = my.length + 1;
    const len = new Uint32Array((mx.length + 1) * w); // длина общей части хвостов
    for (let i = mx.length - 1; i >= 0; i--)
      for (let j = my.length - 1; j >= 0; j--)
        len[i * w + j] =
          mx[i] === my[j]
            ? len[(i + 1) * w + j + 1]! + 1
            : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < mx.length || j < my.length) {
      if (i < mx.length && j < my.length && mx[i] === my[j]) {
        push('same', mx[i]!);
        i++;
        j++;
      } else if (j >= my.length || (i < mx.length && len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) {
        push('del', mx[i++]!);
      } else push('add', my[j++]!);
    }
  }
  push('same', x.slice(x.length - end).join(''));
  return out;
}
