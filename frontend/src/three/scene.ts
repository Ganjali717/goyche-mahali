import { detail, loadLand, loadVillage } from './data';
import { film, GL, type Film, type FilmOptions } from './engine';

export type { Mode } from './engine';

declare global {
  interface Window {
    GOYCE_DATA?: unknown;
  }
}

export type Target =
  | { kind: 'home' }
  | { kind: 'rayon'; lon: number; lat: number }
  | { kind: 'village'; lon: number; lat: number; scene: string };

export interface Scene {
  go(target: Target): void;
  replay(): void;
  zoom(k: number): void;
  pause(on: boolean): void;
  /** оценка движка, МБ видеопамяти */
  mem(): number;
  destroy(): void;
}

/** Сцены открываются по очереди: на странице не бывает двух живых контекстов, даже в StrictMode. */
let turn: Promise<unknown> = Promise.resolve();

export function openScene(host: HTMLElement, opt: FilmOptions, signal: AbortSignal): Promise<Scene | null> {
  const next = turn.then(() => (signal.aborted ? null : open(host, opt, signal)));
  turn = next.catch(() => null);
  return next;
}

async function open(host: HTMLElement, opt: FilmOptions, signal: AbortSignal): Promise<Scene | null> {
  // Холст каждый раз новый: после destroy() контекст старого потерян навсегда.
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', GL);
  if (!gl) return null;
  host.append(canvas);
  const close = () => {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  };
  const rest = new AbortController();
  let g: Film | null;
  try {
    window.GOYCE_DATA = await loadLand(signal, opt.small === true);
    g = await film(canvas, { ...opt, detail: detail(rest.signal) });
  } catch (e) {
    close();
    if (signal.aborted) return null;
    throw e;
  } finally {
    delete window.GOYCE_DATA;
  }
  if (!g) {
    close();
    return null;
  }
  const scene = wrap(g, canvas, rest);
  if (!signal.aborted) return scene;
  scene.destroy();
  return null;
}

function wrap(g: Film, canvas: HTMLCanvasElement, rest: AbortController): Scene {
  let load = new AbortController();
  const leave = () => {
    load.abort();
    load = new AbortController();
  };
  return {
    go(t) {
      leave();
      g.pause(false);
      if (t.kind === 'home') g.home();
      else if (t.kind === 'rayon') g.fly(t.lon, t.lat, { r: 18 });
      else {
        const { signal } = load;
        const data = loadVillage(t.scene, signal).catch((e: unknown) => {
          if (!signal.aborted) console.warn('село без домов', e);
          return null;
        });
        g.fly(t.lon, t.lat, { data });
      }
    },
    replay() {
      leave();
      g.replay();
    },
    zoom: (k) => g.zoom(k),
    pause: (on) => g.pause(on),
    mem: () => g.mem(),
    destroy() {
      leave();
      g.destroy();
      rest.abort();
      canvas.remove();
    },
  };
}
