import { useState } from 'react';
import { useSearchParams } from 'react-router';
import type { TextKey } from '../../shared/i18n';
import { norm } from '../../shared/norm';
import type { Api } from '../api';
import { excerpt } from '../head';
import { AudioPlayer } from '../audio';
import { page } from '../page';
import { GOYCHE_ASHIG, useSite } from '../site';
import { A, Crumbs, Empty, Fact, listFacts, Page, RichText, Sources, submitPath } from '../ui';
import { Picture } from './media';

const CULTURE = [
  ['dialect', '/medeniyyet/sive'],
  ['customs', '/medeniyyet/adetler'],
  ['cuisine', '/medeniyyet/metbex'],
  ['craft', '/medeniyyet/senetkarliq'],
  ['folklore', '/medeniyyet/folklor'],
] as const;
const MEDIA = [
  ['photo', '/mediateka?nov=photo'],
  ['audio', '/mediateka?nov=audio'],
  ['video', '/mediateka?nov=video'],
  ['document', '/mediateka?nov=document'],
  ['books', '/mediateka/biblioqrafiya'],
] as const;

function Links({ list, prefix }: { list: readonly (readonly [string, string])[]; prefix: string }) {
  const { t } = useSite();
  return list.map(([key, to]) => (
    <A key={key} className="row" to={to}>
      <b>{t(`${prefix}.${key}` as TextKey)}</b>
      {t(`${prefix}.${key}.text` as TextKey)}
    </A>
  ));
}

/** Две колонки макета: культура и медиатека. */
export function CultureLinks({ full = false }: { full?: boolean }) {
  const { t } = useSite();
  const Title = full ? 'h1' : 'h2';
  return (
    <section id="medeniyyet">
      <Page className="two">
        <div>
          <Title className="h1">{t('culture.title')}</Title>
          <Links list={CULTURE} prefix="culture" />
        </div>
        <div>
          <h2 className="h1">{t('media.title')}</h2>
          <Links list={MEDIA} prefix="media" />
        </div>
      </Page>
    </section>
  );
}

export const culturePage = page<Record<string, never>>('medeniyyet', {
  load: () => Promise.resolve({}),
  head: (_, t) => ({
    title: t('culture.title'),
    description: CULTURE.map(([k]) => t(`culture.${k}`)).join(', '),
  }),
  View: () => {
    const { t } = useSite();
    return (
      <>
        <CultureLinks full />
        <Page className="tail">
          <p>
            {t('culture.ashiqs')} <a href={GOYCHE_ASHIG}>goycheashig.az</a>
          </p>
        </Page>
      </>
    );
  },
});

export function Legend() {
  const { t } = useSite();
  return <span className="badge badge-legend">{t('article.legend')}</span>;
}

export function ArticleList({ articles }: { articles: Api['ArticleRef'][] }) {
  const { t } = useSite();
  const { note, mark } = listFacts(articles);
  return (
    <>
      {note}
      <ul className="cards">
        {articles.map((a) => (
          <li key={a.slug}>
            <A className="card-title" to={`/yazi/${a.slug}`}>
              {a.title}
            </A>
            <span className="soft">
              {[a.author && t('article.author', { name: a.author }), a.village].filter(Boolean).join('. ')}
            </span>
            {a.summary && <span>{a.summary}</span>}
            {a.is_legend && <Legend />}
            {mark(a)}
          </li>
        ))}
      </ul>
    </>
  );
}

const sectionPage = (section: 'customs' | 'cuisine' | 'craft' | 'folklore', path: string) =>
  page<Api['ArticleRef'][]>(path, {
    load: ({ get }) => get('/articles', { section }),
    head: (_, t) => ({ title: t(`culture.${section}`), description: t(`culture.${section}.text`) }),
    View: ({ data }) => {
      const { t } = useSite();
      return (
        <Page>
          <Crumbs
            items={[{ label: t('culture.title'), to: '/medeniyyet' }, { label: t(`culture.${section}`) }]}
          />
          <h1 className="h1">{t(`culture.${section}`)}</h1>
          <p className="lead">{t(`culture.${section}.text`)}</p>
          {data.length ? (
            <ArticleList articles={data} />
          ) : (
            <Empty action={t('village.missing.button')} to={submitPath('memory')}>
              {t('culture.empty')}
            </Empty>
          )}
        </Page>
      );
    },
  });

