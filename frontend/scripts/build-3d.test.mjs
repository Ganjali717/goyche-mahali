import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { design, engineModule } from './build-3d.mjs';

const source = await readFile(path.join(design, 'engine/engine.js'), 'utf8');

test('engine.js в репозитории собран из design/engine', async () => {
  const saved = await readFile(new URL('../src/three/engine.js', import.meta.url), 'utf8');
  expect(engineModule(source)).toBe(saved);
});

test('несработавшая замена роняет сборку', () => {
  expect(() => engineModule(source.replace('function b64(s)', 'function b65(s)'))).toThrow('b64');
});

test('подробный снимок покрывает весь край без дыр', async () => {
  const have = new Set(await readdir(path.join(design, 'detail')));
  const want = [];
  for (const [level, nx, nz] of [
    [0, 25, 22],
    [1, 13, 11],
  ])
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) want.push(`${level}_${i}_${j}.webp`);
  expect(want.filter((f) => !have.has(f))).toEqual([]);
  expect(have.size).toBe(want.length);
});

test.each(['roads', 'tracks'])('%s.bin: длины сходятся, точки внутри края', async (name) => {
  const b = inflateRawSync(await readFile(path.join(design, `engine/${name}.bin`)));
  const roads = b.readUInt32LE(0);
  const points = b.readUInt32LE(4);
  expect(b.length).toBe(8 + roads * 12 + (points - roads) * 4);
  let sum = 0;
  for (let r = 0; r < roads; r++) {
    sum += b.readUInt16LE(8 + roads * 2 + r * 2);
    expect(Math.abs(b.readInt32LE(8 + roads * 4 + r * 4))).toBeLessThan(70000);
    expect(Math.abs(b.readInt32LE(8 + roads * 8 + r * 4))).toBeLessThan(60000);
  }
  expect(sum).toBe(points);
});

// Windows не создаёт файлы с такими именами, и git pull там останавливается
test('имена файлов годятся для Windows', () => {
  const root = path.dirname(design);
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0');
  const bad = (part) => /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part) || /[<>:"|?*\\]|[ .]$/.test(part);
  expect(files.filter((f) => f && f.split('/').some(bad))).toEqual([]);
  const lower = files.map((f) => f.toLowerCase());
  expect(files.filter((f, i) => lower.indexOf(lower[i]) !== i)).toEqual([]);
});
