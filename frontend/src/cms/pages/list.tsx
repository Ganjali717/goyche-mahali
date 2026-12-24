import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Plus,
  Search,
  Undo2,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, BASE, type Entity, type FieldDef, type ListItem, type Schemas } from '../api';
import { useI18n, type Key } from '../i18n';
import { titleField } from '../lib/form';
import { num } from '../lib/format';
import { useSession } from '../session';
import { NotFound } from '../Shell';
import { Async, Btn, Confirm, Dialog, FactTag, Note, Page, StatusTag, useLoad, useWhen } from '../ui/base';
import { OnSite, Thumb } from '../ui/media';
import { DataTable, type Column } from '../ui/DataTable';
import { Check as CheckBox, Field } from '../ui/Field';
import { RefPicker } from '../ui/RefPicker';
import { useToast } from '../ui/toast';
import { RefTitle, useFieldText } from '../ui/values';

type List = Schemas['ListOut'];

export function ListRoute() {
  const { entity: name = '' } = useParams();
  const { entity } = useSession();
  const e = entity(name);
  return e ? <ListPage key={name} entity={e} /> : <NotFound />;
}

/** «Без истории» сервер отбирать не умеет, поэтому читаем все страницы и отбираем здесь. Сёл около сотни. */
async function withoutHistory(entity: string, query: URLSearchParams): Promise<List> {
  const q = new URLSearchParams(query);
  q.delete('no_history');
  q.set('per', '200');
  const items: ListItem[] = [];
  for (let page = 1; ; page++) {
    q.set('page', String(page));
    const out = await api.get<List>(`/content/${entity}?${q}`);
    items.push(...out.items);
    if (page * out.per >= out.total) break;
  }
  const found = items.filter((x) => !x.data.description);
  return { items: found, total: found.length, page: 1, per: found.length || 1 };
}

