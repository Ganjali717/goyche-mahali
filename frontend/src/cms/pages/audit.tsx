import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type AuditRow, type Schemas } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { Async, Btn, Note, Page, useLoad, useWhen } from '../ui/base';
import { DataTable } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { useToast } from '../ui/toast';

type Audit = Schemas['AuditOut'];
const PAGE = 100; // столько строк отдаёт сервер за раз

const ACTIONS = [
  ...['create', 'update', 'restore', 'published', 'review', 'draft', 'archived'],
  ...['login', 'login_recovery', 'login_failed', 'totp_enabled', 'totp_reset', 'password_changed'],
  ...['submission_in_work', 'submission_accepted', 'submission_rejected', 'translate', 'translate_publish'],
  ...['menu', 'text', 'setting', 'redirect', 'redirect_deleted', 'export'],
  ...['user_created', 'user_invited', 'user_updated', 'sessions_closed', 'ownership_transferred'],
];

export function AuditPage() {
  const { t, l, code } = useI18n();
  const { schema, entity } = useSession();
  const { fail } = useToast();
  const when = useWhen();
  const [query, setQuery] = useSearchParams();
  const key = query.toString();
  const loaded = useLoad(key, () => api.get<Audit>(`/audit?${key}`));
  const [more, setMore] = useState<{ rows: AuditRow[]; end: boolean }>({ rows: [], end: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => setMore({ rows: [], end: false }), [key]);

  const select = (name: string, label: string, options: [string, string][]) => (
    <Field label={label}>
      {(p) => (
        <select
          {...p}
          value={query.get(name) ?? ''}
          onChange={(e) => {
            const next = new URLSearchParams(query);
            if (e.target.value) next.set(name, e.target.value);
            else next.delete(name);
            setQuery(next);
          }}
        >
          <option value="">{t('any')}</option>
          {options.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
  const load = async (before: number) => {
    setBusy(true);
    try {
      const next = new URLSearchParams(query);
      next.set('before', String(before));
      const out = await api.get<Audit>(`/audit?${next}`);
      setMore((m) => ({ rows: [...m.rows, ...out.items], end: out.items.length < PAGE }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const what = (r: AuditRow) => {
    const e = entity(r.entity_type);
    const people = r.entity_type === 'population';
    if (r.entity_type === 'submission') return <Link to={`/submissions/${r.entity_id}`}>{r.title}</Link>;
    if ((!e && !people) || !r.entity_id) return r.title;
    return (
      <>
        <Link
          to={
            people ? `/content/village/${r.entity_id}/population` : `/content/${r.entity_type}/${r.entity_id}`
          }
        >
          {r.title || `№ ${r.entity_id}`}
        </Link>{' '}
        <small>{e ? l(e.one) : t('tab.population')}</small>
      </>
    );
  };
  return (
    <Page title={t('nav.audit')}>
      <p>{t('audit.text')}</p>
      <Async of={loaded}>
        {(first) => {
          const rows = [...first.items, ...more.rows];
          const end = more.rows.length ? more.end : first.items.length < PAGE;
          return (
            <>
              <search className="filters">
                <div className="filter-grid">
                  {select(
                    'user',
                    t('audit.who'),
                    first.users.map((u) => [String(u.id), u.name]),
                  )}
                  {select(
                    'action',
                    t('audit.action'),
                    ACTIONS.map((a) => [a, code('act', a)]),
                  )}
                  {select('entity', t('audit.what'), [
                    ...schema.map((e): [string, string] => [e.name, l(e.label)]),
                    ['population', t('tab.population')],
                    ['submission', t('nav.submissions')],
                    ['setting', t('group.sayt')],
                    ['user', t('nav.users')],
                  ])}
                </div>
              </search>
              {rows.length ? (
                <DataTable
                  caption={t('nav.audit')}
                  rows={rows}
                  columns={[
                    { key: 'at', label: t('audit.when'), view: (r) => when(r.at) },
                    { key: 'who', label: t('audit.who'), view: (r) => r.user_name || t('import') },
                    { key: 'action', label: t('audit.action'), view: (r) => code('act', r.action) },
                    { key: 'what', label: t('audit.what'), view: what },
                  ]}
                />
              ) : (
                <Note>{t('audit.none')}</Note>
              )}
              {!end && (
                <Btn busy={busy} onClick={() => void load(rows.at(-1)!.id)}>
                  {t('audit.more')}
                </Btn>
              )}
            </>
          );
        }}
      </Async>
    </Page>
  );
}
