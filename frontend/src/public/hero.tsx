import { useEffect, useRef, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { Outlet, useLocation, useMatches, useNavigate } from 'react-router';
import { localPath } from '../shared/i18n';
import { norm } from '../shared/norm';
import type { Scene, Target } from '../three/scene';
import type { Api } from './api';
import sky from './img/hero.webp';
import kend from './img/kend.webp';
import lake from './img/lake.webp';
import phone from './img/phone.webp';
import { Header } from './root';
import { useSite } from './site';
import { openWind, type Wind } from './sound';
import { A, fullName, rayonLine, villageLine } from './ui';

type Place =
  { kind: 'home' } | { kind: 'rayon'; rayon: Api['Rayon'] } | { kind: 'village'; village: Api['Village'] };

/** Страница под общим 3D сообщает о себе через handle.hero. */
function usePlace(): Place {
  const last = useMatches().at(-1);
  const hero = (last?.handle as { hero?: string } | undefined)?.hero;
  if (hero === 'rayon') return { kind: 'rayon', rayon: last!.loaderData as Api['Rayon'] };
  if (hero === 'village') return { kind: 'village', village: last!.loaderData as Api['Village'] };
  return { kind: 'home' };
}

function targetOf(p: Place): Target {
  if (p.kind === 'village') {
    const { lon, lat, scene } = p.village;
    return { kind: 'village', lon, lat, scene };
  }
  const list = p.kind === 'rayon' ? p.rayon.villages : [];
  if (!list.length) return { kind: 'home' };
  const mean = (f: (v: Api['VillageRef']) => number) => list.reduce((sum, v) => sum + f(v), 0) / list.length;
  return { kind: 'rayon', lon: mean((v) => v.lon), lat: mean((v) => v.lat) };
}

/** Долгий пролёт показываем один раз за посещение, потом сразу стоим у озера. */
let filmSeen = false;

/** Устройство не успевает рисовать движение: до конца посещения показываем готовые кадры. */
let weak = false;

const calmAsked = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Без видеокарты один кадр рисуется секунды, и страница всё это время не отвечает. */
let gpu: boolean | undefined;
function hasGpu(): boolean {
  if (gpu !== undefined) return gpu;
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  // не каждый браузер признаётся, что рисует процессором, поэтому смотрим и на название отрисовщика
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return (gpu = !!gl && !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name));
}

/** asleep: читатель экономит трафик, 3D откроется по кнопке. off: 3D нет, остаётся постер. */
type State = 'waiting' | 'asleep' | 'live' | 'off';

// в Safari этой функции нет
const hasIdle = () => 'requestIdleCallback' in window;

/** Ждём, пока страница загрузится и освободится: постер и текст важнее 3D. */
function whenIdle(run: () => void): () => void {
  let idle = 0;
  const later = () => {
    idle = hasIdle() ? requestIdleCallback(run, { timeout: 3000 }) : window.setTimeout(run, 600);
  };
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
  return () => {
    window.removeEventListener('load', later);
    if (hasIdle()) cancelIdleCallback(idle);
    else clearTimeout(idle);
  };
}