function ListPage({ entity }: { entity: Entity }) {
  const { t, l } = useI18n();
  const { can, canWrite, canPublish } = useSession();
  const [query, setQuery] = useSearchParams();
  const when = useWhen();
  const fieldText = useFieldText();
  const key = `${entity.name}?${query}`;
  const loaded = useLoad(key, () =>
    query.get('no_history') === '1' ? withoutHistory(entity.name, query) : api.get<List>(`/content/${key}`),
  );
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEffect(() => setPicked(new Set()), [key]);

  const set = (name: string, value: string) => {
    const next = new URLSearchParams(query);
    if (value) next.set(name, value);
    else next.delete(name);
    if (name !== 'page') next.delete('page');
    setQuery(next, { replace: name === 'q' });
  };
  const archive = query.get('status') === 'archived';
  const mayBulk = canPublish && canWrite(entity);
  const named = titleField(entity);

  const cell = (f: FieldDef) => (row: ListItem) => {
    const v = row.data[f.name];
    if (f.kind === 'ref') return row.labels[f.name] ?? (v ? <RefTitle entity={f.ref!} id={Number(v)} /> : '');
    const s = fieldText(f, v);
    return s.length > 90 ? `${s.slice(0, 90)}…` : s;
  };
  const columns: Column<ListItem>[] = [
    {
      key: 'title',
      label: l(entity.one),
      sort: named?.name,
      view: (r) => (
        <Link className="title" to={`/content/${entity.name}/${r.id}`}>
          {r.title || `№ ${r.id}`}
        </Link>
      ),
    },
    ...entity.fields
      // у связи родства имена уже в заголовке
      .filter((f) => f.list && f.name !== named?.name && !f.name.startsWith('person_'))
      .map((f) => ({
        key: f.name,
        label: l(f.label),
        sort: f.kind === 'ref' || f.kind === 'area' ? undefined : f.name,
        view: cell(f),
      })),
    { key: 'status', label: t('col.status'), sort: 'status', view: (r) => <StatusTag status={r.status} /> },
    ...(entity.fact
      ? [
          {
            key: 'fact',
            label: t('col.fact'),
            sort: 'fact_status',
            view: (r: ListItem) => (
              <>
                <FactTag fact={r.fact ?? ''} /> <small>{t('col.sources', { n: r.sources })}</small>
              </>
            ),
          },
        ]
      : []),
    {
      key: 'updated',
      label: t('col.updated'),
      sort: 'updated_at',
      view: (r) => (
        <>
          {when(r.updated_at)} <small>{r.updated_by || t('import')}</small>
        </>
      ),
    },
  ];

  return (
    <Page
      title={archive ? `${l(entity.label)}: ${t('archive')}` : l(entity.label)}
      actions={
        canWrite(entity) &&
        !archive &&
        (entity.name === 'media' ? (
          <>
            <Link className="btn plain" to="/content/media/new">
              <Film aria-hidden />
              <span>{t('media.addVideo')}</span>
            </Link>
            <Link className="btn main" to="/upload">
              <Upload aria-hidden />
              <span>{t('nav.upload')}</span>
            </Link>
          </>
        ) : (
          <Link className="btn main" to={`/content/${entity.name}/new`}>
            <Plus aria-hidden />
            <span>{t('add.one', { what: l(entity.one).toLocaleLowerCase('az') })}</span>
          </Link>
        ))
      }
    >
      <Filters entity={entity} query={query} set={set} reset={() => setQuery({})} />
      <Async of={loaded}>
        {(list) => {
          const pages = Math.max(1, Math.ceil(list.total / list.per));
          return (
            <>
              <div className="page-head">
                <p role="status">{t('found', { n: num(list.total) })}</p>
                {can('export') && list.total > 0 && query.get('no_history') !== '1' && (
                  <Export entity={entity.name} query={query} />
                )}
              </div>
              {picked.size > 0 && (
                <Bulk
                  entity={entity}
                  rows={list.items.filter((r) => picked.has(r.id))}
                  archive={archive}
                  onDone={() => {
                    setPicked(new Set());
                    loaded.reload();
                  }}
                />
              )}
              {list.items.length && entity.name === 'media' ? (
                <MediaGrid
                  rows={list.items}
                  entity={entity}
                  {...(mayBulk ? { selected: picked, onSelect: setPicked } : {})}
                />
              ) : list.items.length ? (
                <DataTable
                  caption={l(entity.label)}
                  columns={columns}
                  rows={list.items}
                  sort={query.get('sort') ?? ''}
                  onSort={(s) => set('sort', s)}
                  nameOf={(r) => r.title}
                  {...(mayBulk ? { selected: picked, onSelect: setPicked } : {})}
                />
              ) : (
                <Note>{t(archive ? 'list.emptyArchive' : 'list.empty')}</Note>
              )}
              {pages > 1 && (
                <nav className="pager" aria-label={t('pages')}>
                  <Btn
                    icon={ChevronLeft}
                    disabled={list.page <= 1}
                    onClick={() => set('page', String(list.page - 1))}
                  >
                    {t('page.prev')}
                  </Btn>
                  <span>{t('page.of', { page: list.page, pages })}</span>
                  <Btn
                    icon={ChevronRight}
                    disabled={list.page >= pages}
                    onClick={() => set('page', String(list.page + 1))}
                  >
                    {t('page.next')}
                  </Btn>
                </nav>
              )}
            </>
          );
        }}
      </Async>
    </Page>
  );
}

