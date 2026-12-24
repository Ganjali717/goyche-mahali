import type { ReactNode } from 'react';
import { num, type TextKey } from '../../shared/i18n';
import type { Api } from '../api';
import { excerpt } from '../head';
import { page } from '../page';
import { chart } from '../population';
import { useSite } from '../site';
import {
  A,
  Crumbs,
  Empty,
  Fact,
  Versions,
  listFacts,
  Page,
  PersonList,
  RichText,
  Scroll,
  Sources,
  submitPath,
  villageLine,
} from '../ui';
import { ArticleList } from './culture';
import { FamilyList } from './families';
import { MediaGrid, ThenNow } from './media';

type Village = Api['Village'];

export const villagePage = page<Village>('kend/:slug', {
  hero: 'village',
  load: ({ get, slug }) => get(`/villages/${slug}`),
  head: (v, t, lang) => ({
    title: t('village.title', { name: v.name }),
    description: excerpt(v.description) || villageLine(t, lang, v, v.rayon_name),
  }),
  View: VillageView,
});

function VillageView({ data: v }: { data: Village }) {
  const { t, lang } = useSite();
  const wiki = v.wikipedia_az && `https://az.wikipedia.org/wiki/${encodeURI(v.wikipedia_az)}`;
  const facts: [string, ReactNode][] = [];
  if (v.elevation_m !== null)
    facts.push([t('village.elevation'), t('village.elevation.value', { m: num(v.elevation_m, lang) })]);
  if (v.lake_distance_km !== null)
    facts.push([
      t('village.lake'),
      v.lake_distance_km < 0.3
        ? t('village.lake.shore')
        : t('village.lake.value', { km: num(v.lake_distance_km, lang) }),
    ]);
  if (v.current) facts.push([t('village.current'), v.current]);
  if (v.aliases.length) facts.push([t('village.aliases'), v.aliases.slice(0, 4).join(', ')]);

  return (
    <div className="white">
      <Page>
        <Crumbs
          items={[
            { label: t('rayon.all'), to: '/' },
            { label: t('rayon.title', { name: v.rayon_name }), to: `/rayon/${v.rayon}` },
            { label: v.name },
          ]}
        />
        <h2 className="h1" lang="az">
          {v.name}
        </h2>
        <Fact status={v.fact} explain />
        <dl className="facts">
          {facts.map(([k, value]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {v.description && (
          <div className="block">
            <RichText html={v.description} />
          </div>
        )}
        <Names names={v.names} />
        <Population rows={v.population} />

        <Block title={t('village.people')}>
          {v.persons.length ? <PersonList people={v.persons} /> : <p>{t('village.people.empty')}</p>}
          <p className="actions">
            <A className="button" to={submitPath('person', v.name)}>
              {t('village.people.add')}
            </A>
            {v.families[0] && (
              <A className="act" to={`/nesil/${v.families[0].slug}`}>
                {t('village.tree')}
              </A>
            )}
          </p>
        </Block>

        {v.families.length > 0 && (
          <Block title={t('village.families')}>
            <FamilyList families={v.families} />
          </Block>
        )}
        {v.places.length > 0 && <Places places={v.places} />}
        {v.media.length > 0 && (
          <Block title={t('village.media')}>
            <ThenNow media={v.media} />
            <MediaGrid media={v.media.filter((m) => m.kind !== 'photo' || !m.then_now)} />
          </Block>
        )}
        {v.articles.length > 0 && (
          <Block title={t('village.memories')}>
            <ArticleList articles={v.articles} />
          </Block>
        )}
        {(v.resettled || v.migrations.length > 0) && (
          <Block title={t('village.resettled')}>
            {v.resettled && <RichText html={v.resettled} />}
            <Moves moves={v.migrations} />
          </Block>
        )}
        <Missing v={v} />

        <Sources list={v.sources} />
        <p className="fine">
          {v.population.some((p) => p.fact === 'yoxlanilir') && `${t('village.sources')} `}
          {wiki && <a href={wiki}>{t('village.wikipedia')}</a>}
        </p>
      </Page>
    </div>
  );
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="block">
      <h3 className="h2">{title}</h3>
      {children}
    </section>
  );
}

/** Историческое и нынешнее имя уже стоят в карточке. Раздел нужен, когда известно больше. */
function Names({ names }: { names: Village['names'] }) {
  const { t } = useSite();
  const more =
    new Set(names.map((n) => n.era)).size < names.length ||
    names.some((n) => n.era === 'soviet' || n.year_from || n.year_to || n.note);
  if (!more) return null;
  const { note, mark } = listFacts(names);
  return (
    <Block title={t('village.names')}>
      {note}
      <dl className="facts">
        {names.map((n) => (
          <div key={`${n.era}${n.name}${n.year_from}`}>
            <dt>
              {t(`village.names.${n.era}` as TextKey)}
              {(n.year_from || n.year_to) && `, ${n.year_from ?? ''}–${n.year_to ?? ''}`}
            </dt>
            <dd>
              {n.name} {mark(n)}
              <Versions list={n.versions} />
            </dd>
            {n.note && <dd className="soft">{n.note}</dd>}
          </div>
        ))}
      </dl>
    </Block>
  );
}

function Population({ rows }: { rows: Village['population'] }) {
  const { t, lang } = useSite();
  if (rows.length < 2) {
    return (
      <Block title={t('village.population')}>
        {rows.map((r) => (
          <p key={r.year}>
            {t('village.population.year', { year: String(r.year), n: r.total })} <Fact status={r.fact} />
          </p>
        ))}
        {!rows.length && <p>{t('village.population.empty')}</p>}
      </Block>
    );
  }
  const { bars, minWidth } = chart(rows);
  const { note, mark } = listFacts(rows);
  const list = rows.map((r) => `${r.year} ${num(r.total, lang)}`).join(', ');
  const recent = rows.some((r) => r.year > 1989);
  return (
    <Block title={t('village.population')}>
      <p className="text">{t(recent ? 'village.population.textNew' : 'village.population.text')}</p>
      {note}
      <Scroll label={t('village.population')} from=".bar">
        <div
          className="chart"
          style={{ minWidth }}
          role="img"
          aria-label={t('village.population.chart', { list })}
        >
          {bars.map((b) => (
            <div key={b.year} className="bar" style={{ left: `${b.x.toFixed(2)}%`, height: b.height }}>
              <span className="bar-n">{num(b.total, lang)}</span>
              <span className="bar-body" />
              <span className="bar-year">{b.year}</span>
            </div>
          ))}
        </div>
      </Scroll>
      <details className="years">
        <summary>{t('village.population.table')}</summary>
        <ul>
          {rows.map((r) => (
            <li key={`${r.year}${r.source}`}>
              <b>{r.year}</b> {t('village.population.people', { n: r.total })}
              {r.households !== null && `, ${t('village.households', { n: r.households })}`} {mark(r)}
            </li>
          ))}
        </ul>
      </details>
    </Block>
  );
}

function Places({ places }: { places: Village['places'] }) {
  const { t } = useSite();
  const { note, mark } = listFacts(places);
  return (
    <Block title={t('village.places')}>
      {note}
      <ul className="cards">
        {places.map((p) => (
          <li key={p.slug}>
            <A className="card-title" to={`/yer/${p.slug}`} lang="az">
              {p.name}
            </A>
            <span className="soft">{t(`place.${p.kind}` as TextKey)}</span>
            {p.description && <span>{excerpt(p.description, 120)}</span>}
            {mark(p)}
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Moves({ moves }: { moves: Village['migrations'] }) {
  const { t } = useSite();
  if (!moves.length) return null;
  const { note, mark } = listFacts(moves);
  return (
    <>
      {note}
      <ul className="cards">
        {moves.map((m, i) => (
          <li key={i}>
            <b className="card-title">{m.destination}</b>
            <span className="soft">
              {[m.year, m.households !== null && t('village.households', { n: m.households })]
                .filter(Boolean)
                .join(', ')}
            </span>
            {m.note && <span>{m.note}</span>}
            {mark(m)}
            <Versions list={m.versions} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Вместо нескольких пустых разделов один список того, чего мы ещё не знаем. */
function Missing({ v }: { v: Village }) {
  const { t } = useSite();
  const list = [
    !v.places.length && t('village.missing.places'),
    !v.media.length && t('village.missing.media'),
    !v.articles.length && t('village.missing.memories'),
    !v.resettled && !v.migrations.length && t('village.missing.resettled'),
  ].filter(Boolean);
  if (!list.length) return null;
  return (
    <Block title={t('village.missing')}>
      <Empty action={t('village.missing.button')} to={submitPath('memory', v.name)}>
        {t('village.missing.text', { list: list.join(', ') })}
      </Empty>
    </Block>
  );
}
