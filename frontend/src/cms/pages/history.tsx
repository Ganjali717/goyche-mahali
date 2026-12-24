import { GitCompare, RotateCcw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  api,
  infoOf,
  type Citation,
  type Entity,
  type Item,
  type PopRow,
  type Population,
  type Revision,
} from '../api';
import { useI18n } from '../i18n';
import { partsOf, same, toForm, type Values } from '../lib/form';
import { num } from '../lib/format';
import { useSession } from '../session';
import { NotFound } from '../Shell';
import { Async, Btn, Confirm, Note, Page, useLoad, useWhen } from '../ui/base';
import { Field } from '../ui/Field';
import { useToast } from '../ui/toast';
import { PartDiff, usePartLabel } from '../ui/values';
import { BackToList, Tabs } from './editor';

interface Snapshot {
  data: Values;
  status: string;
  fact?: string;
  citations: Citation[];
}

export function HistoryRoute() {
  const { entity: name = '', id = '' } = useParams();
  const { entity } = useSession();
  const { t, code } = useI18n();
  const e = entity(name);
  const loaded = useLoad(`${name}/${id}`, () =>
    Promise.all([
      api.get<Item>(`/content/${name}/${id}`),
      api.get<Revision[]>(`/content/${name}/${id}/revisions`),
    ]),
  );
  const partLabel = usePartLabel(e ?? EMPTY);
  if (!e || loaded.error?.code === 'not_found') return <NotFound />;
  return (
    <Async of={loaded}>
      {([item, revisions]) => (
        <Versions
          title={item.title}
          before={<BackToList entity={e} />}
          tabs={<Tabs entity={name} id={item.id} />}
          revisions={revisions}
          canRestore={item.can_edit}
          restore={(rev) =>
            api.post(`/content/${name}/${id}/restore`, { revision_id: rev, version: item.version })
          }
          reload={loaded.reload}
          back={`/content/${name}/${id}`}
          restoreText={t('restore.text')}
          parts={(snap) => {
            const s = snap as Snapshot;
            return {
              ...partsOf(e, { data: toForm(e, s.data), fact: s.fact ?? '', citations: s.citations ?? [] }),
              [STATUS]: s.status,
            };
          }}
          label={(key) => (key === STATUS ? t('col.status') : partLabel(key))}
          diff={(key, a, b) =>
            key === STATUS ? (
              <p>
                {code('status', String(a))} → <strong>{code('status', String(b))}</strong>
              </p>
            ) : (
              <PartDiff entity={e} part={key} before={a} after={b} />
            )
          }
        />
      )}
    </Async>
  );
}

const STATUS = '_status';
const EMPTY = { fields: [] as Entity['fields'] } as Entity;

export function PopulationHistoryRoute() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const { entity } = useSession();
  const loaded = useLoad(id, () =>
    Promise.all([
      api.get<Item>(`/content/village/${id}`),
      api.get<Population>(`/villages/${id}/population`),
      api.get<Revision[]>(`/villages/${id}/population/revisions`),
    ]),
  );
  if (loaded.error?.code === 'not_found') return <NotFound />;
  const line = (r: PopRow | undefined) =>
    r
      ? [
          num(r.total),
          r.male != null && `${t('pop.male')} ${num(r.male)}`,
          r.female != null && `${t('pop.female')} ${num(r.female)}`,
          r.households != null && `${t('pop.households')} ${num(r.households)}`,
          r.source_title,
          r.page,
          t(r.fact === 'verified' ? 'fact.verified' : 'fact.yoxlanilir'),
        ]
          .filter(Boolean)
          .join(', ')
      : t('pop.noRow');
  return (
    <Async of={loaded}>
      {([item, now, revisions]) => (
        <Versions
          title={`${item.title}: ${t('pop.history')}`}
          before={<BackToList entity={entity('village')!} />}
          tabs={<Tabs entity="village" id={item.id} />}
          revisions={revisions}
          canRestore={item.can_edit}
          restore={(rev) =>
            api.post(`/villages/${id}/population/restore`, { revision_id: rev, version: now.version })
          }
          reload={loaded.reload}
          back={`/content/village/${id}/population`}
          restoreText={t('restore.pop')}
          parts={(snap) =>
            Object.fromEntries((snap as { rows: PopRow[] | null }).rows?.map((r) => [r.year, r]) ?? [])
          }
          label={(year) => t('pop.yearN', { year })}
          diff={(_, a, b) => (
            <div className="was-now">
              <div>
                <small>{t('diff.was')}</small>
                <del>{line(a as PopRow | undefined)}</del>
              </div>
              <div>
                <small>{t('diff.now')}</small>
                <ins>{line(b as PopRow | undefined)}</ins>
              </div>
            </div>
          )}
        />
      )}
    </Async>
  );
}

