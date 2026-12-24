import { useMemo } from 'react';
import { useFetcher } from 'react-router';
import { localPath } from '../../shared/i18n';
import type { Api } from '../api';
import { excerpt } from '../head';
import { page } from '../page';
import { useSite } from '../site';
import { CARD, layoutTree, type Couple } from '../tree';
import {
  A,
  Crumbs,
  Empty,
  Fact,
  KinFacts,
  listFacts,
  Page,
  RichText,
  Scroll,
  Sources,
  submitPath,
  years,
} from '../ui';

type Family = Api['Family'];

/** Раздел главной: род выбирается на месте. Без JavaScript кнопки ведут на страницу рода. */
export function FamilyPicker({ families, first }: { families: Api['FamilyRef'][]; first: Family }) {
  const { t, lang } = useSite();
  const fetcher = useFetcher<Family>();
  const family = fetcher.data ?? first;
  return (
    <section id="nesiller" className="white">
      <Page>
        <h2 className="h1">{t('families.title')}</h2>
        <p className="lead">{t('families.text')}</p>
        <ul className="chips" aria-label={t('families.pick')}>
          {families.map((f) => (
            <li key={f.slug}>
              <A
                className={f.slug === family.slug ? 'chip chip-on' : 'chip'}
                to={`/nesil/${f.slug}`}
                lang="az"
                aria-current={f.slug === family.slug ? 'true' : undefined}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                  e.preventDefault();
                  void fetcher.load(localPath(lang, `/nesil/${f.slug}`));
                }}
              >
                {f.founder || f.name}
              </A>
            </li>
          ))}
        </ul>
        <div aria-busy={fetcher.state !== 'idle'}>
          <FamilyPlace family={family} />
          <FamilyTree family={family} />
        </div>
        <p className="actions">
          <A className="button" to={submitPath('family', family.village)}>
            {t('families.add')}
          </A>
          <A className="act" to={`/nesil/${family.slug}`}>
            {t('families.open')}
          </A>
        </p>
        <p className="fine">{t('families.note')}</p>
      </Page>
    </section>
  );
}

function FamilyPlace({ family: f }: { family: Family }) {
  const { t, site } = useSite();
  const rayon = site.villages.find((v) => v.slug === f.village_slug)?.rayon;
  if (!f.village) return null;
  return (
    <Crumbs
      label={t('families.place')}
      items={[
        { label: t('rayon.all'), to: '/' },
        ...(rayon ? [{ label: t('rayon.title', { name: f.rayon }), to: `/rayon/${rayon}` }] : []),
        { label: f.village, to: `/kend/${f.village_slug}` },
      ]}
    />
  );
}

