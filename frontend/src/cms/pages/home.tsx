import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { api, type Dashboard } from '../api';
import { useI18n, type Key } from '../i18n';
import { num } from '../lib/format';
import { useSession } from '../session';
import { Async, Page, useLoad, useWhen } from '../ui/base';
import { RefTitle } from '../ui/values';

const GAPS: { key: keyof Dashboard['gaps']; label: Key; to: string }[] = [
  { key: 'villages_without_population', label: 'gap.population', to: '/content/village?no_population=1' },
  { key: 'villages_without_history', label: 'gap.history', to: '/content/village?no_history=1' },
  { key: 'villages_unreviewed', label: 'gap.villages', to: '/content/village?fact=yoxlanilir' },
  { key: 'people_without_source', label: 'gap.source', to: '/content/person?no_source=1' },
  { key: 'people_unreviewed', label: 'gap.people', to: '/content/person?fact=yoxlanilir' },
  { key: 'media_without_rights', label: 'gap.rights', to: '/content/media?f.rights=unknown' },
];

/** Черновик перевода лежит под именем с приставкой: tr.village. */
const TR = 'tr.';

const linkTo = (entity: string, id: number | null) => {
  if (entity === 'population') return `/content/village/${id}/population`;
  if (entity.startsWith(TR)) return `/translations/${entity.slice(TR.length)}/${id}`;
  return `/content/${entity}/${id || 'new'}`;
};

/** Выгрузка списка ничего не меняет, и открыть у неё нечего. */
const recent = (d: Dashboard) => d.recent.filter((r) => r.entity_id);

export function HomePage() {
  const { t, l, code } = useI18n();
  const { me, entity, can, canPublish } = useSession();
  const when = useWhen();
  const loaded = useLoad('home', () => api.get<Dashboard>('/dashboard'));
  const one = (name: string): string => {
    if (name.startsWith(TR)) return `${t('tr.title')}: ${one(name.slice(TR.length))}`;
    const e = entity(name);
    return e ? l(e.one) : t('tab.population');
  };
  return (
    <Page title={t('home.hello', { name: me.name })}>
      <Async of={loaded}>
        {(d) => (
          <div className="home">
            {d.submissions !== null && (
              <section className="box">
                <h2>{t('nav.submissions')}</h2>
                <ul className="gaps">
                  <li>
                    <Link to="/submissions">
                      <strong>{num(d.submissions)}</strong> <span>{t('home.submissions')}</span>
                    </Link>
                  </li>
                </ul>
              </section>
            )}
            {can('content.write') && (
              <section className="box">
                <h2>{t(canPublish ? 'home.review' : 'home.myReview')}</h2>
                {d.review.length ? (
                  <ul className="cards">
                    {d.review.map((r) => (
                      <li key={`${r.entity}${r.id}`}>
                        <Link to={linkTo(r.entity, r.id)}>
                          <strong>{r.title}</strong>
                          <small>
                            {one(r.entity)}, {r.by}, {when(r.updated_at)}
                          </small>
                          <ChevronRight aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t('home.noReview')}</p>
                )}
              </section>
            )}
            {(can('content.write') || can('translate')) && (
              <section className="box">
                <h2>{t('home.drafts')}</h2>
                {d.drafts.length ? (
                  <ul className="cards">
                    {d.drafts.slice(0, 8).map((r) => (
                      <li key={`${r.entity_type}${r.entity_id}`}>
                        <Link to={linkTo(r.entity_type, r.entity_id)}>
                          <strong>
                            {r.entity_id ? (
                              <RefTitle
                                entity={
                                  r.entity_type === 'population' ? 'village' : r.entity_type.replace(TR, '')
                                }
                                id={r.entity_id}
                              />
                            ) : (
                              t('new', { what: one(r.entity_type) })
                            )}
                          </strong>
                          <small>
                            {one(r.entity_type)}, {when(r.updated_at)}
                          </small>
                          <ChevronRight aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t('home.noDrafts')}</p>
                )}
              </section>
            )}
            <section className="box">
              <h2>{t('home.gaps')}</h2>
              <p>{t('home.gapsText')}</p>
              <ul className="gaps">
                {GAPS.map((g) => (
                  <li key={g.key}>
                    <Link to={g.to}>
                      <strong>{num(d.gaps[g.key])}</strong> <span>{t(g.label)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            <section className="box">
              <h2>{t('home.recent')}</h2>
              {recent(d).length ? (
                <ul className="cards">
                  {recent(d).map((r) => (
                    <li key={r.id}>
                      <Link to={linkTo(r.entity_type, r.entity_id)}>
                        <strong>{r.title}</strong>
                        <small>
                          {one(r.entity_type)}. {code('act', r.action)}: {r.user_name || t('import')},{' '}
                          {when(r.at)}
                        </small>
                        <ChevronRight aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t('home.noRecent')}</p>
              )}
            </section>
          </div>
        )}
      </Async>
    </Page>
  );
}
