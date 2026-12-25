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
}
export const GL: WebGLContextAttributes;
export function film(canvas: HTMLCanvasElement, opt: FilmOptions): Promise<Film | null>;
