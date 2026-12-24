import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { occupation } from '../../shared/i18n';
import { norm } from '../../shared/norm';
import type { Api } from '../api';
import { excerpt } from '../head';
import { page } from '../page';
import { GOYCHE_ASHIG, useSite } from '../site';
import {
  A,
  Crumbs,
  Empty,
  Fact,
  KinFacts,
  Page,
  personLine,
  PersonList,
  RichText,
  Sources,
  submitPath,
  years,
} from '../ui';
import { ArticleList } from './culture';
import { MediaGrid, Picture } from './media';

type Ref = Api['PersonRef'];

interface Filter {
  q: string;
  /** занятие по-азербайджански: ключ один на всех языках */
  role: string;
  /** r:rayon или v:kənd */
  place: string;
}

/** Порядок занятий из макета, остальные следом по числу людей. */
const ORDER = [
  'Aşıq',
  'Şair',
  'Alim',
  'Dövlət xadimi',
  'Jurnalist',
  'Yazıçı',
  'Həkim',
  'Hərbçi',
  'Milli Qəhrəman',
];

function roles(people: Ref[]): Ref[] {
  const count = new Map<string, number>();
  const sample = new Map<string, Ref>();
  for (const p of people) {
    if (!p.occupation_az) continue;
    count.set(p.occupation_az, (count.get(p.occupation_az) ?? 0) + 1);
    sample.set(p.occupation_az, p);
  }
  const rank = (r: string) => (ORDER.includes(r) ? ORDER.indexOf(r) : 1000 - count.get(r)!);
  return [...sample.values()].sort((a, b) => rank(a.occupation_az) - rank(b.occupation_az));
}

export function filterPeople(people: Ref[], { q, role, place }: Filter): Ref[] {
  const key = norm(q);
  return people.filter(
    (p) =>
      (!role || p.occupation_az === role) &&
      (!place || place === `r:${p.rayon}` || place === `v:${p.village_slug}`) &&
      (!key || norm(p.name).includes(key) || norm(p.village).includes(key)),
  );
}

function Filters({
  people,
  value,
  onChange,
  place,
}: {
  people: Ref[];
  value: Filter;
  onChange: (f: Filter) => void;
  place?: ReactNode;
}) {
  const { t } = useSite();
  const chip = (role: string, label: string) => (
    <button
      key={role}
      type="button"
      className="chip"
      aria-pressed={value.role === role}
      onClick={() => onChange({ ...value, role })}
    >
      {label}
    </button>
  );
  return (
    <div className="filters">
      <label className="field">
        {t('people.filter.name')}
        <input
          type="search"
          name="q"
          value={value.q}
          onChange={(e) => onChange({ ...value, q: e.target.value })}
        />
      </label>
      {place}
      <div role="group" aria-label={t('people.filter.occupation')} className="chips">
        {chip('', t('people.filter.all'))}
        {roles(people).map((p) => chip(p.occupation_az, occupation(t, p)))}
      </div>
    </div>
  );
}

function Nobody() {
  const { t } = useSite();
  return (
    <p className="lead">
      {t('people.none')} <A to={submitPath('person')}>{t('people.noneLink')}</A>.
    </p>
  );
}

function PeopleNote() {
  const { t } = useSite();
  return (
    <p className="fine">
      {t('people.note')} <a href={GOYCHE_ASHIG}>goycheashig.az</a>
    </p>
  );
}

const FIRST = 12;

/** Раздел главной: первые двенадцать и кнопка «все», как в макете. */
export function PeopleHome({ people }: { people: Ref[] }) {
  const { t } = useSite();
  const [filter, setFilter] = useState<Filter>({ q: '', role: '', place: '' });
  const [all, setAll] = useState(false);
  const found = filterPeople(people, filter);
  return (
    <section id="insanlar">
      <Page>
        <h2 className="h1">{t('people.title')}</h2>
        <p className="lead">{t('people.text', { n: people.length })}</p>
        <Filters
          people={people}
          value={filter}
          onChange={(f) => {
            setFilter(f);
            setAll(false);
          }}
        />
        {found.length ? <PersonList village people={all ? found : found.slice(0, FIRST)} /> : <Nobody />}
        <p className="actions">
          {!all && found.length > FIRST && (
            <button type="button" className="chip chip-on" onClick={() => setAll(true)}>
              {t('people.showAll', { n: found.length })}
            </button>
          )}
          <A className="act" to="/insanlar">
            {t('people.catalog')}
          </A>
        </p>
        <PeopleNote />
      </Page>
    </section>
  );
}

export const peoplePage = page<Ref[]>('insanlar', {
  load: ({ get }) => get('/people'),
  head: (list, t) => ({ title: t('people.title'), description: t('people.text', { n: list.length }) }),
  View: Catalog,
});

