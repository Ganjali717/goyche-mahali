import type { TextKey } from '../../shared/i18n';
import type { Api } from '../api';
import { excerpt } from '../head';
import { page } from '../page';
import { useSite } from '../site';
import { A, Crumbs, Empty, Fact, Page, RichText, Sources, submitPath } from '../ui';
import { MediaGrid } from './media';

export const documentPage = page<Api['Document']>('sened/:slug', {
  load: ({ get, slug }) => get(`/documents/${slug}`),
  head: (d) => ({ title: d.title, description: excerpt(d.body) || d.date_label }),
  View: ({ data: d }) => {
    const { t } = useSite();
    return (
      <Page className="narrow">
        <Crumbs items={[{ label: t('history.page'), to: '/tarix' }, { label: d.title }]} />
        <h1 className="h1">{d.title}</h1>
        <Fact status={d.fact} explain />
        <dl className="facts">
          {(d.date_label || d.year) && (
            <div>
              <dt>{t('document.date')}</dt>
              <dd>{d.date_label || d.year}</dd>
            </div>
          )}
          {d.village && (
            <div>
              <dt>{t('person.village')}</dt>
              <dd>
                <A to={`/kend/${d.village_slug}`}>{d.village}</A>
              </dd>
            </div>
          )}
        </dl>
        {d.body ? <RichText html={d.body} /> : <p>{t('document.empty')}</p>}
        {d.file && (
          <section className="block">
            <h2 className="h2">{t('document.file')}</h2>
            <MediaGrid media={[d.file]} />
          </section>
        )}
        <Sources list={d.sources} />
      </Page>
    );
  },
});

export const placePage = page<Api['Place']>('yer/:slug', {
  load: ({ get, slug }) => get(`/places/${slug}`),
  head: (p, t) => ({
    title: p.name,
    description:
      excerpt(p.description) ||
      [t(`place.${p.kind}` as TextKey), p.village && t('village.title', { name: p.village })]
        .filter(Boolean)
        .join('. '),
  }),
  View: ({ data: p }) => {
    const { t } = useSite();
    return (
      <Page className="narrow">
        <Crumbs
          items={[
            { label: t('rayon.all'), to: '/' },
            ...(p.village ? [{ label: p.village, to: `/kend/${p.village_slug}` }] : []),
            { label: p.name },
          ]}
        />
        <h1 className="h1" lang="az">
          {p.name}
        </h1>
        <p className="lead">{t(`place.${p.kind}` as TextKey)}</p>
        <Fact status={p.fact} explain />
        {p.description ? (
          <RichText html={p.description} />
        ) : (
          <Empty action={t('village.missing.button')} to={submitPath('memory', p.village)}>
            {t('place.empty')}
          </Empty>
        )}
        {p.lat !== null && p.lon !== null && (
          <p className="soft">
            {t('place.map')}: {p.lat.toFixed(4)}, {p.lon.toFixed(4)}
          </p>
        )}
        <Sources list={p.sources} />
      </Page>
    );
  },
});

export const cmsPage = page<Api['Page']>(':slug', {
  load: ({ get, slug }) => get(`/pages/${slug}`),
  head: (p) => ({ title: p.title, description: p.summary || excerpt(p.body) }),
  View: ({ data }) => (
    <Page className="narrow">
      <h1 className="h1">{data.title}</h1>
      {data.summary && <p className="lead">{data.summary}</p>}
      <RichText html={data.body} />
    </Page>
  ),
});

const TYPES = ['village', 'person', 'family', 'article', 'place', 'document', 'word'] as const;

export const searchPage = page<{ q: string; hits: Api['Hit'][] }>('axtaris', {
  byQuery: true,
  load: async ({ get, query }) => {
    const q = (query.get('q') ?? '').trim();
    return { q, hits: q ? await get<Api['Hit'][]>('/search', { q }) : [] };
  },
  head: (_, t) => ({ title: t('search.title'), noindex: true }),
  View: ({ data: { q, hits } }) => {
    const { t } = useSite();
    return (
      <Page>
        <h1 className="h1">{t('search.title')}</h1>
        {/* обычная форма GET: работает и без JavaScript */}
        <form role="search" className="search-form">
          <label className="field">
            {t('search.label')}
            <input key={q} type="search" name="q" defaultValue={q} />
          </label>
          <button type="submit" className="button">
            {t('search.button')}
          </button>
        </form>
        {q && (
          <p role="status" className="count">
            {hits.length ? t('search.found', { q, n: hits.length }) : t('search.none', { q })}
          </p>
        )}
        {TYPES.map((type) => {
          const list = hits.filter((h) => h.type === type);
          return (
            list.length > 0 && (
              <section key={type} className="block">
                <h2 className="h2">{t(`search.${type}`)}</h2>
                <ul className="cards">
                  {list.map((h) => (
                    <li key={h.path + h.title}>
                      <A className="card-title" to={h.path} lang="az">
                        {h.title}
                      </A>
                      {h.note && <span className="soft">{h.note}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )
          );
        })}
      </Page>
    );
  },
});
