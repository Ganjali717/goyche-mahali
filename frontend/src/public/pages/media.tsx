import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { TextKey } from '../../shared/i18n';
import type { Api } from '../api';
import { AudioPlayer } from '../audio';
import { page } from '../page';
import { useSite } from '../site';
import { A, Crumbs, Empty, listFacts, Page, Sources, submitPath } from '../ui';

type Media = Api['Media'];

const images = (m: Media) => m.variants.filter((v) => v.mime.startsWith('image/'));

export function Picture({ media, className, sizes }: { media: Media; className?: string; sizes: string }) {
  const list = images(media);
  const big = list.at(-1);
  if (!big) return null;
  const set = list.filter((v) => v.width).map((v) => `${v.url} ${v.width}w`);
  return (
    <img
      className={className}
      src={list[0]!.url}
      srcSet={set.length > 1 ? set.join(', ') : undefined}
      sizes={sizes}
      width={big.width ?? undefined}
      height={big.height ?? undefined}
      alt={media.title}
      loading="lazy"
    />
  );
}

/** Год, село, владелец, лицензия: права видны у каждого материала. */
function Caption({ m, mark }: { m: Media; mark?: ReactNode }) {
  const { t } = useSite();
  return (
    <>
      <b>{m.title}</b>
      <span className="soft">
        {[m.date_label || m.year, m.village, m.owner && t('media.owner', { name: m.owner }), m.license]
          .filter(Boolean)
          .join(', ')}
      </span>
      {m.description && <span>{m.description}</span>}
      {mark}
    </>
  );
}

