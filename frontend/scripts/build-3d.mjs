// Готовит данные 3D: design/engine/data.js и design/packs/*.json → двоичные файлы в public/3d,
// манифест src/three/manifest.json и модуль src/three/engine.js. Зачем: docs/adr/0003-3d-data.md.
//   node scripts/build-3d.mjs
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const design = path.join(root, '../design');
const out = path.join(root, 'public/3d');

/** [что ищем, на что меняем]. Каждая строка обязана встретиться ровно один раз. */
const PATCHES = [
  ["(function () {\n'use strict';\n", ''],
  [
    'function b64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }',
    '// данные приходят готовыми байтами\nfunction b64(a) { return a; }',
  ],
  [
    "canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true })",
    "canvas.getContext('webgl2', GL)",
  ],
  // таблички сёл на сайте это ссылки, у ссылки нет aria-pressed
  ["el.getAttribute('aria-pressed') === 'true'", "el.getAttribute('aria-current') === 'page'"],
  ['window.GoyceScene = { mount: mount, film: film };\n})();', 'export { mount, film };'],
];

export function engineModule(source) {
  let code = source.replace(/\r\n/g, '\n');
  for (const [from, to] of PATCHES) {
    const found = code.split(from).length - 1;
    if (found !== 1)
      throw new Error(`engine.js: ожидалось одно место, найдено ${found}: ${from.slice(0, 60)}`);
    code = code.replace(from, () => to);
  }
  return `// Создан scripts/build-3d.mjs из design/engine/engine.js. Руками не править.
export const GL = { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true };
${code.trimEnd()}
`;
}

/** Село одним файлом: шесть чисел uint32 (n, e и длины h, s, b, t), дальше сами куски подряд. */
export function packVillage(v) {
  const parts = ['h', 's', 'b', 't'].map((k) => Buffer.from(v[k], 'base64'));
  const head = Buffer.alloc(24);
  [v.n, v.e, ...parts.map((p) => p.length)].forEach((x, i) => head.writeUInt32LE(x, i * 4));
  return Buffer.concat([head, ...parts]);
}

/** Плитки снимка «уровень_столбец_строка.webp» в папке с общим хешем: 700 имён в манифесте весили бы больше кода сцены. */
async function saveDetail() {
  const from = path.join(design, 'detail');
  const tiles = (await readdir(from)).filter((f) => f.endsWith('.webp')).sort();
  const hash = createHash('sha256');
  for (const f of tiles) hash.update(f).update(await readFile(path.join(from, f)));
  const dir = `detail.${hash.digest('hex').slice(0, 10)}`;
  await mkdir(path.join(out, dir));
  for (const f of tiles) await copyFile(path.join(from, f), path.join(out, dir, f));
  return dir;
}

async function build() {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const save = async (name, ext, data) => {
    const file = `${name}.${createHash('sha256').update(data).digest('hex').slice(0, 10)}.${ext}`;
    await writeFile(path.join(out, file), data);
    return file;
  };

  const js = await readFile(path.join(design, 'engine/data.js'), 'utf8');
  const land = JSON.parse(js.slice(js.indexOf('{'), js.lastIndexOf('}') + 1));
  const bytes = (k) => Buffer.from(land[k], 'base64');
  const manifest = {
    land: {
      gx: land.gx,
      gz: land.gz,
      relief: await save('relief', 'bin', bytes('h')),
      sat: await save('sat', 'jpg', bytes('sat')),
      aux: await save('shade', 'jpg', bytes('aux')),
      roads: await save('roads', 'bin', await readFile(path.join(design, 'engine/roads.bin'))),
      tracks: await save('tracks', 'bin', await readFile(path.join(design, 'engine/tracks.bin'))),
    },
    // телефонам и слабым компьютерам: тот же край, 1,1 МБ вместо 3,8
    lite: {
      gx: 512,
      gz: 446,
      relief: await save('relief-lite', 'bin', await readFile(path.join(design, 'engine/lite/relief.bin'))),
      sat: await save('sat-lite', 'jpg', await readFile(path.join(design, 'engine/lite/sat.jpg'))),
      aux: await save('shade-lite', 'jpg', await readFile(path.join(design, 'engine/lite/shade.jpg'))),
    },
    detail: await saveDetail(),
    villages: {},
  };
  const packs = (await readdir(path.join(design, 'packs'))).filter((f) => f.endsWith('.json')).sort();
  for (const f of packs) {
    const pack = JSON.parse(await readFile(path.join(design, 'packs', f), 'utf8'));
    for (const [scene, v] of Object.entries(pack))
      manifest.villages[scene] = await save(scene, 'bin', packVillage(v));
  }
  await writeFile(path.join(root, 'src/three/manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(
    path.join(root, 'src/three/engine.js'),
    engineModule(await readFile(path.join(design, 'engine/engine.js'), 'utf8')),
  );
  console.log(`3D: ${Object.keys(manifest.villages).length} сёл, файлы в public/3d`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build();
