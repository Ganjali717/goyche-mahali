import type { Detail, Land, Pack } from './engine';
import manifest from './manifest.json';

interface Base {
  gx: number;
  gz: number;
  relief: string;
  sat: string;
  aux: string;
}
export interface Manifest {
  land: Base & { roads: string; tracks: string };
  /** тот же край меньшего размера для лёгких устройств */
  lite: Base;
  /** папка с плитками подробного снимка */
  detail: string;
  villages: Record<string, string>;
}

const files: Manifest = manifest;

/** Адрес файла села. Село, добавленное в CMS без куска 3D, вернёт null: камера прилетит, домов не будет. */
export function villageFile(scene: string, m: Manifest = files): string | null {
  return Object.hasOwn(m.villages, scene) ? `/3d/${m.villages[scene]}` : null;
}

/** Формат описан в scripts/build-3d.mjs. slice нужен: движок читает .buffer с нулевого смещения. */
export function parsePack(buf: ArrayBuffer): Pack {
  const view = new DataView(buf);
  const num = (i: number) => view.getUint32(i * 4, true);
  let at = 24;
  const [h, s, b, t] = [2, 3, 4, 5].map((i) => {
    const part = new Uint8Array(buf.slice(at, at + num(i)));
    at += num(i);
    return part;
  }) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  if (at !== buf.byteLength) throw new Error('файл села повреждён');
  return { n: num(0), e: num(1), h, s, b, t };
}

async function bytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.arrayBuffer();
}

export async function loadLand(signal: AbortSignal, lite: boolean): Promise<Land> {
  const { gx, gz, relief, sat, aux } = lite ? files.lite : files.land;
  const [h, s, a] = await Promise.all(
    [relief, sat, aux].map(async (f) => new Uint8Array(await bytes(`/3d/${f}`, signal))),
  );
  return { gx, gz, h: h!, sat: s!, aux: a! };
}

/** Подробный снимок и дороги. Движок просит их сам, когда камера прилетела; кэширует их браузер. */
export function detail(signal: AbortSignal): Detail {
  const get = async (f: string) => new Uint8Array(await bytes(`/3d/${f}`, signal));
  return {
    tile: (level, i, j) => get(`${files.detail}/${level}_${i}_${j}.webp`),
    roads: (kind) => get(kind ? files.land.tracks : files.land.roads),
  };
}

export async function loadVillage(scene: string, signal: AbortSignal): Promise<Pack | null> {
  const url = villageFile(scene);
  return url ? parsePack(await bytes(url, signal)) : null;
}