/** Схема на широком экране, вложенный список на телефоне. */
export function FamilyTree({ family }: { family: Family }) {
  const { t } = useSite();
  const tree = useMemo(() => layoutTree(family), [family]);
  const { note, mark } = listFacts([...family.nodes, ...family.links]);
  // пришедшие в род через брак: у них в дереве нет родителей
  const roles = useMemo(() => {
    const born = new Set(family.links.filter((l) => l.kind === 'parent').map((l) => l.b));
    const wed = new Set(family.links.filter((l) => l.kind === 'spouse').flatMap((l) => [l.a, l.b]));
    return { born, wed };
  }, [family]);
  const line = (n: Api['TreeNode']) => {
    const married = roles.wed.has(n.id) && !roles.born.has(n.id) && n.id !== family.root;
    const role = married ? t('families.spouse') : roles.born.has(n.id) ? t('families.descendant') : '';
    return (
      (married ? [role, years(t, n)].filter(Boolean).join(', ') : years(t, n) || role) ||
      t('people.incomplete')
    );
  };
  if (!family.nodes.length) return <p>{t('families.empty')}</p>;

  const list = (couples: Couple[]) => (
    <ul>
      {couples.map((c) => (
        <li key={c.members[0]!.id}>
          {c.members.map((n) => (
            <div key={n.id} className={n.id === family.root ? 'kin-card kin-root' : 'kin-card'}>
              <A to={`/insan/${n.slug}`} lang="az">
                {n.name}
              </A>
              <span>{line(n)}</span>
              {mark(n)}
            </div>
          ))}
          {c.children.length > 0 && list(c.children)}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {note}
      <div className="tree-wide">
        <Scroll label={t('families.title')}>
          <div className="tree" style={{ width: tree.width, height: tree.height }}>
            <svg aria-hidden="true" width={tree.width} height={tree.height}>
              <path d={tree.lines} className="tree-line" />
              <path d={tree.bonds} className="tree-bond" />
            </svg>
            {tree.cards.map(({ node: n, x, y }) => (
              <A
                key={n.id}
                to={`/insan/${n.slug}`}
                className={n.id === family.root ? 'tree-card kin-root' : 'tree-card'}
                style={{ left: x, top: y, width: CARD.w, height: CARD.h }}
              >
                <b lang="az">{n.name}</b>
                <span>{line(n)}</span>
                {mark(n) && <span className="tree-mark">{mark(n)}</span>}
              </A>
            ))}
          </div>
        </Scroll>
      </div>
      <div className="tree-list">{list(tree.roots)}</div>
      {family.hidden > 0 && <p className="fine">{t('families.hidden', { n: family.hidden })}</p>}
    </>
  );
}

export function FamilyList({ families }: { families: Api['FamilyRef'][] }) {
  const { t } = useSite();
  const { note, mark } = listFacts(families);
  return (
    <>
      {note}
      <ul className="cards">
        {families.map((f) => (
          <li key={f.slug}>
            <A className="card-title" to={`/nesil/${f.slug}`} lang="az">
              {f.name}
            </A>
            <span className="soft">
              {[f.village, f.members ? t('families.members', { n: f.members }) : t('families.membersNone')]
                .filter(Boolean)
                .join('. ')}
            </span>
            {mark(f)}
          </li>
        ))}
      </ul>
    </>
  );
}

export const familiesPage = page<Api['FamilyRef'][]>('nesiller', {
  load: ({ get }) => get('/families'),
  head: (_, t) => ({ title: t('families.title'), description: t('families.text') }),
  View: ({ data }) => {
    const { t } = useSite();
    return (
      <Page>
        <h1 className="h1">{t('families.title')}</h1>
        <p className="lead">{t('families.text')}</p>
        <FamilyList families={data} />
        <p className="actions">
          <A className="button" to={submitPath('family')}>
            {t('families.add')}
          </A>
        </p>
        <p className="fine">{t('families.note')}</p>
      </Page>
    );
  },
});

export const familyPage = page<Family>('nesil/:slug', {
  load: ({ get, slug }) => get(`/families/${slug}`),
  head: (f, t) => ({
    title: f.name,
    description:
      excerpt(f.description) ||
      [
        f.founder && t('families.founder', { name: f.founder }),
        f.village && t('village.title', { name: f.village }),
      ]
        .filter(Boolean)
        .join('. '),
  }),
  View: ({ data: f }) => {
    const { t } = useSite();
    return (
      <div className="white">
        <Page>
          <Crumbs items={[{ label: t('families.title'), to: '/nesiller' }, { label: f.name }]} />
          <h1 className="h1" lang="az">
            {f.name}
          </h1>
          <Fact status={f.fact} explain />
          <FamilyPlace family={f} />
          {f.description && <RichText html={f.description} />}
          {f.nodes.length ? <FamilyTree family={f} /> : <Empty>{t('families.empty')}</Empty>}
          <KinFacts kin={f.kin} />
          <p className="actions">
            <A className="button" to={submitPath('family', f.village)}>
              {t('families.add')}
            </A>
          </p>
          <Sources list={f.sources} />
          <p className="fine">{t('families.note')}</p>
        </Page>
      </div>
    );
  },
});