function MediaGrid(props: {
  rows: ListItem[];
  entity: Entity;
  selected?: Set<number>;
  onSelect?: (ids: Set<number>) => void;
}) {
  const { rows, entity, selected, onSelect } = props;
  const { t, l } = useI18n();
  const kinds = entity.fields.find((f) => f.name === 'kind')?.options;
  return (
    <ul className="media-grid">
      {rows.map((r) => {
        const kind = kinds?.find((o) => o.value === r.data.kind);
        return (
          <li key={r.id} className="box">
            <Link to={`/content/media/${r.id}`}>
              <Thumb id={r.id} kind={String(r.data.kind)} />
              <strong>{r.title}</strong>
            </Link>
            <small>{[kind && l(kind.label), r.data.owner_name].filter(Boolean).join(', ')}</small>
            <OnSite item={r} />
            {onSelect && (
              <CheckBox
                label={
                  <>
                    {t('pick.short')}
                    <span className="hidden">: {r.title}</span>
                  </>
                }
                checked={selected!.has(r.id)}
                onChange={(on) => {
                  const next = new Set(selected);
                  if (on) next.add(r.id);
                  else next.delete(r.id);
                  onSelect(next);
                }}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

const FORMATS: [string, string][] = [
  ['xlsx', 'Excel'],
  ['pdf', 'PDF'],
  ['csv', 'CSV'],
];

/** Файл с тем же отбором, что на экране. */
function Export({ entity, query }: { entity: string; query: URLSearchParams }) {
  const { t, lang } = useI18n();
  const link = (name: string, format: string, from?: URLSearchParams) => {
    const q = new URLSearchParams(from);
    q.delete('page');
    q.set('lang', lang);
    return `${BASE}/export/${name}/${format}?${q}`;
  };
  const row = (name: string, label: string, from?: URLSearchParams) => (
    <p className="row">
      <span>{label}:</span>
      {FORMATS.map(([format, title]) => (
        <a key={format} className="btn plain" href={link(name, format, from)} download>
          <Download aria-hidden />
          <span>{title}</span>
        </a>
      ))}
    </p>
  );
  return (
    <details className="export">
      <summary>{t('export')}</summary>
      {row(entity, t('export.list'), query)}
      {entity === 'village' && row('population', t('export.population'))}
    </details>
  );
}

function Filters(props: {
  entity: Entity;
  query: URLSearchParams;
  set: (name: string, value: string) => void;
  reset: () => void;
}) {
  const { entity, query, set } = props;
  const { t, l, code } = useI18n();
  const { can } = useSession();
  const [q, setQ] = useState(query.get('q') ?? '');
  const names = [...query.keys()].filter((k) => !['q', 'sort', 'page'].includes(k));
  const [open, setOpen] = useState(names.length > 0);
  const [labels, setLabels] = useState<Record<string, string>>({});

  const saved = query.get('q') ?? '';
  // поиск сбросили снаружи: ссылкой в меню или кнопкой «Назад»
  useEffect(() => setQ((now) => (now.trim() === saved ? now : saved)), [saved]);
  useEffect(() => {
    if (q.trim() === saved) return;
    const timer = setTimeout(() => set('q', q.trim()), 350);
    return () => clearTimeout(timer);
  }, [q, saved, set]);

  const select = (name: string, label: string, options: [string, string][]) => (
    <Field key={name} label={label}>
      {(p) => (
        <select {...p} value={query.get(name) ?? ''} onChange={(e) => set(name, e.target.value)}>
          <option value="">{t('any')}</option>
          {options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
  const flag = (name: string, label: Key) => (
    <CheckBox label={t(label)} checked={query.get(name) === '1'} onChange={(v) => set(name, v ? '1' : '')} />
  );
  return (
    <search className="filters">
      <Field label={t('search')}>
        {(p) => (
          <div className="ref-input">
            <Search aria-hidden />
            <input {...p} type="search" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
      </Field>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          {t('filters')} {names.length > 0 && `(${names.length})`}
        </summary>
        <div className="filter-grid">
          {select(
            'status',
            t('col.status'),
            ['draft', 'review', 'published', 'archived'].map((s) => [s, code('status', s)]),
          )}
          {entity.fact &&
            select(
              'fact',
              t('col.fact'),
              ['yoxlanilir', 'verified', 'disputed'].map((s) => [s, code('fact', s)]),
            )}
          {entity.fields
            .filter((f) => f.filter)
            .map((f) => {
              const name = `f.${f.name}`;
              const value = query.get(name) ?? '';
              if (f.kind === 'enum')
                return select(name, l(f.label), f.options?.map((o) => [o.value, l(o.label)]) ?? []);
              const id = Number(value) || null;
              return (
                <Field key={name} label={l(f.label)}>
                  {(p) => (
                    <>
                      {value !== 'none' && (
                        <RefPicker
                          control={p}
                          entity={f.ref!}
                          value={id}
                          label={labels[name] ?? ''}
                          onChange={(v, title) => {
                            setLabels((x) => ({ ...x, [name]: title }));
                            set(name, v ? String(v) : '');
                          }}
                        />
                      )}
                      {!id && !f.required && (
                        <CheckBox
                          label={t('filter.none')}
                          checked={value === 'none'}
                          onChange={(v) => set(name, v ? 'none' : '')}
                        />
                      )}
                    </>
                  )}
                </Field>
              );
            })}
        </div>
        <div className="row">
          {entity.fact && flag('no_source', 'filter.noSource')}
          {entity.name === 'village' && flag('no_population', 'filter.noPopulation')}
          {entity.name === 'village' && flag('no_history', 'filter.noHistory')}
          {can('content.write') && flag('mine', 'filter.mine')}
          {names.length > 0 && (
            <Btn
              kind="quiet"
              onClick={() => {
                setQ('');
                props.reset();
              }}
            >
              {t('filters.reset')}
            </Btn>
          )}
        </div>
      </details>
    </search>
  );
}

const BULK_MAX = 200;

function Bulk(props: { entity: Entity; rows: ListItem[]; archive: boolean; onDone: () => void }) {
  const { entity, rows, archive } = props;
  const { t, err } = useI18n();
  const { say, fail } = useToast();
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ title: string; code: string }[]>([]);
  // материал уже в нужном статусе: сервер ответил бы отказом, хотя ошибки тут нет
  const targets = rows.filter((r) => r.status !== ask);

  const run = async () => {
    setBusy(true);
    try {
      const out: Schemas['BulkOut'] = { done: [], failed: {} };
      for (let i = 0; i < targets.length; i += BULK_MAX) {
        const items = targets.slice(i, i + BULK_MAX).map(({ id, version }) => ({ id, version }));
        const part = await api.post<Schemas['BulkOut']>(`/bulk/${entity.name}`, { items, status: ask });
        out.done.push(...part.done);
        Object.assign(out.failed, part.failed);
      }
      say(t('bulk.done', { n: out.done.length }));
      const bad = Object.entries(out.failed);
      if (!bad.length) return props.onDone();
      setFailed(
        bad.map(([id, code]) => ({ title: rows.find((r) => r.id === Number(id))?.title ?? `№ ${id}`, code })),
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setAsk('');
    }
  };
  return (
    <div className="bulk" role="group" aria-label={t('actions')}>
      <strong>{t('bulk.picked', { n: rows.length })}</strong>
      {archive ? (
        <Btn icon={ArchiveRestore} onClick={() => setAsk('draft')}>
          {t('to.back')}
        </Btn>
      ) : (
        <>
          <Btn icon={Check} onClick={() => setAsk('published')}>
            {t('to.published')}
          </Btn>
          <Btn icon={Undo2} onClick={() => setAsk('draft')}>
            {t('bulk.toDraft')}
          </Btn>
          <Btn icon={Archive} onClick={() => setAsk('archived')}>
            {t('to.archived')}
          </Btn>
        </>
      )}
      {ask && (
        <Confirm
          title={t(archive ? 'to.back' : ask === 'draft' ? 'bulk.toDraft' : (`to.${ask}` as Key))}
          text={
            <>
              <p>{t('bulk.ask', { n: targets.length })}</p>
              <p>{t((archive ? 'bulk.hint.back' : `bulk.hint.${ask}`) as Key)}</p>
            </>
          }
          yes={t('bulk.yes', { n: targets.length })}
          busy={busy}
          onYes={() => void run()}
          onClose={() => setAsk('')}
        />
      )}
      {failed.length > 0 && (
        <Dialog title={t('bulk.failed', { n: failed.length })} onClose={props.onDone}>
          <ul className="plain-list">
            {failed.map((f) => (
              <li key={f.title}>
                <strong>{f.title}</strong>
                <span>{err(f.code, { by: t('someone') })}</span>
              </li>
            ))}
          </ul>
          <div className="row end">
            <Btn kind="main" onClick={props.onDone}>
              {t('ok')}
            </Btn>
          </div>
        </Dialog>
      )}
    </div>
  );
}
