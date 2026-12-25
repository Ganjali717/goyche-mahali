/** Что умеет устройство читателя. От этого зависит, показывать ли 3D и в каком объёме. */

type Hints = Navigator & {
  /** ГБ, не больше 8; есть только в Chromium */
  deviceMemory?: number;
  connection?: { saveData?: boolean; effectiveType?: string };
};
const hints = () => navigator as Hints;

/** Название отрисовщика или null, если видеокарты нет. Без неё кадр рисуется секунды, и страница не отвечает. */
let card: string | null | undefined;
function gpu(): string | null {
  if (card !== undefined) return card;
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  // не каждый браузер признаётся, что рисует процессором, поэтому смотрим и на название отрисовщика
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return (card = !gl || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name) ? null : name);
}
export const hasGpu = () => gpu() !== null;

/** Телефон, мало памяти, слабый процессор или медленная сеть: лёгкий комплект 3D. */
export function isLite(): boolean {
  const cores = navigator.hardwareConcurrency || 8;
  return (
    Math.min(window.innerWidth, screen.width || 9999) < 760 ||
    (hints().deviceMemory ?? 8) <= 4 ||
    cores <= 2 ||
    (cores <= 4 && /intel/i.test(gpu() ?? '')) ||
    hints().connection?.effectiveType === '3g'
  );
}

/** Читатель экономит трафик или сидит на 2G: 3D откроется по кнопке. */
export function savesData(): boolean {
  const net = hints().connection;
  return net?.saveData === true || /2g$/.test(net?.effectiveType ?? '');
}
