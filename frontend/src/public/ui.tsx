import { useEffect, useRef, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import { localPath, num, occupation, type Lang, type T } from '../shared/i18n';
import type { Api } from './api';
import { useSite } from './site';

/** Ссылка с учётом языка. Внешний адрес становится обычной ссылкой. */
export function A({ to, children, ...rest }: Omit<LinkProps, 'to'> & { to: string }) {
  const { lang } = useSite();
  if (!to.startsWith('/') || to.startsWith('//'))
    return (
      <a href={/^(https?|mailto|tel):/i.test(to) ? to : undefined} {...rest}>
        {children}
      </a>
    );
  return (
    <Link to={localPath(lang, to)} {...rest}>
      {children}
    </Link>
  );
}

export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`page ${className}`}>{children}</div>;
}

export interface Crumb {
  label: string;
  to?: string;
}

export function Crumbs({ items, label }: { items: Crumb[]; label?: string }) {
  const { t } = useSite();
  return (
    <nav className="crumbs" aria-label={label ?? t('nav.breadcrumbs')}>
      <ol>
        {items.map((c) => (
          <li key={c.label}>
            {c.to ? <A to={c.to}>{c.label}</A> : <span aria-current="page">{c.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Статус факта. Проверенное не помечается. */
export function Fact({ status, explain = false }: { status: string; explain?: boolean }) {
  const { t } = useSite();
  if (status !== 'yoxlanilir' && status !== 'disputed') return null;
  const disputed = status === 'disputed';
  const note = disputed ? t('fact.disputed.text') : t('fact.unchecked.item');
  const badge = (
    <span className={`badge ${disputed ? 'badge-disputed' : ''}`}>
      {disputed ? t('fact.disputed') : t('fact.unchecked')}
    </span>
  );
  return explain ? (
    <p className="fact-note">
      {badge} {note}
    </p>
  ) : (
    badge
  );
}

/** Что говорит каждый источник о спорном факте. У бесспорных список пуст. */
export function Versions({ list }: { list: Api['Version'][] }) {
  const { t } = useSite();
  if (!list.length) return null;
  return (
    <ul className="versions">
      {list.map((v, i) => (
        <li key={i}>
          {v.claim && <b>{v.claim}</b>}
          <span className="soft">
            {[v.title, v.page && t('sources.page', { page: v.page })].filter(Boolean).join(', ')}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Насколько надёжны связи родства на странице. */
export function KinFacts({ kin }: { kin: Api['Kin'] }) {
  const { t } = useSite();
  return (
    <>
      {kin.unchecked && (
        <p className="fact-note">
          <span className="badge">{t('fact.unchecked')}</span> {t('kin.unchecked')}
        </p>
      )}
      {kin.disputes.map((d, i) => (
        <div key={i} className="dispute">
          <p>
            {t(d.kind === 'parent' ? 'kin.parent' : 'kin.spouse', { a: d.a, b: d.b })}{' '}
            <Fact status="disputed" />
          </p>
          <Versions list={d.versions} />
        </div>
      ))}
    </>
  );
}

const unchecked = (list: { fact: string }[]) => list.length > 0 && list.every((x) => x.fact === 'yoxlanilir');

/** Если не проверен весь список, пометка одна на список. Иначе она стоит у каждого такого пункта. */
export function listFacts(list: { fact: string }[]) {
  const all = unchecked(list);
  return {
    note: all ? <ListFact /> : null,
    mark: (x: { fact: string }) => (all ? null : <Fact status={x.fact} />),
  };
}

function ListFact() {
  const { t } = useSite();
  return (
    <p className="fact-note">
      <span className="badge">{t('fact.unchecked')}</span> {t('fact.unchecked.list')}
    </p>
  );
}

/** Единственное место, куда вставляется HTML из API. Чистит его сервер (domain, поле rich). */
export function RichText({ html, lang }: { html: string; lang?: Lang }) {
  return <div className="rich" lang={lang} dangerouslySetInnerHTML={{ __html: html }} />;
}

function sourceLine(s: Api['Source'], t: T) {
  const tail = [
    s.publisher,
    s.year,
    s.archive_ref,
    s.page && !/^Q\d+$/.test(s.page) && t('sources.page', { page: s.page }),
  ];
  return (
    <>
      {s.author && `${s.author}. `}
      {/^https?:\/\//.test(s.url) ? <a href={s.url}>{s.title}</a> : s.title}
      {tail.filter(Boolean).map((x) => `, ${x}`)}
      {s.license && ` (${s.license})`}
    </>
  );
}

/** Источники. Если у источника записана своя версия факта, она стоит перед ним. */
export function Sources({ list, title = true }: { list: Api['Source'][]; title?: boolean }) {
  const { t } = useSite();
  if (!list.length) return null;
  return (
    <section className="sources">
      {title && <h2 className="h-small">{t('sources.title')}</h2>}
      <ul>
        {list.map((s, i) => (
          <li key={i}>
            {s.claim && <span className="claim">{s.claim}</span>}
            {sourceLine(s, t)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Честная строка вместо пустого раздела и приглашение дополнить. */
export function Empty({ children, action, to }: { children: ReactNode; action?: string; to?: string }) {
  return (
    <div className="empty">
      <p>{children}</p>
      {action && to && (
        <A className="button" to={to}>
          {action}
        </A>
      )}
    </div>
  );
}

export const submitPath = (kind: string, village = '') =>
  `/xatire?${new URLSearchParams({ nov: kind, ...(village && { kend: village }) })}`;

type Years = { born: number | null; died: number | null };
export function years(t: T, p: Years): string {
  if (p.born && p.died) return `${p.born}–${p.died}`;
  if (p.died) return t('person.died', { year: String(p.died) });
  return p.born ? t('person.born', { year: String(p.born) }) : '';
}

export const personLine = (t: T, p: Api['PersonRef']) =>
  [occupation(t, p), years(t, p)].filter(Boolean).join(', ') || t('people.incomplete');

export function PersonList({ people, village = false }: { people: Api['PersonRef'][]; village?: boolean }) {
  const { t } = useSite();
  const { note, mark } = listFacts(people);
  return (
    <>
      {note}
      <ul className="people">
        {people.map((p) => (
          <li key={p.slug}>
            <A className="person" to={`/insan/${p.slug}`} lang="az">
              {p.name}
            </A>
            <span className="soft">{personLine(t, p)}</span>
            {village && p.village && (
              <A className="act" to={`/kend/${p.village_slug}`} lang="az">
                {p.village}
              </A>
            )}
            {mark(p)}
          </li>
        ))}
      </ul>
    </>
  );
}

export function villageLine(t: T, lang: Lang, v: { elevation_m: number | null }, rayon: string): string {
  return v.elevation_m === null
    ? t('hero.card.villageShort', { rayon })
    : t('hero.card.village', { rayon, m: num(v.elevation_m, lang) });
}

export function rayonLine(t: T, r: Api['RayonRef'], villages: number): string {
  const count = r.people
    ? t('villages.countPeople', { n: villages, p: r.people })
    : t('villages.count', { n: villages });
  return `${count}. ${t('villages.center', { name: r.center_now })}`;
}

/** Сёла с одинаковым названием различаем районом. */
export function fullName(v: Api['VillageRef'], site: Api['Bootstrap']): string {
  const twins = site.villages.filter((x) => x.name === v.name).length > 1;
  const rayon = site.rayons.find((r) => r.slug === v.rayon)?.name;
  return twins && rayon ? `${v.name} (${rayon})` : v.name;
}

/** Полоса с собственной горизонтальной прокруткой: страница вбок не едет.
 *  from: что должно быть видно сразу, если начало полосы пустое.
 *  Фокус с клавиатуры ей нужен, только когда есть что прокручивать. */
export function Scroll({ label, children, from }: { label: string; children: ReactNode; from?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    const first = from && el.querySelector<HTMLElement>(from);
    if (first) el.scrollLeft = first.offsetLeft - 60;
    const watch = new ResizeObserver(() => {
      if (el.scrollWidth > el.clientWidth) el.tabIndex = 0;
      else el.removeAttribute('tabindex');
    });
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, [from]);
  return (
    <div ref={box} className="scroll" role="region" aria-label={label}>
      {children}
    </div>
  );
}
