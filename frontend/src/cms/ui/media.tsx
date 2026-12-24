import { FileText, Film, Image as ImageIcon, Music, Upload as UploadIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, type FileCopy, type ListItem, type Schemas } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { Async, Btn, Dialog, Note, useLoad } from './base';
import type { ControlProps } from './Field';
import { RefPicker } from './RefPicker';
import { Uploader } from './Uploader';

type Files = FileCopy[];

const FRESH_MS = 10 * 60_000; // подписанная ссылка живёт 15 минут
const cache = new Map<number, { at: number; files: Promise<Files> }>();
let queue: { ids: Set<number>; answer: Promise<Record<string, Files>> } | null = null;

/** Превью просят десятки карточек сразу: собираем номера и спрашиваем одним запросом. */
function askFiles(id: number, again = false): Promise<Files> {
  const known = cache.get(id);
  if (known && !again && Date.now() - known.at < FRESH_MS) return known.files;
  if (!queue || queue.ids.size >= 200) {
    const ids = new Set<number>();
    const answer = new Promise((r) => setTimeout(r, 20)).then(() => {
      if (queue?.ids === ids) queue = null;
      return api.get<Record<string, Files>>(`/media-files?ids=${[...ids].join(',')}`);
    });
    queue = { ids, answer };
  }
  queue.ids.add(id);
  const files = queue.answer.then((all) => all[id] ?? []);
  cache.set(id, { at: Date.now(), files });
  files.catch(() => cache.delete(id));
  return files;
}

export function useFiles(id: number) {
  const [files, setFiles] = useState<Files | null>(null);
  useEffect(() => {
    let alive = true;
    askFiles(id).then(
      (f) => alive && setFiles(f),
      () => alive && setFiles([]),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  /** Ссылка протухла: страница долго была открыта. */
  const refresh = useCallback(() => {
    void askFiles(id, true).then(setFiles, () => undefined);
  }, [id]);
  return { files, refresh };
}

const ICONS = { photo: ImageIcon, audio: Music, video: Film, document: FileText };

/** Маленькая картинка материала; у звука и документа значок вида. */
export function Thumb({ id, kind, youtube }: { id: number; kind?: string; youtube?: string }) {
  const { files, refresh } = useFiles(id);
  const [tries, setTries] = useState(0);
  const small = files
    ?.filter((f) => f.mime.startsWith('image/'))
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
    .find((f) => (f.width ?? 0) >= 300 || f === files.at(-1));
  const picture = small ?? files?.find((f) => f.mime.startsWith('image/'));
  const Icon = ICONS[(kind || (youtube ? 'video' : 'photo')) as keyof typeof ICONS] ?? FileText;
  return (
    <span className="thumb">
      {picture && tries < 2 ? (
        <img
          src={picture.url}
          alt=""
          loading="lazy"
          onError={() => {
            setTries(tries + 1);
            refresh();
          }}
        />
      ) : (
        <Icon aria-hidden />
      )}
    </span>
  );
}

type MediaData = Pick<ListItem, 'status' | 'data'>;

/** Почему файл не виден на сайте. Пусто: виден. То же условие, что в app.Media.Sync. */
export function closedBecause(it: MediaData): ('rights' | 'forbidden' | 'status')[] {
  const out: ('rights' | 'forbidden' | 'status')[] = [];
  if (it.data.rights === 'closed') out.push('forbidden');
  else if (it.data.rights !== 'open') out.push('rights');
  if (it.status !== 'published') out.push('status');
  return out;
}

export function OnSite({ item }: { item: MediaData }) {
  const { t } = useI18n();
  const why = closedBecause(item);
  if (!why.length) return <strong className="onsite yes">{t('media.open')}</strong>;
  return (
    <span className="onsite">
      <strong>{t('media.closed')}</strong> {why.map((w) => t(`media.why.${w}`)).join(' ')}
    </span>
  );
}

/** Сам файл крупно: на странице материала. */
export function MediaView({ item }: { item: ListItem }) {
  const { t } = useI18n();
  const { files, refresh } = useFiles(item.id);
  const [tries, setTries] = useState(0);
  const youtube = String(item.data.youtube_id ?? '');
  const big = files?.toSorted((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
  const again = () => {
    if (tries > 2) return;
    setTries(tries + 1);
    refresh();
  };
  return (
    <section className="box media-view">
      {big?.mime.startsWith('image/') && <img src={big.url} alt={item.title} onError={again} />}
      {big?.mime.startsWith('audio/') && <Audio url={big.url} label={item.title} onError={again} />}
      {big && !/^(image|audio)\//.test(big.mime) && (
        <a className="btn plain" href={big.url} target="_blank" rel="noreferrer">
          <FileText aria-hidden />
          <span>{t('media.openFile')}</span>
        </a>
      )}
      {youtube && (
        <a
          className="btn plain"
          href={`https://www.youtube.com/watch?v=${youtube}`}
          target="_blank"
          rel="noreferrer"
        >
          <Film aria-hidden />
          <span>{t('media.watch')}</span>
        </a>
      )}
      <Note kind={closedBecause(item).length ? 'warn' : 'info'}>
        <OnSite item={item} />
      </Note>
    </section>
  );
}

export function Audio(props: { url: string; label: string; onError?: () => void }) {
  return (
    <audio controls preload="metadata" src={props.url} aria-label={props.label} onError={props.onError}>
      <track kind="captions" />
    </audio>
  );
}

/** Где используется файл. */
export function MediaUsage({ id }: { id: number }) {
  const { t, l } = useI18n();
  const { entity } = useSession();
  const loaded = useLoad(String(id), () => api.get<Schemas['CmsMediaUsageRow'][]>(`/media-usage/${id}`));
  return (
    <section className="box">
      <h2>{t('media.usage')}</h2>
      <Async of={loaded}>
        {(rows) =>
          rows.length ? (
            <ul className="plain-list">
              {rows.map((r) => (
                <li key={`${r.entity}${r.id}`}>
                  <Link to={`/content/${r.entity}/${r.id}`}>{r.title}</Link>
                  <small>{l(entity(r.entity)!.one)}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('usage.none')}</p>
          )
        }
      </Async>
    </section>
  );
}

/** Выбор файла в форме: с картинкой, и новый можно загрузить, не уходя со страницы. */
export function MediaPicker(props: {
  control: ControlProps;
  value: number | null;
  label: string;
  onChange: (id: number | null, title: string) => void;
}) {
  const { t } = useI18n();
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  return (
    <>
      <RefPicker {...props} entity="media" picture={(id) => <Thumb id={id} />} />
      {can('media.write') && (
        <Btn icon={UploadIcon} onClick={() => setOpen(true)}>
          {t('up.new')}
        </Btn>
      )}
      {open && (
        <Dialog title={t('up.new')} onClose={() => setOpen(false)}>
          <Uploader
            single
            onDone={(it) => {
              setOpen(false);
              props.onChange(it.id, it.title);
            }}
          />
        </Dialog>
      )}
    </>
  );
}
