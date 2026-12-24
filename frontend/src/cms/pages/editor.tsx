import {
  Archive,
  ArchiveRestore,
  Check,
  ExternalLink,
  Languages,
  Network,
  Save,
  Send,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, infoOf, type Draft, type Entity, type ErrorInfo, type Item } from '../api';
import { errorText, useI18n, type Key } from '../i18n';
import {
  CITES,
  emptyWork,
  FACT,
  partsOf,
  same,
  settleFact,
  toData,
  toForm,
  workOf,
  type Values,
  type Work,
} from '../lib/form';
import { compare, resolve, type Change } from '../lib/merge';
import { useSession } from '../session';
import { NotFound } from '../Shell';
import { Async, Btn, Confirm, FactTag, Note, Page, StatusTag, useLoad, useWhen } from '../ui/base';
import { ConflictDialog } from '../ui/Conflict';
import { EntityFields } from '../ui/EntityFields';
import { MediaUsage, MediaView } from '../ui/media';
import { Sources } from '../ui/Sources';
import { useToast } from '../ui/toast';
import { PartView, usePartLabel } from '../ui/values';
import { DraftOffer, LeaveGuard, Presence, useAutosave } from '../ui/work';
import { SourceUsage } from './usage';

export function EditorRoute() {
  const { entity: name = '', id = '' } = useParams();
  const { entity } = useSession();
  const e = entity(name);
  if (!e || !/^(new|[1-9]\d*)$/.test(id)) return <NotFound />;
  return <Loader key={`${name}/${id}`} entity={e} id={id === 'new' ? 0 : Number(id)} />;
}

function Loader({ entity, id }: { entity: Entity; id: number }) {
  const { canWrite, can } = useSession();
  const [query] = useSearchParams();
  const loaded = useLoad(`${entity.name}/${id}`, async () => {
    const item = id ? await api.get<Item>(`/content/${entity.name}/${id}`) : null;
    const mayDraft = can('content.write') && (item ? item.can_edit : canWrite(entity));
    const draft = mayDraft ? await api.get<Draft>(`/drafts/${entity.name}/${id}`) : null;
    return { item, draft };
  });
  if (!id && !canWrite(entity)) return <NotFound code="forbidden" />;
  if (loaded.error?.code === 'not_found') return <NotFound />;
  return (
    <Async of={loaded}>
      {({ item, draft }) => (
        <Editor
          entity={entity}
          first={item}
          draft={draft?.found ? draft : null}
          preset={Object.fromEntries(query)}
        />
      )}
    </Async>
  );
}

/** Что лежит в черновике. base нужен, чтобы и после восстановления честно решить конфликт версий. */
interface Stored {
  base: Values;
  work: Work;
}

/** Вкладки материала: сам материал, население села, история. */
export function Tabs({ entity, id }: { entity: string; id: number }) {
  const { t } = useI18n();
  const { schema } = useSession();
  const to = `/content/${entity}/${id}`;
  return (
    <nav className="tabs" aria-label={t('tabs')}>
      <NavLink to={to} end>
        {t('tab.main')}
      </NavLink>
      {entity === 'village' && (
        <NavLink to={`${to}/population`} end>
          {t('tab.population')}
        </NavLink>
      )}
      <NavLink to={`${to}/history`}>{t('tab.history')}</NavLink>
      {(entity === 'person' || entity === 'family') && (
        <NavLink to={`/tree?${entity}=${id}`}>
          <Network aria-hidden /> {t('nav.tree')}
        </NavLink>
      )}
      {schema.find((e) => e.name === entity)?.fields.some((f) => f.translate) && (
        <NavLink to={`/translations/${entity}/${id}`}>
          <Languages aria-hidden /> {t('tr.title')}
        </NavLink>
      )}
    </nav>
  );
}

export function BackToList({ entity }: { entity: Entity }) {
  const { l } = useI18n();
  return (
    <p className="crumb">
      <Link to={`/content/${entity.name}`}>← {l(entity.label)}</Link>
    </p>
  );
}

function presetWork(entity: Entity, preset: Record<string, string>): Work {
  const data: Values = {};
  for (const f of entity.fields)
    if (preset[f.name]) data[f.name] = f.kind === 'ref' ? Number(preset[f.name]) : preset[f.name];
  // файл появляется только через загрузку, без файла можно завести лишь видео
  if (entity.name === 'media') data.kind = 'video';
  return emptyWork(entity, data);
}

