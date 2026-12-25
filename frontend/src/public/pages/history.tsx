import { Backdrop } from '../backdrop';
import type { Api } from '../api';
import { page } from '../page';
import { useSite } from '../site';
import { A, Empty, Fact, Versions, listFacts, Page, RichText, Scroll, Sources, submitPath } from '../ui';
import { ArticleList } from './culture';

type Event = Api['Event'];

/** Раздел «Yurddan ayrılıq» на закатном фоне: на главной и в начале страницы истории. */
export function Events({ events, full = false }: { events: Event[]; full?: boolean }) {
  const { t } = useSite();
  const Title = full ? 'h1' : 'h2';
  const Item = full ? 'h2' : 'h3';
  return (
    <section id="tarix" className="dusk">
      <Backdrop view="dusk" />
      <div className="dusk-shade">
        <Page className="dusk-in">
          <Title className="h-huge">{t('history.title')}</Title>
          <div className="events">
            {events.map((e) => (
              <article key={e.id}>
                <Item className="event-date">{e.date_label || e.year_from}</Item>
                {full && <p className="event-title">{e.title}</p>}
                {e.body && <RichText html={e.body} />}
                <EventSources sources={e.sources} disputed={e.fact === 'disputed'} />
                <Fact status={e.fact} />
              </article>
            ))}
          </div>
          {!full && (
            <p className="actions">
              <A className="act" to="/tarix">
                {t('history.all')}
              </A>
            </p>
          )}
        </Page>
      </div>
    </section>
  );
}

function EventSources({ sources, disputed }: { sources: Event['sources']; disputed: boolean }) {
  const { t } = useSite();
  if (disputed) return <Sources list={sources} title={false} />;
  return sources.map((s, i) => (
    <p key={i} className="event-source">
      {t('history.source', { title: s.title })}
    </p>
  ));
}

export const historyPage = page<Api['History']>('tarix', {
  load: ({ get }) => get('/history'),
  head: (h, t) => ({
    title: t('history.page'),
    description: `${t('history.title')}: ${h.events.map((e) => e.date_label).join(', ')}`,
  }),
  View: ({ data }) => {
    const { t } = useSite();
    const docs = listFacts(data.documents);
    return (
      <>
        <Events events={data.events} full />
        <Page>
          <section>
            <h2 className="h2">{t('history.migrations')}</h2>
            {data.migrations.length ? (
              <Migrations moves={data.migrations} />
            ) : (
              <Empty action={t('village.missing.button')} to={submitPath('memory')}>
                {t('history.migrations.empty')}
              </Empty>
            )}
          </section>
          <section className="block">
            <h2 className="h2">{t('history.documents')}</h2>
            {!data.documents.length && <p>{t('history.documents.empty')}</p>}
            {docs.note}
            <ul className="cards">
              {data.documents.map((d) => (
                <li key={d.slug}>
                  <A className="card-title" to={`/sened/${d.slug}`}>
                    {d.title}
                  </A>
                  <span className="soft">
                    {[d.date_label || d.year, d.village].filter(Boolean).join(', ')}
                  </span>
                  {docs.mark(d)}
                </li>
              ))}
            </ul>
          </section>
          {data.articles.length > 0 && (
            <section className="block">
              <h2 className="h2">{t('history.articles')}</h2>
              <ArticleList articles={data.articles} />
            </section>
          )}
        </Page>
      </>
    );
  },
});

function Migrations({ moves }: { moves: Api['Move'][] }) {
  const { t } = useSite();
  const { note, mark } = listFacts(moves);
  return (
    <>
      {note}
      <Scroll label={t('history.migrations')}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t('history.migrations.from')}</th>
              <th scope="col">{t('history.migrations.to')}</th>
              <th scope="col">{t('history.migrations.year')}</th>
              <th scope="col">{t('history.migrations.households')}</th>
            </tr>
          </thead>
          <tbody>
            {moves.map((m, i) => (
              <tr key={i}>
                <td>
                  <A to={`/kend/${m.village_slug}`}>{m.village}</A>
                </td>
                <td>
                  {m.destination} {mark(m)}
                  {m.note && <span className="soft"> {m.note}</span>}
                  <Versions list={m.versions} />
                </td>
                <td>{m.year}</td>
                <td>{m.households}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </>
  );
}
