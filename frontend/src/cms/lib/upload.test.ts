import { expect, it, vi } from 'vitest';
import { sendParts, type Transport } from './upload';

function server(parts: number, have: number[] = []) {
  const got = new Set(have);
  const calls: number[] = [];
  const io: Transport & { fail: (n: number) => unknown } = {
    fail: () => null,
    start: vi.fn(async () => ({ id: 'new', part_size: 10, parts, have: [] })),
    state: vi.fn(async (id) => (id === 'old' ? { id, part_size: 10, parts, have: [...got] } : null)),
    put: async (_, n, sent) => {
      calls.push(n);
      sent(5);
      const e = io.fail(n);
      if (e) throw e;
      got.add(n);
    },
    temporary: (e) => e === 'network',
    wait: vi.fn(async () => undefined),
  };
  return { io, calls, got };
}
const none = () => undefined;

it('отправляет все части, прогресс доходит до конца', async () => {
  const s = server(3);
  const progress: number[] = [];
  expect(await sendParts(25, null, s.io, none, (p) => progress.push(p))).toBe('new');
  expect(s.calls).toEqual([0, 1, 2]);
  expect(progress.at(-1)).toBe(1);
  expect([...progress].sort((a, b) => a - b)).toEqual(progress);
});
it('после обрыва досылает только недостающее', async () => {
  const s = server(4, [0, 2]);
  const progress: number[] = [];
  expect(await sendParts(40, 'old', s.io, none, (p) => progress.push(p))).toBe('old');
  expect(s.calls).toEqual([1, 3]);
  expect(progress[0]).toBe(0.5);
  expect(s.io.start).not.toHaveBeenCalled();
});
it('забытая сервером загрузка начинается заново', async () => {
  const s = server(1);
  expect(await sendParts(5, 'gone', s.io, none, none)).toBe('new');
});
it('обрыв связи повторяет, отказ сервера сразу отдаёт', async () => {
  const s = server(2);
  let left = 3;
  s.io.fail = (n) => (n === 1 && left-- > 0 ? 'network' : null);
  await sendParts(20, null, s.io, none, none);
  expect(s.calls).toEqual([0, 1, 1, 1, 1]);
  expect(s.io.wait).toHaveBeenCalledTimes(3);
  const bad = server(1);
  bad.io.fail = () => 'refused';
  await expect(sendParts(5, null, bad.io, none, none)).rejects.toBe('refused');
  expect(bad.calls).toEqual([0]);
});
it('связи нет совсем: сдаётся после пяти повторов', async () => {
  const s = server(1);
  s.io.fail = () => 'network';
  await expect(sendParts(5, null, s.io, none, none)).rejects.toBe('network');
  expect(s.calls).toHaveLength(6);
});