function Editor(props: {
  entity: Entity;
  first: Item | null;
  draft: Draft | null;
  preset: Record<string, string>;
}) {
  const { entity } = props;
  const i18n = useI18n();
  const { t, l } = i18n;
  const { can, canPublish } = useSession();
  const { say, fail } = useToast();
  const navigate = useNavigate();
  const partLabel = usePartLabel(entity);

  const [item, setItem] = useState(props.first);
  const [work, setWork] = useState<Work>(() =>
    item ? workOf(entity, item) : presetWork(entity, props.preset),
  );
  const [base, setBase] = useState<Values>(() => partsOf(entity, work));
  const [version, setVersion] = useState(item?.version ?? 0);
  const [draft, setDraft] = useState(props.draft);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState('');
  const [conflict, setConflict] = useState<{ fresh: Item; changes: Change[]; then?: string } | null>(null);
  const [archiving, setArchiving] = useState(false);

  const parts = useMemo(() => partsOf(entity, work), [entity, work]);
  const dirty = !same(parts, base);
  const canEdit = item ? item.can_edit : true;
  const slot = `${entity.name}/${item?.id ?? 0}`;
  const stored = useMemo<Stored>(() => ({ base, work }), [base, work]);
  const autosave = useAutosave(slot, version, stored, dirty, canEdit && !draft);

  const guard = useRef(dirty);
  useEffect(() => {
    guard.current = dirty;
  }, [dirty]);
  const isDirty = useCallback(() => guard.current, []);

  const show = (it: Item) => {
    const w = workOf(entity, it);
    setItem(it);
    setWork(w);
    setBase(partsOf(entity, w));
    setVersion(it.version);
    setError(null);
  };

  const refused = (e: unknown) => {
    const info = infoOf(e);
    setError(info);
    requestAnimationFrame(() => document.getElementById('problems')?.focus());
  };

  /** Сохраняет форму. Возвращает новую версию или null, если нужно вмешательство человека. */
  const save = async (w = work, v = version, then?: string): Promise<Item | null> => {
    const body = {
      version: v,
      data: toData(entity, w.data),
      fact: entity.fact ? settleFact(w.fact, w.citations.length) : '',
      citations: w.citations,
    };
    try {
      const it = item
        ? await api.put<Item>(`/content/${slot}`, body)
        : await api.post<Item>(`/content/${entity.name}`, body);
      guard.current = false;
      show(it);
      await autosave.clear();
      return it;
    } catch (e) {
      if (infoOf(e).code !== 'conflict') {
        refused(e);
        return null;
      }
      try {
        const fresh = await api.get<Item>(`/content/${slot}`);
        const theirs = partsOf(entity, workOf(entity, fresh));
        setConflict({ fresh, changes: compare(base, partsOf(entity, w), theirs), then });
      } catch (x) {
        refused(x);
      }
      return null;
    }
  };

  const setStatus = async (it: Item, status: string): Promise<Item | null> => {
    try {
      const next = await api.post<Item>(`/content/${entity.name}/${it.id}/status`, {
        version: it.version,
        status,
      });
      show(next);
      return next;
    } catch (e) {
      const info = infoOf(e);
      if (info.code === 'conflict') {
        show(await api.get<Item>(`/content/${entity.name}/${it.id}`));
        fail(e);
      } else refused(e);
      return null;
    }
  };

  /** Главное действие: сохранить, если надо, и сменить статус, если попросили. */
  const act = async (status?: string, w = work, v = version) => {
    setBusy(status ?? 'save');
    try {
      const before = item?.status;
      let it: Item | null = dirty || !item || w !== work ? await save(w, v, status) : item;
      if (it && status) it = await setStatus(it, status);
      if (!it) return false;
      const done = it;
      if (status === 'archived' && before)
        say(t('done.archived'), { label: t('undo'), run: () => void setStatus(done, before) });
      else
        say(
          t(
            status
              ? (`done.${status}` as Key)
              : done.status === 'published'
                ? 'done.savedLive'
                : 'done.saved',
          ),
        );
      if (!item) void navigate(`/content/${entity.name}/${done.id}`, { replace: true });
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy('');
    }
  };

  const applyConflict = (pick: Record<string, 'mine' | 'theirs'>) => {
    const { fresh, changes, then } = conflict!;
    setConflict(null);
    const theirs = workOf(entity, fresh);
    const merged = resolve(partsOf(entity, theirs), changes, pick);
    if (!then && same(merged, partsOf(entity, theirs))) {
      show(fresh); // своего ничего не осталось: сохранять нечего
      void autosave.clear();
      return;
    }
    const citesMine = changes.some((c) => c.key === CITES && pick[CITES] === 'mine');
    const next: Work = {
      data: toForm(entity, { ...fresh.data, ...merged }),
      labels: { ...fresh.labels },
      fact: String(merged[FACT] ?? ''),
      citations: citesMine ? work.citations : theirs.citations,
    };
    for (const c of changes)
      if (pick[c.key] === 'mine' && work.labels[c.key]) next.labels[c.key] = work.labels[c.key]!;
    setItem(fresh);
    setBase(partsOf(entity, theirs));
    setWork(next);
    setVersion(fresh.version);
    void act(then, next, fresh.version);
  };

  const restore = () => {
    const d = draft!.data as Stored;
    // версия черновика старше нынешней: сохранение честно упрётся в конфликт и покажет чужие правки
    setBase(d.base);
    setWork(d.work);
    setVersion(draft!.base_version);
    autosave.markStored();
    setDraft(null);
  };

  // вид задаёт сам файл, а адрес YouTube есть только у видео
  const hidden =
    entity.name !== 'media' ? [] : work.data.kind === 'video' ? ['kind'] : ['kind', 'youtube_id'];
  const status = item?.status ?? 'draft';
  const title = item?.title || t('new', { what: l(entity.one) });
  const errors = error?.fields ?? {};
  const next = item?.next ?? (canPublish ? ['published'] : ['review']);

  return (
    <Page
      title={title}
      before={<BackToList entity={entity} />}
      actions={
        item?.url && (
          <a className="btn plain" href={item.url} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden />
            <span>{t('openOnSite')}</span>
          </a>
        )
      }
    >
      {item && <Tabs entity={entity.name} id={item.id} />}
      {item && (
        <p className="meta">
          <StatusTag status={status} /> {entity.fact && item.fact && <FactTag fact={item.fact} />}{' '}
          <Changed item={item} />
        </p>
      )}
      {canEdit && item && <Presence slot={slot} />}
      {!canEdit && <Note>{t(status === 'published' ? 'view.published' : 'view.only')}</Note>}
      {status === 'archived' && canEdit && <Note kind="warn">{t('archived.note')}</Note>}
      {entity.name === 'media' && !item && <Note>{t('media.later')}</Note>}
      {entity.name === 'page' && (
        <Note>
          <p>{t('page.menuHint')}</p>
          {can('site') && <Link to="/menu">{t('nav.menu')}</Link>}
        </Note>
      )}
      {entity.name === 'media' && item && <MediaView key={item.version} item={item} />}
      {error && <Problems error={error} entity={entity} label={partLabel} />}
      {canEdit ? (
        <form
          className="editor"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void act();
          }}
        >
          <div className="fields">
            <EntityFields
              entity={entity}
              id={item?.id}
              form={work.data}
              hide={hidden}
              labels={work.labels}
              errors={errors}
              onChange={(name, v, label) =>
                setWork((w) => ({
                  ...w,
                  data: { ...w.data, [name]: v },
                  labels: label === undefined ? w.labels : { ...w.labels, [name]: label },
                }))
              }
            />
            {entity.fact && (
              <Sources
                entity={entity}
                citations={work.citations}
                fact={work.fact}
                error={errors.citations}
                onChange={(v) => setWork((w) => ({ ...w, ...v }))}
              />
            )}
          </div>
          <Actions
            {...{ status, next, dirty, busy, isNew: !item, act, saving: autosave.state }}
            onArchive={() => setArchiving(true)}
          />
        </form>
      ) : (
        <dl className="view">
          {Object.entries(parts).map(([key, value]) => (
            <div key={key}>
              <dt>{partLabel(key)}</dt>
              <dd>
                <PartView
                  entity={entity}
                  part={key}
                  value={key === CITES ? work.citations : value}
                  labels={work.labels}
                />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {entity.name === 'source' && item && <SourceUsage id={item.id} />}
      {entity.name === 'media' && item && <MediaUsage id={item.id} />}

      {draft && (
        <DraftOffer
          draft={draft}
          onRestore={restore}
          onDrop={() => {
            void autosave.clear();
            setDraft(null);
          }}
        />
      )}
      {conflict && (
        <ConflictDialog
          by={conflict.fresh.updated_by}
          changes={conflict.changes}
          label={partLabel}
          view={(key, value) => <PartView entity={entity} part={key} value={value} />}
          onApply={applyConflict}
          onClose={() => setConflict(null)}
        />
      )}
      {archiving && (
        <Confirm
          title={t('archive.title')}
          text={<p>{t(status === 'published' ? 'archive.textLive' : 'archive.text')}</p>}
          yes={t('to.archived')}
          onClose={() => setArchiving(false)}
          onYes={() => {
            setArchiving(false);
            void act('archived');
          }}
        />
      )}
      {canEdit && <LeaveGuard dirty={isDirty} onSave={() => act()} />}
    </Page>
  );
}

function Changed({ item }: { item: Item }) {
  const { t } = useI18n();
  const when = useWhen();
  return <span>{t('changed', { when: when(item.updated_at), who: item.updated_by || t('import') })}</span>;
}

const ICONS = { published: Check, review: Send, draft: Undo2, archived: Archive };

/** Один главный шаг. Есть правки: сохранить. Нет правок: то, что с материалом делают дальше. */
function Actions(props: {
  status: string;
  next: string[];
  dirty: boolean;
  busy: string;
  isNew: boolean;
  saving: 'idle' | 'saved' | 'failed';
  act: (status?: string) => Promise<boolean>;
  onArchive: () => void;
}) {
  const { status, next, dirty, busy, isNew, act } = props;
  const { t } = useI18n();
  const saveFirst = dirty || isNew;
  const forward = ['published', 'review'].find((s) => next.includes(s) && status !== 'published');
  const label = (s: string): Key => {
    if (s === 'draft')
      return status === 'archived' ? 'to.back' : status === 'published' ? 'to.unpublish' : 'to.draft';
    return `to.${s}` as Key;
  };
  const move = (s: string, main: boolean, text: ReactNode) => (
    <Btn
      key={s}
      kind={main ? 'main' : 'plain'}
      icon={s === 'draft' && status === 'archived' ? ArchiveRestore : ICONS[s as keyof typeof ICONS]}
      busy={busy === s}
      disabled={!!busy}
      onClick={() => (s === 'archived' ? props.onArchive() : void act(s))}
    >
      {text}
    </Btn>
  );
  const first = status === 'archived' ? 'draft' : forward;
  // с сайта или из архива сразу «на проверку» никто не отправляет: лишняя кнопка только путает
  const rest = next.filter((s) => s !== first && !(s === 'review' && status !== 'draft'));
  return (
    <aside className="actions" aria-label={t('actions')}>
      <div className="actions-main">
        {saveFirst && (
          <Btn type="submit" kind="main" icon={Save} busy={busy === 'save'} disabled={!!busy}>
            {t(status === 'published' ? 'saveLive' : 'save')}
          </Btn>
        )}
        {first &&
          move(
            first,
            !saveFirst,
            saveFirst && status !== 'archived'
              ? t(first === 'published' ? 'saveAndPublish' : 'saveAndSend')
              : t(label(first)),
          )}
        <p className="saving" role="status">
          {dirty
            ? t(
                props.saving === 'saved'
                  ? 'autosaved'
                  : props.saving === 'failed'
                    ? 'autosaveFailed'
                    : 'unsaved',
              )
            : !isNew && t('allSaved')}
        </p>
      </div>
      {!isNew && rest.length > 0 && (
        <div className="actions-rest">{rest.map((s) => move(s, false, t(label(s))))}</div>
      )}
      {!isNew && <p className="help">{t(`status.hint.${status}` as Key)}</p>}
    </aside>
  );
}

/** Сводка ошибок сверху: на длинной форме ошибка поля может быть за пределами экрана. */
function Problems(props: { error: ErrorInfo; entity: Entity; label: (key: string) => string }) {
  const { error, entity } = props;
  const i18n = useI18n();
  const fields = Object.entries(error.fields ?? {});
  return (
    <div className="note bad" id="problems" tabIndex={-1} role="alert">
      <p>{errorText(i18n, error)}</p>
      {fields.length > 0 && (
        <ul>
          {fields.map(([key, code]) => {
            const f = entity.fields.find((x) => x.name === key);
            const text = i18n.err(code, { min: f?.min ?? '', max: f?.max ?? '', n: f?.maxLen ?? '' });
            return (
              <li key={key}>
                {key === '_'
                  ? text
                  : `${key === 'citations' ? i18n.t('cites.title') : props.label(key)}: ${text}`}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
