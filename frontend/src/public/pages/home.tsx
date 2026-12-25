import { Backdrop } from '../backdrop';
import type { Api } from '../api';
import { page } from '../page';
import { useSite } from '../site';
import { A, listFacts, Page, rayonLine } from '../ui';
import { CultureLinks } from './culture';
import { FamilyPicker } from './families';
import { Events } from './history';
import { PeopleHome } from './people';
import { SubmitForm } from './submit';

interface Home {
  people: Api['PersonRef'][];
  families: Api['FamilyRef'][];
  family: Api['Family'] | null;
  events: Api['Event'][];
}

export const homePage = page<Home>(undefined, {
  hero: 'home',
  load: async ({ get }) => {
    const [people, families, history] = await Promise.all([
      get<Api['PersonRef'][]>('/people'),
      get<Api['FamilyRef'][]>('/families'),
      get<Api['History']>('/history'),
    ]);
    const shown = families.filter((f) => f.members > 0);
    const first = shown[0] && (await get<Api['Family']>(`/families/${shown[0].slug}`));
    return {
      people,
      families: shown,
      family: first ?? null,
      events: history.events.filter((e) => e.featured),
    };
  },
  head: (_, t) => ({ title: t('site.name') }),
  View: ({ data }) => (
    <>
      <Villages />
      <Lake />
      <PeopleHome people={data.people} />
      {data.family && <FamilyPicker families={data.families} first={data.family} />}
      <Events events={data.events} />
      <CultureLinks />
      <SubmitForm />
    </>
  ),
});

function Villages() {
  const { t, site } = useSite();
  const { note, mark } = listFacts(site.villages);
  return (
    <section id="kendler">
      <Page>
        <h2 className="h1">{t('villages.title')}</h2>
        <p className="lead">{t('villages.text', { rayons: site.rayons.length, n: site.villages.length })}</p>
        {note}
        <div className="rayons">
          {site.rayons.map((r) => {
            const villages = site.villages.filter((v) => v.rayon === r.slug);
            return (
              <div className="rayon" key={r.slug}>
                <div className="rayon-side">
                  <h3 className="h2" lang="az">
                    {r.name}
                  </h3>
                  <p className="soft">{rayonLine(t, r, villages.length)}</p>
                  <A
                    className="chip"
                    to={`/rayon/${r.slug}`}
                    aria-label={`${t('villages.fromAbove')}: ${r.name}`}
                  >
                    {t('villages.fromAbove')}
                  </A>
                </div>
                <VillageWall villages={villages} mark={mark} />
              </div>
            );
          })}
        </div>
        <p className="fine">{t('villages.note')}</p>
      </Page>
    </section>
  );
}

export function VillageWall({
  villages,
  mark,
}: {
  villages: Api['VillageRef'][];
  mark: ReturnType<typeof listFacts>['mark'];
}) {
  return (
    <ul className="wall" lang="az">
      {villages.map((v) => (
        <li key={v.slug}>
          <A to={`/kend/${v.slug}`}>{v.name}</A> {mark(v)}
        </li>
      ))}
    </ul>
  );
}

function Lake() {
  const { t } = useSite();
  return (
    <section id="gol" className="lake">
      <Backdrop view="gol" />
      <div className="lake-shade">
        <Page className="lake-in">
          <h2>{t('lake.title')}</h2>
          <div>
            <p className="lead">{t('lake.text')}</p>
            <p className="fine">
              {t('lake.source')}
              <br />
              {t('lake.photo')}{' '}
              <a href="https://commons.wikimedia.org/wiki/File:Sevan_Lake_08.jpg">AKB7, Wikimedia Commons</a>,{' '}
              <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, {t('lake.cropped')}.
            </p>
          </div>
        </Page>
      </div>
    </section>
  );
}
