import { FolderOpen, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  api,
  ApiError,
  infoOf,
  putBytes,
  type Citation,
  type ErrorInfo,
  type Item,
  type Schemas,
  type Upload,
} from '../api';
import { errorText, useI18n } from '../i18n';
import { emptyWork, toData, workOf, type Values, type Work } from '../lib/form';
import { sendParts, type Transport } from '../lib/upload';
import { useSession } from '../session';
import { Btn, Note } from './base';
import { EntityFields } from './EntityFields';
import { Field } from './Field';
import { closedBecause, OnSite, Thumb } from './media';
import { SourcePicker } from './Sources';
import { useToast } from './toast';

const MAX = 500 * 2 ** 20;

interface Job {
  key: number;
  file: File;
  share: number;
  error: ErrorInfo | null;
  item: Item | null;
  same: Schemas['Duplicate'][];
}

/** По этому имени тот же файл, выбранный после обрыва ещё раз, продолжится с того же места. */
const memory = (f: File) => `upload:${f.name}:${f.size}:${f.lastModified}`;

function transport(file: File, signal: AbortSignal): Transport {
  let size = 0;
  const remember = (u: Upload) => {
    size = u.part_size;
    return u;
  };
  return {
    start: async () =>
      remember(await api.post<Upload>('/uploads', { file_name: file.name, size: file.size })),
    state: async (id) => {
      try {
        return remember(await api.get<Upload>(`/uploads/${id}`));
      } catch (e) {
        if (infoOf(e).code === 'not_found') return null;
        throw e;
      }
    },
    put: (id, n, onSent) =>
      putBytes(`/uploads/${id}/parts/${n}`, file.slice(n * size, (n + 1) * size), onSent, signal),
    temporary: (e) => !signal.aborted && e instanceof ApiError && (e.status === 0 || e.status >= 500),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

interface Props {
  /** Один файл для поля формы: после сохранения окно закрывается. */
  single?: boolean;
  onDone?: (it: Item) => void;
}

/** Загрузка файлов и сразу права, владелец, источник. Файлы идут по одному: связь у редактора бывает слабой. */
export function Uploader({ single, onDone }: Props) {
  const { t } = useI18n();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const next = useRef(1);
  const line = useRef<Promise<void>>(Promise.resolve());

  const set = (key: number, part: Partial<Job>) =>
    setJobs((list) => list.map((j) => (j.key === key ? { ...j, ...part } : j)));

  const run = async (job: Job) => {
    const key = memory(job.file);
    set(job.key, { error: null });
    try {
      if (job.file.size > MAX)
        throw new ApiError(422, { code: 'invalid', fields: { file: 'file_too_large' } });
      const id = await sendParts(
        job.file.size,
        localStorage.getItem(key),
        transport(job.file, new AbortController().signal),
        (id) => localStorage.setItem(key, id),
        (share) => set(job.key, { share }),
      );
      const out = await api.post<Schemas['FinishOut']>(`/uploads/${id}/finish`, {
        version: 0,
        data: {},
        fact: '',
        citations: [],
      });
      localStorage.removeItem(key);
      set(job.key, { item: out.item, same: out.duplicates, share: 1 });
    } catch (e) {
      const info = infoOf(e);
      if (info.fields && info.fields.file !== 'parts_missing') localStorage.removeItem(key); // файл не подходит
      set(job.key, { error: info });
    }
  };
  const add = (files: FileList | null) => {
    if (!files) return;
    const fresh = [...files]
      .slice(0, single ? 1 : undefined)
      .map((file): Job => ({ key: next.current++, file, share: 0, error: null, item: null, same: [] }));
    setJobs((list) => [...list, ...fresh]);
    for (const j of fresh) line.current = line.current.then(() => run(j));
  };

  return (
    <div className="uploader">
      {!(single && jobs.length > 0) && (
        <div
          className={over ? 'drop over' : 'drop'}
          role="group"
          aria-label={t('up.new')}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            add(e.dataTransfer.files);
          }}
        >
          <Btn kind="main" icon={FolderOpen} onClick={() => input.current?.click()}>
            {t(single ? 'up.chooseOne' : 'up.choose')}
          </Btn>
          <p>{t('up.drop')}</p>
          <p className="help">{t('up.kinds')}</p>
          <input
            ref={input}
            type="file"
            hidden
            multiple={!single}
            accept="image/*,audio/*,application/pdf"
            aria-label={t('up.choose')}
            onChange={(e) => {
              add(e.target.files);
              e.target.value = ''; // тот же файл можно выбрать ещё раз
            }}
          />
        </div>
      )}
      <ul className="jobs">
        {jobs.map((j) => (
          <li key={j.key} className="box">
            {j.item ? (
              <Uploaded first={j.item} same={j.same} onDone={onDone} />
            ) : (
              <Sending job={j} onRetry={() => (line.current = line.current.then(() => run(j)))} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Sending({ job, onRetry }: { job: Job; onRetry: () => void }) {
  const i18n = useI18n();
  const { t, err } = i18n;
  const percent = Math.floor(job.share * 100);
  const field = Object.values(job.error?.fields ?? {})[0];
  const resumable = !field || field === 'parts_missing';
  return (
    <>
      <strong className="pre">{job.file.name}</strong>
      {job.error ? (
        <Note kind="bad" live>
          <p>{field ? err(field) : errorText(i18n, job.error)}</p>
          {resumable && (
            <>
              <p>{t('up.kept', { n: percent })}</p>
              <Btn kind="main" icon={RotateCcw} onClick={onRetry}>
                {t('up.resume')}
              </Btn>
            </>
          )}
        </Note>
      ) : (
        <>
          <progress max={100} value={percent} aria-label={job.file.name} />
          <p>
            {percent === 100 ? t('up.checking') : percent ? t('up.sending', { n: percent }) : t('up.waiting')}
          </p>
        </>
      )}
    </>
  );
}

const QUICK = ['title_az', 'rights', 'owner_name', 'village_id', 'date_label', 'description'];

/** Файл уже на сервере черновиком. Без прав он на сайте не появится, поэтому спрашиваем сразу. */
function Uploaded({ first, same, onDone }: { first: Item; same: Job['same']; onDone?: (it: Item) => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const { entity, canPublish } = useSession();
  const { fail } = useToast();
  const e = entity('media')!;
  const [item, setItem] = useState(first);
  const [work, setWork] = useState<Work>(() => ({ ...emptyWork(e), ...workOf(e, first) }));
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const cite: Citation | undefined = work.citations[0];

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let it = await api.put<Item>(`/content/media/${item.id}`, {
        version: item.version,
        data: toData(e, work.data),
        fact: work.fact,
        citations: work.citations,
      });
      setItem(it); // если публикация не пройдёт, повтор должен идти с новой версией
      if (canPublish && it.data.rights === 'open' && it.status === 'draft')
        it = await api.post<Item>(`/content/media/${it.id}/status`, {
          version: it.version,
          status: 'published',
        });
      setItem(it);
      setSaved(true);
      onDone?.(it);
    } catch (x) {
      if (infoOf(x).fields) setError(infoOf(x));
      else fail(x);
    } finally {
      setBusy(false);
    }
  };
  if (saved)
    return (
      <div className="saved-file">
        <Thumb id={item.id} kind={String(item.data.kind)} />
        <div>
          <Link to={`/content/media/${item.id}`}>
            <strong>{item.title}</strong>
          </Link>
          <p>
            <OnSite item={item} />
          </p>
        </div>
      </div>
    );
  const open = work.data.rights === 'open';
  return (
    <>
      <div className="saved-file">
        <Thumb id={item.id} kind={String(item.data.kind)} />
        <p>{t('up.ready')}</p>
      </div>
      {same.length > 0 && (
        <Note kind="warn">
          <p>{t('up.same')}</p>
          <ul>
            {same.map((d) => (
              <li key={d.id}>
                <Link to={`/content/media/${d.id}`} target="_blank">
                  {d.title}
                </Link>
              </li>
            ))}
          </ul>
        </Note>
      )}
      {error && (
        <Note kind="bad" live>
          {errorText(i18n, error)}
        </Note>
      )}
      <EntityFields
        entity={e}
        only={QUICK}
        form={work.data}
        labels={work.labels}
        errors={error?.fields ?? {}}
        onChange={(name, v, label) =>
          setWork((w) => ({
            ...w,
            data: { ...w.data, [name]: v } as Values,
            labels: label === undefined ? w.labels : { ...w.labels, [name]: label },
          }))
        }
      />
      <Field label={t('pop.source')} help={t('cites.findHelp')}>
        {(control) => (
          <SourcePicker
            control={control}
            value={cite?.source_id ?? null}
            label={cite?.source_title ?? ''}
            onChange={(id, title) =>
              setWork((w) => ({
                ...w,
                citations: id ? [{ source_id: id, source_title: title, field: '', page: '', claim: '' }] : [],
              }))
            }
          />
        )}
      </Field>
      {!open && (
        <Note kind="warn">
          {t(work.data.rights === 'closed' ? 'media.why.forbidden' : 'media.why.rights')}
        </Note>
      )}
      <Btn kind="main" busy={busy} onClick={() => void save()}>
        {t(open && canPublish ? 'saveAndPublish' : 'save')}
      </Btn>
      {closedBecause(item).includes('status') && !canPublish && <p className="help">{t('up.author')}</p>}
    </>
  );
}
