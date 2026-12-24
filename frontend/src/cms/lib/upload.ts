import type { Upload } from '../api';

export interface Transport {
  start: () => Promise<Upload>;
  /** Что сервер уже принял. null: такой загрузки больше нет. */
  state: (id: string) => Promise<Upload | null>;
  put: (id: string, part: number, onSent: (bytes: number) => void) => Promise<void>;
  /** Повторять ли после такой ошибки: обрыв связи да, отказ сервера нет. */
  temporary: (e: unknown) => boolean;
  wait: (ms: number) => Promise<void>;
}

const RETRIES = 5;

/**
 * Отправляет файл частями. known: загрузка, начатая раньше; досылаются только недостающие части.
 * Возвращает номер загрузки, который потом собирает finish.
 */
export async function sendParts(
  size: number,
  known: string | null,
  io: Transport,
  onStart: (id: string) => void,
  onProgress: (share: number) => void,
): Promise<string> {
  const up = (known && (await io.state(known))) || (await io.start());
  onStart(up.id);
  const sizeOf = (n: number) => Math.min(up.part_size, size - n * up.part_size);
  const have = new Set(up.have);
  let sent = [...have].reduce((s, n) => s + sizeOf(n), 0);
  onProgress(sent / size);
  for (let n = 0; n < up.parts; n++) {
    if (have.has(n)) continue;
    for (let attempt = 0; ; attempt++) {
      try {
        await io.put(up.id, n, (bytes) => onProgress((sent + Math.min(bytes, sizeOf(n))) / size));
        break;
      } catch (e) {
        if (attempt >= RETRIES || !io.temporary(e)) throw e;
        onProgress(sent / size);
        await io.wait(1000 * 2 ** attempt);
      }
    }
    sent += sizeOf(n);
    onProgress(sent / size);
  }
  return up.id;
}
