import type { Api } from '../api';
import { excerpt } from '../head';
import { page } from '../page';
import { useSite } from '../site';
import { Crumbs, listFacts, Page, rayonLine, RichText, Sources } from '../ui';
import { VillageWall } from './home';

export const rayonPage = page<Api['Rayon']>('rayon/:slug', {
  hero: 'rayon',
  load: ({ get, slug }) => get(`/rayons/${slug}`),
  head: (r, t) => ({
    title: t('rayon.title', { name: r.name }),
    description: excerpt(r.description) || rayonLine(t, r, r.villages.length),
  }),
  View: ({ data }) => {
    const { t } = useSite();
    const { note, mark } = listFacts(data.villages);
    return (
      <Page>
        <Crumbs
          items={[{ label: t('rayon.all'), to: '/' }, { label: t('rayon.title', { name: data.name }) }]}
        />
        <h2 className="h1">{t('rayon.villages')}</h2>
        <p className="lead">{rayonLine(t, data, data.villages.length)}</p>
        {note}
        {data.description && <RichText html={data.description} />}
        <div className="block">
          <VillageWall villages={data.villages} mark={mark} />
        </div>
        <p className="fine">{t('villages.note')}</p>
        <Sources list={data.sources} />
      </Page>
    );
  },
});
