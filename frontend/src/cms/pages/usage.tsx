import { Link } from 'react-router';
import { api, type Schemas } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { Async, useLoad } from '../ui/base';

/** Где на сайте опираются на этот источник. */
export function SourceUsage({ id }: { id: number }) {
  const { t, l } = useI18n();
  const { entity } = useSession();
  const loaded = useLoad(String(id), () => api.get<Schemas['UsageRow'][]>(`/source-usage/${id}`));
  return (
    <section className="box">
      <h2>{t('usage.title')}</h2>
      <Async of={loaded}>
        {(rows) => {
          if (!rows.length) return <p>{t('usage.none')}</p>;
          return [...new Set(rows.map((r) => r.entity))].map((name) => {
            const list = rows.filter((r) => r.entity === name);
            const e = entity(name);
            return (
              <details key={name} open={list.length <= 20}>
                <summary>
                  {e ? l(e.label) : t('tab.population')}: {list.length}
                </summary>
                <ul className="plain-list">
                  {list.map((r, i) => {
                    const f = e?.fields.find((x) => x.name === r.field);
                    const to =
                      r.entity === 'population'
                        ? `/content/village/${r.id}/population`
                        : `/content/${r.entity}/${r.id}`;
                    return (
                      <li key={i}>
                        <Link to={to}>{r.title || `№ ${r.id}`}</Link>
                        <small>{[f && l(f.label), r.page].filter(Boolean).join(', ')}</small>
                      </li>
                    );
                  })}
                </ul>
              </details>
            );
          });
        }}
      </Async>
    </section>
  );
}
