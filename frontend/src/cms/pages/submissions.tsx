import { Check as CheckIcon, FileText, Hand, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, infoOf, type ErrorInfo, type Schemas, type Submission } from '../api';
import { errorText, useI18n } from '../i18n';
import { useSession } from '../session';
import { NotFound } from '../Shell';
import { Async, Btn, Dialog, Note, Page, useLoad, useWhen } from '../ui/base';
import { Check, Field, TextField } from '../ui/Field';
import { Audio } from '../ui/media';
import { RefPicker } from '../ui/RefPicker';
import { useToast } from '../ui/toast';

const STATES = ['new', 'in_work', 'accepted', 'rejected'];
const KINDS = ['memory', 'photo', 'document', 'person', 'family'];

export function SubmissionsPage() {
  const { t, code } = useI18n();
  const when = useWhen();
  const [query, setQuery] = useSearchParams();
  const state = query.get('state') ?? 'new';
  const kind = query.get('kind') ?? '';
  const loaded = useLoad(`${state}-${kind}`, () =>
    api.get<Schemas['SubmissionList']>(
      `/submissions?state=${encodeURIComponent(state)}&kind=${encodeURIComponent(kind)}`,
    ),
  );
  const go = (s: string, k: string) => setQuery(k ? { state: s, kind: k } : { state: s });
  return (
    <Page title={t('nav.submissions')}>
      <p>{t('sub.text')}</p>
      <Async of={loaded}>
        {(list) => (
          <>
            <div className="row" role="group" aria-label={t('col.status')}>
              {STATES.map((s) => (
                <Btn key={s} aria-pressed={s === state} onClick={() => go(s, kind)}>
                  {code('sub.state', s)}: {list.counts[s] ?? 0}
                </Btn>
              ))}
            </div>
            <Field label={t('sub.kind')}>
              {(p) => (
                <select {...p} className="short" value={kind} onChange={(e) => go(state, e.target.value)}>
                  <option value="">{t('any')}</option>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {code('sub.kind', k)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {!list.items.length && <Note>{t('sub.none')}</Note>}
            <ul className="cards box">
              {list.items.map((x) => (
                <li key={x.id}>
                  <Link to={`/submissions/${x.id}`}>
                    <strong>
                      {code('sub.kind', x.kind)}: {x.sender_name || t('sub.anonymous')}
                    </strong>
                    <span className="clip">{x.body || x.file_name}</span>
                    <small>
                      {when(x.created_at)}
                      {(x.village || x.village_text) && `, ${x.village || x.village_text}`}
                      {x.file_name && `, ${t('sub.withFile')}`}
                      {x.handled_by_name && `. ${x.handled_by_name}`}
                    </small>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Async>
    </Page>
  );
}

export function SubmissionRoute() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const loaded = useLoad(id, () => api.get<Submission>(`/submissions/${id}`));
  if (!can('submissions')) return <NotFound code="forbidden" />;
  if (loaded.error?.code === 'not_found') return <NotFound />;
  return (
    <Async of={loaded}>
      {(x) => <OneSubmission key={`${x.id}${x.state}`} x={x} reload={loaded.reload} />}
    </Async>
  );
}

interface Form {
  title: string;
  body: string;
  village_id: number | null;
  village: string;
}

function OneSubmission({ x, reload }: { x: Submission; reload: () => void }) {
  const i18n = useI18n();
  const { t, l, err, code } = i18n;
  const { entity } = useSession();
  const { say, fail } = useToast();
  const when = useWhen();
  // сервер хранит только присланный текст, поэтому правку до решения бережём в этой вкладке
  const slot = `submission:${x.id}`;
  const [form, setForm] = useState<Form>(() => {
    const kept = sessionStorage.getItem(slot);
    if (kept) return JSON.parse(kept) as Form;
    return { title: '', body: x.body, village_id: x.village_id, village: x.village };
  });
  const [rights, setRights] = useState(false);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const closed = x.state === 'accepted';
  useEffect(() => {
    if (!closed) sessionStorage.setItem(slot, JSON.stringify(form));
  }, [slot, form, closed]);

  const send = async (step: 'take' | 'reject' | 'accept', body: object) => {
    setBusy(step);
    setError(null);
    try {
      await api.post(`/submissions/${x.id}/${step}`, body);
      say(t(`sub.done.${step}`));
      if (step === 'accept') sessionStorage.removeItem(slot);
      setRejecting(false);
      reload();
    } catch (e) {
      const info = infoOf(e);
      if (info.code === 'conflict') {
        say(info.by && info.by !== 'accepted' ? t('sub.taken', { who: info.by }) : t('sub.already')); // решил кто-то другой
        reload();
      } else if (info.fields) {
        setError(info);
        if (step === 'accept') requestAnimationFrame(() => document.getElementById('problems')?.focus());
      } else fail(e);
    } finally {
      setBusy('');
    }
  };
  const field = (name: string) => error?.fields?.[name] && err(error.fields[name], { n: 200 });
  const needsTitle = x.kind !== 'photo' && x.kind !== 'document';
  const result = x.result_id ? entity(x.result_type) : undefined;
  return (
    <Page
      title={`${code('sub.kind', x.kind)}: ${x.sender_name || t('sub.anonymous')}`}
      before={
        <p className="crumb">
          <Link to="/submissions">← {t('nav.submissions')}</Link>
        </p>
      }
    >
      <p className="meta">
        <span className={`tag q-${x.state}`}>{code('sub.state', x.state)}</span>
        <span>
          {t('sub.sent', { when: when(x.created_at) })}
          {x.handled_by &&
            `. ${t('sub.handled', { who: x.handled_by, when: when(x.handled_at ?? x.created_at) })}`}
        </span>
      </p>
      {result && (
        <Note>
          <p>{t('sub.result')}</p>
          <Link className="btn main" to={`/content/${x.result_type}/${x.result_id}`}>
            <CheckIcon aria-hidden />
            <span>{t('sub.openResult', { what: l(result.one) })}</span>
          </Link>
        </Note>
      )}
      {x.state === 'rejected' && <Note kind="warn">{t('sub.rejectedWhy', { note: x.note })}</Note>}
      <dl className="view">
        <div>
          <dt>{t('sub.contact')}</dt>
          <dd>{x.contact || <span className="none">{t('empty')}</span>}</dd>
        </div>
        <div>
          <dt>{t('sub.village')}</dt>
          <dd>{x.village_text || <span className="none">{t('empty')}</span>}</dd>
        </div>
        {(closed || form.body !== x.body) && x.body && (
          <div>
            <dt>{t('sub.original')}</dt>
            <dd className="pre">{x.body}</dd>
          </div>
        )}
      </dl>
      {x.file_name && <SentFile x={x} />}
      {!closed && (
        <form
          className="stack narrow"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void send('accept', {
              note: x.note,
              rights_checked: rights,
              title: form.title.trim(),
              village_id: form.village_id,
              body: form.body,
            });
          }}
        >
          <h2>{t('sub.make')}</h2>
          {error && !rejecting && (
            <div className="note bad" id="problems" role="alert" tabIndex={-1}>
              <p>{errorText(i18n, error)}</p>
              {field('file') && <p>{field('file')}</p>}
            </div>
          )}
          <TextField
            label={t(needsTitle ? `sub.title.${x.kind === 'memory' ? 'memory' : 'name'}` : 'sub.title.file')}
            help={needsTitle ? undefined : t('sub.titleHelp')}
            maxLength={200}
            error={field('title')}
            value={form.title}
            onChange={(title) => setForm({ ...form, title })}
          />
          <Field
            label={t('sub.villagePick')}
            help={x.village_text && t('sub.villageHelp', { text: x.village_text })}
          >
            {(p) => (
              <RefPicker
                control={p}
                entity="village"
                value={form.village_id}
                label={form.village}
                onChange={(village_id, village) => setForm({ ...form, village_id, village })}
              />
            )}
          </Field>
          <Field label={t('sub.body')} help={t('sub.bodyHelp')}>
            {(p) => (
              <textarea
                {...p}
                rows={Math.min(16, 4 + Math.ceil(form.body.length / 70))}
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
            )}
          </Field>
          <Field label={t('sub.rights')} help={t('sub.rightsHelp')} error={field('rights_checked')} group>
            {() => <Check label={t('sub.rightsYes')} checked={rights} onChange={setRights} />}
          </Field>
          <Btn type="submit" kind="main" icon={CheckIcon} busy={busy === 'accept'} disabled={!!busy}>
            {t('sub.accept')}
          </Btn>
          <div className="row">
            {x.state !== 'in_work' && (
              <Btn
                icon={Hand}
                busy={busy === 'take'}
                disabled={!!busy}
                onClick={() => void send('take', { note: x.note })}
              >
                {t('sub.take')}
              </Btn>
            )}
            {x.state !== 'rejected' && (
              <Btn icon={X} disabled={!!busy} onClick={() => setRejecting(true)}>
                {t('sub.reject')}
              </Btn>
            )}
          </div>
        </form>
      )}
      {rejecting && (
        <Reject
          busy={busy === 'reject'}
          error={field('note')}
          onClose={() => {
            setRejecting(false);
            setError(null);
          }}
          onYes={(note) => void send('reject', { note })}
        />
      )}
    </Page>
  );
}

function SentFile({ x }: { x: Submission }) {
  const { t } = useI18n();
  if (!x.file_url)
    return (
      <Note kind="warn">
        {t(x.scan === 'infected' ? 'sub.infected' : 'sub.scanning', { name: x.file_name })}
      </Note>
    );
  return (
    <section className="box media-view">
      {x.file_mime.startsWith('image/') && <img src={x.file_url} alt={t('sub.photoAlt')} />}
      {x.file_mime.startsWith('audio/') && <Audio url={x.file_url} label={x.file_name} />}
      <a className="btn plain" href={x.file_url} target="_blank" rel="noreferrer">
        <FileText aria-hidden />
        <span>
          {t('media.openFile')}: {x.file_name}
        </span>
      </a>
    </section>
  );
}

function Reject(props: {
  busy: boolean;
  error?: string;
  onYes: (note: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  return (
    <Dialog title={t('sub.rejectTitle')} onClose={props.onClose}>
      <Field label={t('sub.why')} help={t('sub.whyHelp')} error={props.error}>
        {(p) => <textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" icon={X} busy={props.busy} onClick={() => props.onYes(note)}>
          {t('sub.reject')}
        </Btn>
      </div>
    </Dialog>
  );
}