export const sectionPages = CULTURE.slice(1).map(([section, path]) =>
  sectionPage(section as 'customs', path.slice(1)),
);

export const dialectPage = page<Api['Word'][]>('medeniyyet/sive', {
  load: ({ get }) => get('/dialect'),
  head: (_, t) => ({ title: t('culture.dialect'), description: t('culture.dialect.text') }),
  View: Dialect,
});

function Dialect({ data }: { data: Api['Word'][] }) {
  const { t } = useSite();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const key = norm(q);
  const found = data.filter((w) => !key || norm(w.word).includes(key) || norm(w.meaning).includes(key));
  const { note, mark } = listFacts(data);
  return (
    <Page>
      <Crumbs items={[{ label: t('culture.title'), to: '/medeniyyet' }, { label: t('culture.dialect') }]} />
      <h1 className="h1">{t('culture.dialect')}</h1>
      <p className="lead">{t('culture.dialect.text')}</p>
      {data.length === 0 ? (
        <Empty action={t('village.missing.button')} to={submitPath('memory')}>
          {t('dialect.empty')}
        </Empty>
      ) : (
        <>
          <form
            role="search"
            className="search-form"
            onSubmit={(e) => {
              e.preventDefault();
              setParams(q.trim() ? { q: q.trim() } : {}, { replace: true, preventScrollReset: true });
            }}
          >
            <label className="field">
              {t('dialect.search')}
              <input type="search" name="q" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <button type="submit" className="button">
              {t('dialect.search.button')}
            </button>
          </form>
          {note}
          {found.length === 0 && <p role="status">{t('dialect.none')}</p>}
          <dl className="words">
            {found.map((w) => (
              <div key={`${w.word}${w.village_slug}`}>
                <dt lang="az">
                  {w.word} {mark(w)}
                </dt>
                <dd>{w.meaning}</dd>
                {w.example && (
                  <dd className="soft" lang="az">
                    {t('dialect.example', { text: w.example })}
                  </dd>
                )}
                {w.village && (
                  <dd>
                    <A className="act" to={`/kend/${w.village_slug}`}>
                      {w.village}
                    </A>
                  </dd>
                )}
                {w.audio && (
                  <dd>
                    <AudioPlayer src={w.audio} label={t('dialect.audio', { word: w.word })} />
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </>
      )}
    </Page>
  );
}

const PARENT: Record<string, [TextKey, string]> = {
  history: ['history.page', '/tarix'],
  memory: ['section.memory', '/xatire'],
  ...Object.fromEntries(CULTURE.map(([k, to]) => [k, [`culture.${k}`, to]])),
};

export const articlePage = page<Api['Article']>('yazi/:slug', {
  load: ({ get, slug }) => get(`/articles/${slug}`),
  head: (a) => ({ title: a.title, description: a.summary || excerpt(a.body) }),
  View: ({ data: a }) => {
    const { t } = useSite();
    const parent = PARENT[a.section];
    return (
      <Page className="narrow">
        <Crumbs items={[...(parent ? [{ label: t(parent[0]), to: parent[1] }] : []), { label: a.title }]} />
        <h1 className="h1">{a.title}</h1>
        {a.author && <p className="soft">{t('article.author', { name: a.author })}</p>}
        {a.is_legend && (
          <p className="fact-note">
            <Legend /> {t('article.legend.text')}
          </p>
        )}
        <Fact status={a.fact} explain />
        {!a.translated && <p className="notice">{t('article.original')}</p>}
        {a.cover && <Picture media={a.cover} className="cover" sizes="(max-width: 900px) 100vw, 860px" />}
        <RichText html={a.body} lang={a.translated ? undefined : 'az'} />
        {(a.person || a.village) && (
          <p className="actions">
            {a.person && (
              <A className="act" to={`/insan/${a.person_slug}`}>
                {t('article.person', { name: a.person })}
              </A>
            )}
            {a.village && (
              <A className="act" to={`/kend/${a.village_slug}`}>
                {t('village.title', { name: a.village })}
              </A>
            )}
          </p>
        )}
        <Sources list={a.sources} />
      </Page>
    );
  },
});
