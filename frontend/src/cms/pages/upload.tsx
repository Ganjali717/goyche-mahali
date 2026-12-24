import { useI18n } from '../i18n';
import { useSession } from '../session';
import { Page } from '../ui/base';
import { Uploader } from '../ui/Uploader';
import { BackToList } from './editor';

export function UploadPage() {
  const { t } = useI18n();
  const { entity } = useSession();
  return (
    <Page title={t('up.title')} before={<BackToList entity={entity('media')!} />}>
      <p>{t('up.text')}</p>
      <Uploader />
    </Page>
  );
}
