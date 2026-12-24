import { LANGS, useI18n } from '../i18n';

export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="langs" role="group" aria-label={t('lang')}>
      {LANGS.map((x) => (
        <button
          key={x.id}
          type="button"
          lang={x.id}
          aria-pressed={x.id === lang}
          onClick={() => setLang(x.id)}
        >
          {x.name}
        </button>
      ))}
    </div>
  );
}
