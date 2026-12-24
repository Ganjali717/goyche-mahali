import { Check as CheckIcon, Save } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  api,
  infoOf,
  type Draft,
  type Entity,
  type ErrorInfo,
  type FieldDef,
  type FieldTranslation,
  type Schemas,
  type Translations,
} from '../api';
import { errorText, useI18n } from '../i18n';
import { htmlText } from '../lib/diff';
import { current, isDirty, toSend, type Edit } from '../lib/translate';
import { useSession } from '../session';
import { NotFound } from '../Shell';
import { Async, Btn, Loading, Note, Page, useLoad } from '../ui/base';
import { DataTable } from '../ui/DataTable';
import { Check, Field } from '../ui/Field';
import { useToast } from '../ui/toast';
import { DraftOffer, LeaveGuard, useAutosave } from '../ui/work';

const RichText = lazy(() => import('../ui/RichText'));

type To = 'ru' | 'en';
const PER = 50;

export function TranslationsPage() {
  const { t, l, code } = useI18n();
  const { schema } = useSession();
  const [query, setQuery] = useSearchParams();
  const list = schema.filter((e) => e.fields.some((f) => f.translate));
  const name = query.get('entity') ?? 'village';
  const lang = query.get('lang') === 'en' ? 'en' : 'ru';
  const state = query.get('state') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const q = query.get('q') ?? '';
  const [text, setText] = useState(q);
  const key = `/translations/${name}?${new URLSearchParams({ lang, state, q, page: String(page) })}`;
  const loaded = useLoad(key, () => api.get<Schemas['TranslationList']>(key));
  const set = (part: Record<string, string>) => {
    const next = new URLSearchParams(query);
    if (!('page' in part)) next.delete('page');
    for (const [k, v] of Object.entries(part)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setQuery(next);
  };
  return (
    <Page title={t('nav.translations')}>
      <p>{t('tr.text')}</p>
      <search className="filters">
        <div className="filter-grid">
          <Field label={t('tr.what')}>
            {(p) => (
              <select {...p} value={name} onChange={(e) => set({ entity: e.target.value })}>
                {list.map((e) => (
                  <option key={e.name} value={e.name}>
                    {l(e.label)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('tr.lang')}>
            {(p) => (
              <select {...p} value={lang} onChange={(e) => set({ lang: e.target.value })}>
                <option value="ru">Русский</option>
                <option value="en">English</option>
              </select>
            )}
          </Field>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set({ q: text.trim() });
            }}
          >
            <Field label={t('search')}>
              {(p) => (
                <input
                  {...p}
                  type="search"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onBlur={() => text.trim() !== q && set({ q: text.trim() })}
                />
              )}
            </Field>
          </form>
        </div>
        <div className="row" role="group" aria-label={t('col.status')}>
          {['', 'todo', 'waiting', 'stale'].map((s) => (
            <Btn key={s} aria-pressed={s === state} onClick={() => set({ state: s })}>
              {code('tr.state', s || 'all')}
            </Btn>
          ))}
        </div>
      </search>
      <Async of={loaded}>
        {(out) => (
          <>
            <p role="status">{t('found', { n: out.total })}</p>
            {out.items.length ? (
              <DataTable
                caption={t('nav.translations')}
                rows={out.items}
                columns={[
                  {
                    key: 'title',
                    label: t('tr.what'),
                    view: (r) => (
                      <Link className="title" to={`/translations/${name}/${r.id}?lang=${lang}`}>
                        {r.title}
                      </Link>
                    ),
                  },
                  {
                    key: 'done',
                    label: t('tr.done'),
                    view: (r) => t('page.of', { page: r.done, pages: r.total }),
                  },
                  {
                    key: 'state',
                    label: t('col.status'),
                    view: (r) => (
                      <span className="row">
                        {r.waiting > 0 && (
                          <span className="tag s-review">{t('tr.waiting', { n: r.waiting })}</span>
                        )}
                        {r.stale > 0 && (
                          <span className="tag f-disputed">{t('tr.stale', { n: r.stale })}</span>
                        )}
                        {r.done === r.total && <span className="tag s-published">{t('tr.ready')}</span>}
                      </span>
                    ),
                  },
                ]}
              />
            ) : (
              <Note>{t('list.empty')}</Note>
            )}
            {out.total > PER && (
              <nav className="pager" aria-label={t('pages')}>
                <Btn disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>
                  {t('page.prev')}
                </Btn>
                <span>{t('page.of', { page, pages: Math.ceil(out.total / PER) })}</span>
                <Btn disabled={page * PER >= out.total} onClick={() => set({ page: String(page + 1) })}>
                  {t('page.next')}
                </Btn>
              </nav>
            )}
          </>
        )}
      </Async>
    </Page>
  );
}

export function TranslationRoute() {
  const { entity: name = '', id = '' } = useParams();
  const { entity, can } = useSession();
  const e = entity(name);
  const loaded = useLoad(`${name}/${id}`, async () => {
    const [first, draft] = await Promise.all([
      api.get<Translations>(`/translations/${name}/${id}`),
      can('translate') ? api.get<Draft>(`/drafts/tr.${name}/${id}`) : null,
    ]);
    return { first, draft: draft?.found ? draft : null };
  });
  if (!e || loaded.error?.code === 'not_found') return <NotFound />;
  return (
    <Async of={loaded}>{(d) => <Editor key={`${name}/${id}`} entity={e} id={Number(id)} {...d} />}</Async>
  );
}

const AUTOSAVED = { idle: 'unsaved', saved: 'autosaved', failed: 'autosaveFailed' } as const;
const NAMES: Record<To, string> = { ru: 'Русский', en: 'English' };
type Edits = Record<To, Record<string, Edit>>;

function Editor(props: { entity: Entity; id: number; first: Translations; draft: Draft | null }) {
  const { entity, id, first } = props;
  const i18n = useI18n();
  const { t, l } = i18n;
  const { can } = useSession();
  const { say, fail } = useToast();
  const [query] = useSearchParams();
  const [data, setData] = useState(first);
  const [edits, setEdits] = useState<Edits>({ ru: {}, en: {} });
  const [draft, setDraft] = useState(props.draft);
  const [error, setError] = useState<{ lang: To; info: ErrorInfo } | null>(null);
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<To>(query.get('lang') === 'en' ? 'en' : 'ru');
  const [round, setRound] = useState(0); // после сохранения поля перечитывают текст, очищенный сервером
  const mayEdit = can('translate');
  const mayPublish = can('translate.publish');

  const dirty = (['ru', 'en'] as const).some((x) => isDirty(data.langs[x] ?? [], edits[x]));
  const autosave = useAutosave(`tr.${entity.name}/${id}`, 0, edits, dirty, mayEdit && !draft);
  const guard = useRef(dirty);
  useEffect(() => {
    guard.current = dirty;
  }, [dirty]);
  const isGuarded = useCallback(() => guard.current, []);

  const save = async (lang: To, publish: boolean): Promise<boolean> => {
    const fields = toSend(data.langs[lang] ?? [], edits[lang], publish);
    if (!fields.length) return true;
    setBusy(`${lang}${publish}`);
    setError(null);
    try {
      setData(await api.put<Translations>(`/translations/${entity.name}/${id}/${lang}`, { fields, publish }));
      setEdits((e) => ({ ...e, [lang]: {} }));
      setRound((n) => n + 1);
      say(t(publish ? 'tr.published' : mayPublish ? 'done.saved' : 'tr.sent'));
      return true;
    } catch (e) {
      if (infoOf(e).fields) setError({ lang, info: infoOf(e) });
      else fail(e);
      return false;
    } finally {
      setBusy('');
    }
  };
  const saveAll = async () => {
    for (const lang of ['ru', 'en'] as const)
      if (isDirty(data.langs[lang] ?? [], edits[lang]) && !(await save(lang, false))) return false;
    guard.current = false;
    return true;
  };
  const fields = entity.fields.filter((f) => f.translate);
  const source = (name: string) => data.langs.ru?.find((x) => x.field === name)?.source ?? '';
  const filled = fields.filter((f) => source(f.name));

  return (
    <Page
      title={`${t('tr.title')}: ${data.title}`}
      before={
        <p className="crumb">
          <Link to={`/translations?entity=${entity.name}&lang=${tab}`}>← {t('nav.translations')}</Link>{' '}
          <Link to={`/content/${entity.name}/${id}`}>{t('tr.toItem')}</Link>
        </p>
      }
    >
      <p>{t(mayPublish ? 'tr.helpEditor' : mayEdit ? 'tr.helpTranslator' : 'view.only')}</p>
      {data.no_machine && <Note kind="warn">{t('tr.noMachine')}</Note>}
      {!filled.length && <Note>{t('tr.nothing')}</Note>}
      <div className="row tr-tabs" role="group" aria-label={t('tr.lang')}>
        {(['ru', 'en'] as const).map((x) => (
          <Btn key={x} aria-pressed={tab === x} onClick={() => setTab(x)}>
            {NAMES[x]}
          </Btn>
        ))}
      </div>
      <div className={`tr-grid show-${tab}`}>
        {filled.map((f) => (
          <section key={f.name} className="box tr-field">
            <h2>{l(f.label)}</h2>
            <div className="tr-row">
              <div className="col-az" lang="az">
                <h3>Azərbaycanca</h3>
                <p className="pre">{f.kind === 'rich' ? htmlText(source(f.name)) : source(f.name)}</p>
              </div>
              {(['ru', 'en'] as const).map((lang) => {
                const ft = data.langs[lang]!.find((x) => x.field === f.name)!;
                return (
                  <div key={lang} className={`col-${lang}`}>
                    <h3 lang={lang}>{NAMES[lang]}</h3>
                    <OneField
                      key={`${lang}${round}`}
                      field={f}
                      tr={ft}
                      edit={edits[lang][f.name] ?? current(ft)}
                      noMachine={data.no_machine}
                      readOnly={!mayEdit}
                      error={error?.lang === lang ? error.info.fields?.[f.name] : undefined}
                      onChange={(e) => setEdits((all) => ({ ...all, [lang]: { ...all[lang], [f.name]: e } }))}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {mayEdit && filled.length > 0 && (
          <div className="savebar tr-row">
            <div className="col-az">
              <p className="saving" role="status">
                {t(!dirty ? 'allSaved' : AUTOSAVED[autosave.state])}
              </p>
            </div>
            {(['ru', 'en'] as const).map((lang) => (
              <div key={lang} className={`col-${lang}`}>
                {error?.lang === lang && (
                  <Note kind="bad" live>
                    {errorText(i18n, error.info)}
                  </Note>
                )}
                <div className="row">
                  {mayPublish && (
                    <Btn
                      kind="main"
                      icon={CheckIcon}
                      busy={busy === `${lang}true`}
                      disabled={!!busy || !toSend(data.langs[lang]!, edits[lang], true).length}
                      onClick={() => void save(lang, true)}
                    >
                      {t('tr.publish', { lang: NAMES[lang] })}
                    </Btn>
                  )}
                  <Btn
                    kind={mayPublish ? 'plain' : 'main'}
                    icon={Save}
                    busy={busy === `${lang}false`}
                    disabled={!!busy || !isDirty(data.langs[lang]!, edits[lang])}
                    onClick={() => void save(lang, false)}
                  >
                    {t(mayPublish ? 'tr.saveDraft' : 'tr.send', { lang: NAMES[lang] })}
                  </Btn>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {draft && (
        <DraftOffer
          draft={draft}
          onRestore={() => {
            const saved = draft.data as Edits;
            setEdits({ ru: saved.ru ?? {}, en: saved.en ?? {} });
            setRound((n) => n + 1);
            autosave.markStored();
            setDraft(null);
          }}
          onDrop={() => {
            void autosave.clear();
            setDraft(null);
          }}
        />
      )}
      {mayEdit && <LeaveGuard dirty={isGuarded} onSave={saveAll} />}
    </Page>
  );
}

function OneField(props: {
  field: FieldDef;
  tr: FieldTranslation;
  edit: Edit;
  noMachine: boolean;
  readOnly: boolean;
  error?: string;
  onChange: (e: Edit) => void;
}) {
  const { field: f, tr, edit, readOnly } = props;
  const { t, l, err, code } = useI18n();
  const plain = (s: string) => (f.kind === 'rich' ? htmlText(s) : s);
  const state = tr.pending !== null ? 'pending' : tr.status;
  return (
    <div className="stack">
      <p>
        <span className={`tag tr-${state}`}>{code('tr.status', state)}</span>{' '}
        {tr.is_machine && <span className="tag s-review">{t('tr.machine')}</span>}
      </p>
      {tr.stale && <Note kind="warn">{t('tr.changed')}</Note>}
      {readOnly ? (
        <p className="pre">{plain(edit.value) || <span className="none">{t('empty')}</span>}</p>
      ) : (
        <Field label={t('tr.input')} error={props.error && err(props.error, { n: f.maxLen ?? '' })}>
          {(p) =>
            f.kind === 'rich' ? (
              <Suspense fallback={<Loading />}>
                <RichText
                  control={p}
                  label={`${l(f.label)}: ${t('tr.input')}`}
                  value={edit.value}
                  onChange={(value) => props.onChange({ ...edit, value })}
                />
              </Suspense>
            ) : (
              <textarea
                {...p}
                rows={f.kind === 'area' ? 4 : 2}
                maxLength={f.maxLen}
                value={edit.value}
                onChange={(e) => props.onChange({ ...edit, value: e.target.value })}
              />
            )
          }
        </Field>
      )}
      {!readOnly && !props.noMachine && edit.value && (
        <Check
          label={t('tr.isMachine')}
          checked={edit.machine}
          onChange={(machine) => props.onChange({ ...edit, machine })}
        />
      )}
      {tr.pending !== null && (
        <details>
          <summary>{t('tr.live')}</summary>
          <p className="pre">{plain(tr.value)}</p>
        </details>
      )}
    </div>
  );
}
