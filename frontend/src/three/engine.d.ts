/** Данные края. Движок забирает их из window.GOYCE_DATA и сразу отпускает. */
export interface Land {
  gx: number;
  gz: number;
  h: Uint8Array;
  sat: Uint8Array;
  aux: Uint8Array;
}
/** Кусок села: рельеф 27 м, снимок 5 м, дома и деревья. */
export interface Pack {
  n: number;
  e: number;
  h: Uint8Array;
  s: Uint8Array;
  b: Uint8Array;
  t: Uint8Array;
}
/** Плитки снимка 512x512: уровень 0 это 10 м на точку, уровень 1 это 20 м; дороги: 0 улицы и шоссе, 1 полевые и тропы. */
export interface Detail {
  tile(level: number, i: number, j: number): Promise<Uint8Array>;
  roads(kind: number): Promise<Uint8Array>;
}
export interface FlyOptions {
  /** расстояние до цели в км; больше 6 это вид на район */
  r?: number;
  data?: Promise<Pack | null>;
}
export interface Film {
  fly(lon: number, lat: number, o?: FlyOptions): void;
  home(): void;
  replay(): void;
  zoom(k: number): void;
  turn(a: number): void;
  pause(on: boolean): void;
  mem(): number;
  destroy(): void;
}
export type Mode = 'film' | 'home' | 'village' | 'lost' | 'still';
export interface FilmOptions {
  stage?: HTMLElement;
  tags?: HTMLElement;
  on?: (mode: Mode) => void;
  start?: 'home';
  /** сразу готовый кадр без движения; о переходе в этот режим движок сообщает сам: on('still') */
  still?: boolean;
  /** лёгкое устройство: меньше данных, памяти и точек в кадре */
  small?: boolean;
  /** без него движок рисует только общий снимок края */
  detail?: Detail;
}
export const GL: WebGLContextAttributes;
export function film(canvas: HTMLCanvasElement, opt: FilmOptions): Promise<Film | null>;