const savesData = () =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** Общая сцена главной, района и села: переход между ними это перелёт, а не новая страница. */
export function HeroLayout() {
  const { t } = useSite();
  const place = usePlace();
  const target = targetOf(place);
  const key = JSON.stringify(target);
  const navigate = useNavigate();
  const { lang } = useSite();

  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const latest = useRef(target);
  const replay = useRef(false);
  const [state, setState] = useState<State>('waiting');
  const [asked, setAsked] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [calm, setCalm] = useState(false);

  useEffect(() => {
    latest.current = JSON.parse(key) as Target;
    if (!scene.current) return;
    if (replay.current) scene.current.replay();
    else scene.current.go(latest.current);
    replay.current = false;
    setStopped(false);
  }, [key]);

  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const read = () => setCalm(mq.matches || weak);
    read();
    mq.addEventListener('change', read);
    return () => mq.removeEventListener('change', read);
  }, []);

  useEffect(() => {
    if (typeof WebGL2RenderingContext === 'undefined') {
      setState('off');
      return;
    }
    // просившим «без движения» рисуется один кадр: это терпимо и без видеокарты
    if (!calmAsked() && !hasGpu()) {
      setState('off');
      return;
    }
    if (savesData() && !asked) {
      setState('asleep');
      return;
    }
    const stop = new AbortController();
    const start = async () => {
      try {
        const { openScene } = await import('../three/scene');
        const s = await openScene(
          host.current!,
          {
            stage: stage.current!,
            tags: tags.current!,
            ...(filmSeen && { start: 'home' as const }),
            still: weak,
            on: (mode) => {
              if (mode === 'home') filmSeen = true;
              if (mode === 'still') {
                weak = true;
                setCalm(true);
              }
              if (mode !== 'lost') return;
              // видеокарта забрала контекст: освобождаем всё и остаёмся с постером
              scene.current?.destroy();
              scene.current = null;
              setState('off');
            },
          },
          stop.signal,
        );
        if (stop.signal.aborted) return;
        scene.current = s;
        if (s && latest.current.kind !== 'home') s.go(latest.current);
        setState(s ? 'live' : 'off');
      } catch (e) {
        if (stop.signal.aborted) return;
        console.warn('3D не открылось', e);
        setState('off');
      }
    };
    const cancel = whenIdle(() => void start());
    return () => {
      cancel();
      stop.abort();
      scene.current?.destroy();
      scene.current = null;
      setState('waiting');
    };
  }, [asked]);

  const live = state === 'live';
  return (
    <>
      <div className="hero">
        <Poster kind={place.kind} live={live} />
        <div ref={host} className={live ? 'hero-canvas hero-live' : 'hero-canvas'} aria-hidden="true" />
        <div className="hero-shade" aria-hidden="true" />
        <div ref={stage} className="hero-stage" role="img" aria-label={t('hero.view')} />
        <div ref={tags} className="hero-tags">
          {live && <Pins place={place} />}
        </div>
        <Header over />
        {place.kind === 'home' ? (
          <h1 className="hero-title">{t('site.name')}</h1>
        ) : (
          <div className="hero-hello">
            <p>{place.kind === 'village' ? t('hero.welcome') : t('hero.rayon')}</p>
            <h1 lang="az">{place.kind === 'village' ? place.village.name : place.rayon.name}</h1>
          </div>
        )}
        <div className="hero-bottom">
          {place.kind === 'home' ? <VillageSearch /> : <PlaceCard place={place} />}
          {(live || state === 'asleep') && (
            <Controls
              live={live}
              calm={calm}
              near={place.kind !== 'home'}
              stopped={stopped}
              onReplay={() => {
                if (!live) setAsked(true);
                else if (place.kind === 'home') {
                  scene.current?.replay();
                  setStopped(false);
                } else {
                  replay.current = true;
                  void navigate(localPath(lang, '/'));
                }
              }}
              onZoom={(k) => scene.current?.zoom(k)}
              onStop={() => {
                scene.current?.pause(!stopped);
                setStopped(!stopped);
              }}
            />
          )}
        </div>
      </div>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}

function Poster({ kind, live }: { kind: Place['kind']; live: boolean }) {
  // пока идёт 3D, постера не видно: не качаем следующий
  const [shown, setShown] = useState(kind);
  if (!live && shown !== kind) setShown(kind);
  const src = { home: sky, rayon: lake, village: kend }[shown];
  return (
    <picture>
      {shown === 'home' && <source media="(max-width: 700px)" srcSet={phone} />}
      <img className="hero-poster" src={src} alt="" fetchPriority="high" />
    </picture>
  );
}

/** Таблички над сёлами. Место и видимость им задаёт движок по data-lon и data-lat. */
function Pins({ place }: { place: Place }) {
  const { site } = useSite();
  const current = place.kind === 'village' ? place.village.slug : '';
  return site.villages.map((v) => (
    <A
      key={v.slug}
      to={`/kend/${v.slug}`}
      className="pin"
      lang="az"
      data-lon={v.lon}
      data-lat={v.lat}
      aria-current={v.slug === current ? 'page' : undefined}
    >
      {v.name}
    </A>
  ));
}

