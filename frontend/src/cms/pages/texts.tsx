import { Pencil, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { TEXTS, type TextKey } from '../../shared/i18n';
import { norm } from '../../shared/norm';
import { api, infoOf, type ErrorInfo, type Schemas } from '../api';
import { useI18n, type Lang } from '../i18n';
import { lostHoles } from '../lib/translate';
import { Async, Btn, Dialog, Note, Page, useLoad } from '../ui/base';
import { Check, Field } from '../ui/Field';
import { useToast } from '../ui/toast';

const LANGS: [Lang, string][] = [
  ['az', 'Azərbaycanca'],
  ['ru', 'Русский'],
  ['en', 'English'],
];
const KEYS = Object.keys(TEXTS.az) as TextKey[];
const STEP = 40;

/** Надписи публичного сайта. Исходные лежат в словаре сайта, сервер хранит только изменённые. */
export function TextsPage() {
  const { t } = useI18n();
  const loaded = useLoad('texts', () => api.get<Schemas['CmsUiText'][]>('/texts'));
  const [q, setQ] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<TextKey | null>(null);
  const edited = useMemo(
    () => new Map((loaded.data ?? []).map((x) => [`${x.lang}:${x.key}`, x.value])),
    [loaded.data],
  );
  const text = (lang: Lang, key: TextKey) => edited.get(`${lang}:${key}`) || TEXTS[lang][key];
  const isMine = (key: TextKey) => LANGS.some(([lang]) => edited.has(`${lang}:${key}`));
  const want = norm(q);
  const found = KEYS.filter(
    (key) =>
      (!onlyMine || isMine(key)) &&
      (!want || LANGS.some(([lang]) => norm(`${text(lang, key)} ${TEXTS[lang][key]}`).includes(want))),
  );
  return (
    <Page title={t('nav.texts')}>
      <p>{t('texts.text')}</p>
      <Async of={loaded}>
        {() => (
          <>
            <search className="filters">
              <Field label={t('texts.search')} help={t('texts.searchHelp')}>
                {(p) => (
                  <input
                    {...p}
                    type="search"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setShown(STEP);
                    }}
                  />
                )}
              </Field>
              <Check label={t('texts.onlyMine')} checked={onlyMine} onChange={setOnlyMine} />
            </search>
            <p role="status">{t('found', { n: found.length })}</p>
            <ul className="texts">
              {found.slice(0, shown).map((key) => (
                <li key={key} className="box">
                  <div className="text-langs">
                    {LANGS.map(([lang, name]) => (
                      <p key={lang} lang={lang}>
                        <small>{name}</small> {text(lang, key)}
                      </p>
                    ))}
                  </div>
                  <div className="row">
                    <Btn
                      icon={Pencil}
                      aria-label={`${t('change')}: ${text('az', key)}`}
                      onClick={() => setOpen(key)}
                    >
                      {t('change')}
                    </Btn>
                    {isMine(key) && <span className="tag s-review">{t('texts.mine')}</span>}
                  </div>
                </li>
              ))}
            </ul>
            {!found.length && <Note>{t('list.empty')}</Note>}
            {found.length > shown && <Btn onClick={() => setShown(shown + STEP)}>{t('texts.more')}</Btn>}
          </>
        )}
      </Async>
      {open && (
        <EditText
          name={open}
          edited={edited}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            loaded.reload();
          }}
        />
      )}
    </Page>
  );
}

function EditText(props: {
  name: TextKey;
  edited: Map<string, string>;
  onDone: () => void;
  onClose: () => void;
}) {
  const { name, edited } = props;
  const { t, err } = useI18n();
  const { say, fail } = useToast();
  const first = Object.fromEntries(
    LANGS.map(([x]) => [x, edited.get(`${x}:${name}`) || TEXTS[x][name]]),
  ) as Record<Lang, string>;
  const [form, setForm] = useState(first);
  const [error, setError] = useState<{ lang: Lang; info: ErrorInfo } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    for (const [lang] of LANGS) {
      if (form[lang] === first[lang]) continue;
      const original = form[lang].trim() === TEXTS[lang][name];
      try {
        // исходный текст не записываем: пустое значение возвращает словарь
        await api.put('/texts', { key: name, lang, value: original ? '' : form[lang] });
      } catch (e) {
        if (infoOf(e).fields) setError({ lang, info: infoOf(e) });
        else fail(e);
        return setBusy(false);
      }
    }
    say(t('done.savedLive'));
    props.onDone();
  };
  return (
    <Dialog title={t('texts.edit')} onClose={props.onClose}>
      {LANGS.map(([lang, label]) => {
        const original = TEXTS[lang][name];
        const lost = lostHoles(original, form[lang]);
        return (
          <div key={lang} className="stack-wide">
            <Field
              label={label}
              error={
                error?.lang === lang ? err(Object.values(error.info.fields!)[0]!, { n: 4000 }) : undefined
              }
            >
              {(p) => (
                <textarea
                  {...p}
                  lang={lang}
                  rows={original.length > 80 ? 4 : 2}
                  value={form[lang]}
                  onChange={(e) => setForm({ ...form, [lang]: e.target.value })}
                />
              )}
            </Field>
            {lost.length > 0 && (
              <Note kind="warn" live>
                {t('texts.lost', { list: lost.map((x) => `{${x}}`).join(', ') })}
              </Note>
            )}
            {form[lang] !== original && (
              <div className="row">
                <p>
                  <small>{t('texts.original')}</small> {original}
                </p>
                <Btn
                  icon={RotateCcw}
                  aria-label={`${t('texts.reset')}: ${label}`}
                  onClick={() => setForm({ ...form, [lang]: original })}
                >
                  {t('texts.reset')}
                </Btn>
              </div>
            )}
          </div>
        );
      })}
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" busy={busy} onClick={() => void save()}>
          {t('saveLive')}
        </Btn>
      </div>
    </Dialog>
  );
}