function Photos({
  list,
  mark,
  labels = false,
}: {
  list: Media[];
  mark: (m: Media) => ReactNode;
  labels?: boolean;
}) {
  const { t } = useSite();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul className="photos">
        {list.map((m, i) => (
          <li key={m.id}>
            {labels && m.then_now && <span className="era">{t(`media.${m.then_now}` as TextKey)}</span>}
            <button type="button" aria-label={t('media.open', { title: m.title })} onClick={() => setOpen(i)}>
              <Picture media={m} sizes="(max-width: 700px) 100vw, 420px" />
            </button>
            <Caption m={m} mark={mark(m)} />
          </li>
        ))}
      </ul>
      {open !== null && <Viewer list={list} at={open} onMove={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

function Viewer(p: { list: Media[]; at: number; onMove: (i: number) => void; onClose: () => void }) {
  const { t } = useSite();
  const box = useRef<HTMLDialogElement>(null);
  const m = p.list[p.at]!;
  const { onMove, at, list } = p;
  useEffect(() => box.current!.showModal(), []);
  useEffect(() => {
    const el = box.current!;
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && at < list.length - 1) onMove(at + 1);
      if (e.key === 'ArrowLeft' && at > 0) onMove(at - 1);
    };
    el.addEventListener('keydown', keys);
    return () => el.removeEventListener('keydown', keys);
  }, [at, list, onMove]);
  return (
    <dialog ref={box} className="viewer" onClose={p.onClose} aria-label={m.title}>
      <Picture key={m.id} media={m} sizes="100vw" />
      <div className="viewer-bar">
        <p>
          <Caption m={m} />
        </p>
        <div className="viewer-buttons">
          {list.length > 1 && (
            <>
              <button type="button" className="chip" disabled={at === 0} onClick={() => onMove(at - 1)}>
                {t('media.prev')}
              </button>
              <button
                type="button"
                className="chip"
                disabled={at === list.length - 1}
                onClick={() => onMove(at + 1)}
              >
                {t('media.next')}
              </button>
            </>
          )}
          <button type="button" className="chip" onClick={() => box.current!.close()}>
            {t('media.close')}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Ролик загружается только по нажатию: до него YouTube ничего не знает о читателе. */
function Video({ m }: { m: Media }) {
  const { t } = useSite();
  const [on, setOn] = useState(false);
  if (on)
    return (
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(m.youtube_id)}?autoplay=1&rel=0`}
        title={m.title}
        allow="autoplay; encrypted-media; fullscreen"
        allowFullScreen
      />
    );
  return (
    <button type="button" className="video-start" onClick={() => setOn(true)}>
      <b>{t('media.play')}</b>
      <span>{t('media.play.note')}</span>
    </button>
  );
}

function Player({ m }: { m: Media }) {
  const { t } = useSite();
  const file = m.variants[0]?.url;
  if (m.kind === 'video' && m.youtube_id) return <Video m={m} />;
  if (!file) return <span className="soft">{t('media.noFile')}</span>;
  if (m.kind === 'audio') return <AudioPlayer src={file} label={m.title} seconds={m.duration_s} />;
  return (
    <a className="act" href={file}>
      {t('media.file')}
    </a>
  );
}

/** Снимки «тогда» и «сейчас» идут парами. */
export function ThenNow({ media }: { media: Media[] }) {
  const photos = media.filter((m) => m.kind === 'photo' && m.then_now);
  const then = photos.filter((m) => m.then_now === 'then');
  const now = photos.filter((m) => m.then_now === 'now');
  const pairs = Array.from({ length: Math.max(then.length, now.length) }, (_, i) => [then[i], now[i]])
    .flat()
    .filter((m) => m !== undefined);
  if (!pairs.length) return null;
  const { note, mark } = listFacts(pairs);
  return (
    <>
      {note}
      <Photos list={pairs} mark={mark} labels />
    </>
  );
}

export function MediaGrid({ media }: { media: Media[] }) {
  if (!media.length) return null;
  const { note, mark } = listFacts(media);
  const photos = media.filter((m) => m.kind === 'photo');
  const rest = media.filter((m) => m.kind !== 'photo');
  return (
    <>
      {note}
      {photos.length > 0 && <Photos list={photos} mark={mark} />}
      {rest.length > 0 && (
        <ul className="records">
          {rest.map((m) => (
            <li key={m.id}>
              <Caption m={m} mark={mark(m)} />
              <Player m={m} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const KINDS = ['photo', 'audio', 'video', 'document'] as const;

export const mediaPage = page<Media[]>('mediateka', {
  load: ({ get }) => get('/media'),
  head: (_, t) => ({
    title: t('media.title'),
    description: KINDS.map((k) => t(`media.${k}.text`)).join(', '),
  }),
  View: ({ data }) => {
    const { t } = useSite();
    const [params] = useSearchParams();
    const kind = KINDS.find((k) => k === params.get('nov'));
    const list = data.filter((m) => !kind || m.kind === kind);
    const chip = (to: string, label: string, on: boolean) => (
      <li key={to}>
        <A
          className={on ? 'chip chip-on' : 'chip'}
          to={to}
          aria-current={on ? 'true' : undefined}
          preventScrollReset
        >
          {label}
        </A>
      </li>
    );
    return (
      <Page>
        <h1 className="h1">{t('media.title')}</h1>
        <ul className="chips" aria-label={t('media.kind')}>
          {chip('/mediateka', t('media.all'), !kind)}
          {KINDS.map((k) => chip(`/mediateka?nov=${k}`, t(`media.${k}`), k === kind))}
          {chip('/mediateka/biblioqrafiya', t('media.books'), false)}
        </ul>
        {list.length ? (
          <MediaGrid key={kind} media={list} />
        ) : (
          <Empty
            action={t('village.missing.button')}
            to={submitPath(kind === 'document' ? 'document' : kind === 'photo' ? 'photo' : 'memory')}
          >
            {t('media.empty')}
          </Empty>
        )}
      </Page>
    );
  },
});

const BOOKS = ['book', 'archive', 'article', 'interview', 'site'] as const;

export const booksPage = page<Api['Source'][]>('mediateka/biblioqrafiya', {
  load: ({ get }) => get('/bibliography'),
  head: (_, t) => ({ title: t('media.books'), description: t('media.books.text') }),
  View: ({ data }) => {
    const { t } = useSite();
    return (
      <Page>
        <Crumbs items={[{ label: t('media.title'), to: '/mediateka' }, { label: t('media.books') }]} />
        <h1 className="h1">{t('media.books')}</h1>
        <p className="lead">{t('media.books.text')}</p>
        {!data.length && <p>{t('books.empty')}</p>}
        {BOOKS.map((kind) => {
          const list = data.filter((s) => s.kind === kind);
          return (
            list.length > 0 && (
              <section key={kind} className="block">
                <h2 className="h2">{t(`books.${kind}`)}</h2>
                <Sources list={list} title={false} />
              </section>
            )
          );
        })}
      </Page>
    );
  },
});