function VillageSearch() {
  const { t, lang, site } = useSite();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const { state } = useLocation();
  const [message, setMessage] = useState('');
  const focus = (state as { search?: boolean } | null)?.search;

  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [focus]);

  const keys = (v: Api['VillageRef']) =>
    [fullName(v, site), v.name, v.current, ...v.aliases].filter(Boolean).map(norm);
  const find = (f: (k: string) => boolean) => site.villages.find((v) => keys(v).some(f));

  // В Safari первый Enter только закрывает список подсказок. Название введено целиком: летим сразу.
  const enter = (e: KeyboardEvent<HTMLInputElement>) => {
    const q = norm(e.currentTarget.value);
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !q || !find((k) => k === q)) return;
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  };
  const search = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = norm(input.current!.value);
    const hit = q && (find((k) => k === q) ?? find((k) => k.startsWith(q)) ?? find((k) => k.includes(q)));
    if (hit) void navigate(localPath(lang, `/kend/${hit.slug}`));
    else setMessage(t(q ? 'hero.search.notFound' : 'hero.search.empty'));
  };

  return (
    // без JavaScript форма ведёт в общий поиск
    <form className="hero-card" role="search" action={localPath(lang, '/axtaris')} onSubmit={search}>
      <label htmlFor="axtar">{t('hero.search.label')}</label>
      <div className="search-row">
        <input
          ref={input}
          id="axtar"
          name="q"
          list="kendadlari"
          onKeyDown={enter}
          autoComplete="off"
          placeholder={t('hero.search.placeholder')}
        />
        <button type="submit" className="button">
          {t('hero.search.button')}
        </button>
      </div>
      <datalist id="kendadlari">
        {site.villages.map((v) => (
          <option key={v.slug} value={fullName(v, site)} />
        ))}
      </datalist>
      <p role="status" className="hero-message">
        {message}
      </p>
    </form>
  );
}

function PlaceCard({ place }: { place: Exclude<Place, { kind: 'home' }> }) {
  const { t, lang } = useSite();
  const village = place.kind === 'village';
  const text = village
    ? `${villageLine(t, lang, place.village, place.village.rayon_name)} ${
        place.village.people ? t('hero.card.people', { n: place.village.people }) : t('hero.card.noPeople')
      }`
    : `${rayonLine(t, place.rayon, place.rayon.villages.length)} ${t('hero.card.rayonHint')}`;
  return (
    <div className="hero-card">
      <p className="wide">{text}</p>
      <div className="hero-links">
        <a href="#main">{village ? t('hero.card.more') : t('rayon.villages')}</a>
        <A to="/" state={{ search: true }}>
          {t('hero.card.another')}
        </A>
      </div>
    </div>
  );
}

function Controls(p: {
  live: boolean;
  calm: boolean;
  near: boolean;
  stopped: boolean;
  onReplay: () => void;
  onZoom: (k: number) => void;
  onStop: () => void;
}) {
  const { t } = useSite();
  const wind = useRef<Wind | null>(null);
  const [sound, setSound] = useState(false);
  useEffect(() => () => wind.current?.close(), []);
  const wide = p.near ? 'control wide' : 'control';
  return (
    <div className="controls" role="group" aria-label={t('hero.controls')}>
      {/* при выключенной анимации показывать полёт незачем */}
      {!(p.live && p.calm) && (
        <button type="button" className={wide} onClick={p.onReplay}>
          {p.live ? t('hero.replay') : t('hero.start')}
        </button>
      )}
      {p.live && p.near && (
        <>
          <button type="button" className="control" onClick={() => p.onZoom(0.75)}>
            {t('hero.zoomIn')}
          </button>
          <button type="button" className="control" onClick={() => p.onZoom(1.33)}>
            {t('hero.zoomOut')}
          </button>
        </>
      )}
      {p.live && !p.calm && (
        <button type="button" className={wide} onClick={p.onStop}>
          {p.stopped ? t('hero.resume') : t('hero.pause')}
        </button>
      )}
      {p.live && (
        <button
          type="button"
          className="control"
          onClick={() => {
            wind.current ??= openWind();
            wind.current.play(!sound);
            setSound(!sound);
          }}
        >
          {sound ? t('hero.soundOff') : t('hero.soundOn')}
        </button>
      )}
    </div>
  );
}