/** Фильтры живут в адресе: ссылку на выборку можно переслать. */
function Catalog({ data }: { data: Ref[] }) {
  const { t, site } = useSite();
  const [params, setParams] = useSearchParams();
  const role = params.get('sahe') ?? '';
  const place = params.get('kend')
    ? `v:${params.get('kend')}`
    : params.get('rayon')
      ? `r:${params.get('rayon')}`
      : '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const filter = { q, role, place };

  const write = (f: Filter) => {
    const next: Record<string, string> = {};
    if (f.q.trim()) next.q = f.q.trim();
    if (f.role) next.sahe = f.role;
    if (f.place) next[f.place.startsWith('v:') ? 'kend' : 'rayon'] = f.place.slice(2);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  // пока человек печатает, адрес не трогаем
  useEffect(() => {
    if (q.trim() === (params.get('q') ?? '')) return;
    const timer = setTimeout(() => write(filter), 300);
    return () => clearTimeout(timer);
  });

  const found = filterPeople(data, filter);
  const homes = new Set(data.map((p) => p.village_slug));
  return (
    <Page>
      <h1 className="h1">{t('people.title')}</h1>
      <p className="lead">{t('people.text', { n: data.length })}</p>
      <Filters
        people={data}
        value={filter}
        onChange={(f) => {
          setQ(f.q);
          if (f.role !== role) write(f);
        }}
        place={
          <label className="field">
            {t('people.filter.place')}
            <select value={place} onChange={(e) => write({ ...filter, place: e.target.value })}>
              <option value="">{t('people.filter.anyPlace')}</option>
              {site.rayons
                .filter((r) => r.people > 0)
                .map((r) => (
                  <optgroup key={r.slug} label={r.name}>
                    <option value={`r:${r.slug}`}>{t('rayon.title', { name: r.name })}</option>
                    {site.villages
                      .filter((v) => v.rayon === r.slug && homes.has(v.slug))
                      .map((v) => (
                        <option key={v.slug} value={`v:${v.slug}`}>
                          {v.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
            </select>
          </label>
        }
      />
      <p role="status" className="count">
        {t('people.found', { n: found.length })}
      </p>
      {found.length ? <PersonList village people={found} /> : <Nobody />}
      <PeopleNote />
    </Page>
  );
}

export const personPage = page<Api['Person']>('insan/:slug', {
  load: ({ get, slug }) => get(`/people/${slug}`),
  head: (p, t) => ({
    title: p.name,
    description:
      excerpt(p.biography) ||
      [personLine(t, p), p.village && t('village.title', { name: p.village })].filter(Boolean).join('. '),
  }),
  View: PersonView,
});

function PersonView({ data: p }: { data: Api['Person'] }) {
  const { t } = useSite();
  const facts: [string, ReactNode][] = [];
  if (years(t, p)) facts.push([t('person.years'), years(t, p)]);
  if (p.occupation) facts.push([t('person.occupation'), occupation(t, p)]);
  if (p.village) facts.push([t('person.village'), <A to={`/kend/${p.village_slug}`}>{p.village}</A>]);
  if (p.family) facts.push([t('person.family'), <A to={`/nesil/${p.family.slug}`}>{p.family.name}</A>]);
  const relatives = [
    ['person.parents', p.parents],
    ['person.spouses', p.spouses],
    ['person.children', p.children],
  ] as const;
  const known = relatives.filter(([, list]) => list.length);
  return (
    <Page>
      <Crumbs items={[{ label: t('people.title'), to: '/insanlar' }, { label: p.name }]} />
      <div className="person-top">
        {p.portrait && <Picture media={p.portrait} className="portrait" sizes="340px" />}
        <div>
          <h1 className="h1" lang="az">
            {p.name}
          </h1>
          <Fact status={p.fact} explain />
          <dl className="facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {p.private && <p className="notice">{t('person.private')}</p>}
        </div>
      </div>
      <section className="block">
        <h2 className="h2">{t('person.biography')}</h2>
        {p.biography ? (
          <RichText html={p.biography} />
        ) : (
          <Empty action={t('village.missing.button')} to={submitPath('person', p.village)}>
            {t('person.noBiography')}
          </Empty>
        )}
      </section>
      {known.length > 0 && (
        <section className="block">
          <h2 className="h2">{t('person.relatives')}</h2>
          {known.map(([key, list]) => (
            <div key={key} className="kin">
              <h3>{t(key)}</h3>
              <PersonList people={list} />
            </div>
          ))}
          <KinFacts kin={p.kin} />
        </section>
      )}
      {p.media.length > 0 && (
        <section className="block">
          <h2 className="h2">{t('person.media')}</h2>
          <MediaGrid media={p.media} />
        </section>
      )}
      {p.articles.length > 0 && (
        <section className="block">
          <h2 className="h2">{t('village.memories')}</h2>
          <ArticleList articles={p.articles} />
        </section>
      )}
      <Sources list={p.sources} />
    </Page>
  );
}
