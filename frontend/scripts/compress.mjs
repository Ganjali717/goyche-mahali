// Сжатые копии статики рядом с файлами: сервер отдаёт их сам и не тратит процессор на каждый запрос.
// JPEG, WebP, WOFF2 и куски 3D уже сжаты, их не трогаем.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const dist = fileURLToPath(new URL('../dist/client', import.meta.url));
let before = 0;
let after = 0;
for (const f of await readdir(dist, { recursive: true })) {
  if (!/\.(js|css|svg|json)$/.test(f)) continue;
  const data = await readFile(path.join(dist, f));
  if (data.length < 1024) continue;
  const br = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });
  await writeFile(path.join(dist, `${f}.br`), br);
  await writeFile(path.join(dist, `${f}.gz`), gzipSync(data, { level: 9 }));
  before += data.length;
  after += br.length;
}
console.log(`сжатие: ${Math.round(before / 1024)} КБ → ${Math.round(after / 1024)} КБ (br)`);
