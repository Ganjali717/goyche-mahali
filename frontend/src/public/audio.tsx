import { useEffect, useRef, useState } from 'react';
import { useSite } from './site';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Свой плеер вместо стандартного: крупная кнопка со словом, а не мелкие значки. Файл качается по нажатию. */
export function AudioPlayer({
  src,
  label,
  seconds,
}: {
  src: string;
  label: string;
  seconds?: number | null;
}) {
  const { t } = useSite();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(seconds ?? 0);
  const [failed, setFailed] = useState(false);

  useEffect(() => () => audio.current?.pause(), []);

  const open = () => {
    const a = new Audio(src);
    a.addEventListener('play', () => setPlaying(true));
    a.addEventListener('pause', () => setPlaying(false));
    a.addEventListener('timeupdate', () => setAt(a.currentTime));
    a.addEventListener('durationchange', () => Number.isFinite(a.duration) && setLength(a.duration));
    a.addEventListener('error', () => setFailed(true));
    return a;
  };
  const toggle = () => {
    audio.current ??= open();
    if (playing) audio.current.pause();
    else audio.current.play().catch(() => setFailed(true));
  };

  return (
    <div className="audio" role="group" aria-label={label}>
      <button type="button" className="chip chip-on" onClick={toggle}>
        {playing ? t('media.pause') : t('media.listen')}
      </button>
      {length > 0 && (
        <>
          <input
            type="range"
            min={0}
            max={Math.ceil(length)}
            value={at}
            aria-label={t('media.position')}
            aria-valuetext={clock(at)}
            onChange={(e) => {
              audio.current ??= open();
              audio.current.currentTime = Number(e.target.value);
              setAt(Number(e.target.value));
            }}
          />
          <span>
            {clock(at)} / {clock(length)}
          </span>
        </>
      )}
      {failed && <span role="status">{t('media.failed')}</span>}
    </div>
  );
}