interface VersionsProps {
  title: string;
  before: ReactNode;
  tabs: ReactNode;
  revisions: Revision[];
  canRestore: boolean;
  restore: (revision: number) => Promise<unknown>;
  reload: () => void;
  back: string;
  restoreText: string;
  parts: (snapshot: unknown) => Values;
  label: (key: string) => string;
  diff: (key: string, before: unknown, after: unknown) => ReactNode;
}

function Versions(props: VersionsProps) {
  const { revisions, canRestore } = props;
  const { t, code } = useI18n();
  const when = useWhen();
  const { say, fail } = useToast();
  const navigate = useNavigate();
  const [pair, setPair] = useState<{ from: number; to: number } | null>(null);
  const [asking, setAsking] = useState<Revision | null>(null);
  const [busy, setBusy] = useState(false);
  const name = (r: Revision) => `№ ${r.version}, ${when(r.created_at)}, ${r.user_name || t('import')}`;

  const restore = async () => {
    setBusy(true);
    try {
      await props.restore(asking!.id);
      say(t('done.restored', { n: asking!.version }));
      void navigate(props.back);
    } catch (e) {
      fail(e);
      if (infoOf(e).code === 'conflict') props.reload();
      setBusy(false);
      setAsking(null);
    }
  };
  return (
    <Page title={props.title} before={props.before}>
      {props.tabs}
      <p>{t('history.text')}</p>
      {!revisions.length && <Note>{t('history.none')}</Note>}
      <ol className="versions-list">
        {revisions.map((r, i) => {
          const older = revisions[i + 1];
          const open = pair?.to === r.id;
          return (
            <li key={r.id} className={open ? 'box open' : 'box'}>
              <div className="version-head">
                <p>
                  <strong>
                    № {r.version}. {code('act', r.action)}
                  </strong>
                  {i === 0 && <span className="tag s-published">{t('history.now')}</span>}
                  <br />
                  {when(r.created_at)}, {r.user_name || t('import')}
                </p>
                <div className="row">
                  {older && (
                    <Btn
                      icon={GitCompare}
                      aria-expanded={open}
                      onClick={() => setPair(open ? null : { from: older.id, to: r.id })}
                    >
                      {t(open ? 'history.hide' : 'history.what')}
                    </Btn>
                  )}
                  {i > 0 && canRestore && (
                    <Btn icon={RotateCcw} onClick={() => setAsking(r)}>
                      {t('history.restore')}
                    </Btn>
                  )}
                </div>
              </div>
              {open && (
                <>
                  <Field label={t('history.with')}>
                    {(p) => (
                      <select
                        {...p}
                        value={pair.from}
                        onChange={(e) => setPair({ ...pair, from: Number(e.target.value) })}
                      >
                        {revisions
                          .filter((x) => x.id !== r.id)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {name(x)}
                            </option>
                          ))}
                      </select>
                    )}
                  </Field>
                  <Difference {...props} from={revisions.find((x) => x.id === pair.from)!} to={r} />
                </>
              )}
            </li>
          );
        })}
      </ol>
      {asking && (
        <Confirm
          title={t('restore.title', { n: asking.version })}
          text={<p>{props.restoreText}</p>}
          yes={t('history.restore')}
          busy={busy}
          onYes={() => void restore()}
          onClose={() => setAsking(null)}
        />
      )}
    </Page>
  );
}

function Difference(props: VersionsProps & { from: Revision; to: Revision }) {
  const { t } = useI18n();
  // читаем всегда от старой к новой, в каком бы порядке их ни выбрали
  const [old, fresh] =
    props.from.version < props.to.version ? [props.from, props.to] : [props.to, props.from];
  const [a, b] = [props.parts(old.snapshot), props.parts(fresh.snapshot)];
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));
  if (!keys.length) return <p>{t('diff.none')}</p>;
  return (
    <dl className="view diffs">
      {keys.map((k) => (
        <div key={k}>
          <dt>{props.label(k)}</dt>
          <dd>{props.diff(k, a[k], b[k])}</dd>
        </div>
      ))}
    </dl>
  );
}
