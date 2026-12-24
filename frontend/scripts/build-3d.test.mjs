import { readFile } from 'node:fs/promises';
import path from 'node:path';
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
