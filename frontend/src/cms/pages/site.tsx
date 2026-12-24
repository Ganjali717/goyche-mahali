import { ArrowDown, ArrowUp, ExternalLink, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, infoOf, type ErrorInfo, type ListItem, type MenuRow, type Schemas } from '../api';
import { errorText, useI18n } from '../i18n';
import { badColors, THEME, type Theme } from '../lib/contrast';
import { same } from '../lib/form';
import { day } from '../lib/format';
import { Async, Btn, Confirm, Note, Page, useLoad, useWhen } from '../ui/base';
import { DataTable } from '../ui/DataTable';
import { Check, Field, TextField } from '../ui/Field';
import { useToast } from '../ui/toast';
import { LeaveGuard } from '../ui/work';

/** Форма настроек: одно сохранение, ошибки по полям, предупреждение при уходе. */
function useForm<T>(initial: T, send: (v: T) => Promise<unknown>) {
  const { t } = useI18n();
  const { say, fail } = useToast();
  const [value, setValue] = useState(initial);
  const [base, setBase] = useState(initial);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = !same(value, base);
  const guard = useRef(dirty);
  useEffect(() => {
    guard.current = dirty;
  }, [dirty]);
  const isDirty = useCallback(() => guard.current, []);
  const save = async (v = value): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await send(v);
      setValue(v);
      setBase(v);
      guard.current = false;
      say(t('done.savedLive'));
      return true;
    } catch (e) {
      if (infoOf(e).fields) setError(infoOf(e));
      else fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const bar = (
    <>
      <div className="savebar">
        <Btn kind="main" icon={Save} busy={busy} disabled={!dirty} onClick={() => void save()}>
          {t('saveLive')}
        </Btn>
        <p className="saving" role="status">
          {t(dirty ? 'unsaved' : 'allSaved')}
        </p>
      </div>
      <LeaveGuard dirty={isDirty} onSave={() => save()} />
    </>
  );
  return { value, setValue, error, save, bar };
}

/** Версии меню, цветов или контактов: вернуть прежние и не затереть чужую правку. */
function useVersions(name: 'menu' | 'theme' | 'contact') {
  const list = useLoad(`site-history:${name}`, () =>
    api.get<Schemas['CmsRevision'][]>(`/site-history/${name}`),
  );
  const base = list.data ? `?version=${list.data[0]?.version ?? 0}` : '';
  const { reload } = list;
  const put = async (path: string, body: object) => {
    await api.put(path + base, body);
    reload();
  };
  return { list: list.data ?? [], put };
}

function Versions({
  list,
  onRestore,
}: {
  list: Schemas['CmsRevision'][];
  onRestore: (old: unknown) => void;
}) {
  const { t } = useI18n();
  const when = useWhen();
  const [asked, setAsked] = useState<Schemas['CmsRevision'] | null>(null);
  if (list.length < 2) return null;
  return (
    <details>
      <summary>{t('tab.history')}</summary>
      <ol className="menu-list">
        {list.map((v, i) => (
          <li key={v.id} className="box version-head">
            <p>
              <strong>№ {v.version}</strong> {i === 0 && <span className="tag">{t('history.now')}</span>}
              <br />
              <small>{v.version === 1 ? t('history.first') : `${when(v.created_at)}, ${v.user_name}`}</small>
            </p>
            {i > 0 && (
              <Btn
                icon={RotateCcw}
                aria-label={`${t('history.restore')}: № ${v.version}`}
                onClick={() => setAsked(v)}
              >
                {t('history.restore')}
              </Btn>
            )}
          </li>
        ))}
      </ol>
      {asked && (
        <Confirm
          title={t('restore.title', { n: asked.version })}
          text={<p>{t('restore.site')}</p>}
          yes={t('history.restore')}
          onClose={() => setAsked(null)}
          onYes={() => {
            setAsked(null);
            onRestore(asked.snapshot);
          }}
        />
      )}
    </details>
  );
}

function Problem({ error }: { error: ErrorInfo | null }) {
  const i18n = useI18n();
  if (!error) return null;
  return (
    <Note kind="bad" live>
      <p>{errorText(i18n, error)}</p>
      {error.fields?._ && <p>{i18n.err(error.fields._, { n: 40 })}</p>}
    </Note>
  );
}

type Item = MenuRow & { key: number };
let nextKey = 1;

/** Готовые разделы сайта: адрес не нужно помнить наизусть. */
const SECTIONS: [string, string, string, string][] = [
  ['/', 'Ana səhifə', 'Главная', 'Home'],
  ['/#kendler', 'Rayonlar və kəndlər', 'Районы и сёла', 'Districts and villages'],
  ['/insanlar', 'İnsanlar', 'Люди', 'People'],
  ['/nesiller', 'Nəsillər', 'Роды', 'Families'],
  ['/tarix', 'Tarix', 'История', 'History'],
  ['/medeniyyet', 'Mədəniyyət', 'Культура', 'Culture'],
  ['/mediateka', 'Mediateka', 'Медиатека', 'Media library'],
  ['/xatire', 'Xatirələr', 'Воспоминания', 'Memories'],
];

export function MenuPage() {
  const { t } = useI18n();
  const loaded = useLoad('menu', async () => {
    const [menu, pages] = await Promise.all([
      api.get<Schemas['MenuBody']>('/menu'),
      api.get<Schemas['ListOut']>('/content/page?status=published&per=200'),
    ]);
    return { items: menu.items.map((m): Item => ({ ...m, key: nextKey++ })), pages: pages.items };
  });
  return (
    <Page title={t('nav.menu')}>
      <p>{t('menu.text')}</p>
      <Async of={loaded}>{(d) => <MenuEditor {...d} />}</Async>
    </Page>
  );
}

const bare = (m: Item): MenuRow => {
  const { place, label_az, label_ru, label_en, href, visible } = m;
  return { place, label_az, label_ru, label_en, href, visible };
};
const ofPlace = (list: Item[], place: string) => list.filter((m) => m.place === place);

function MenuEditor({ items, pages }: { items: Item[]; pages: ListItem[] }) {
  const { t } = useI18n();
  const versions = useVersions('menu');
  const form = useForm(items, (list) => versions.put('/menu', { items: ordered(list).map(bare) }));
  const list = form.value;
  const targets = [
    ...SECTIONS,
    ...pages.map((p): [string, string, string, string] => [`/${String(p.data.slug)}`, p.title, '', '']),
  ];
  return (
    <>
      <Problem error={form.error} />
      {['header', 'footer'].map((place) => {
        const here = ofPlace(list, place);
        const put = (next: Item[]) => form.setValue([...list.filter((m) => m.place !== place), ...next]);
        const move = (i: number, to: number) => {
          const next = [...here];
          next.splice(to, 0, ...next.splice(i, 1));
          put(next);
        };
        return (
          <section key={place} className="stack-wide">
            <h2>{t(place === 'header' ? 'menu.header' : 'menu.footer')}</h2>
            {!here.length && <p>{t('menu.empty')}</p>}
            <ol className="menu-list">
              {here.map((m, i) => (
                <MenuItem
                  key={m.key}
                  item={m}
                  targets={targets}
                  errors={errorsOf(form.error, ordered(list).indexOf(m))}
                  onChange={(set) => put(here.map((x) => (x.key === m.key ? { ...x, ...set } : x)))}
                  onUp={i > 0 ? () => move(i, i - 1) : undefined}
                  onDown={i < here.length - 1 ? () => move(i, i + 1) : undefined}
                  onRemove={() => put(here.filter((x) => x.key !== m.key))}
                />
              ))}
            </ol>
            <Btn
              icon={Plus}
              onClick={() =>
                put([
                  ...here,
                  {
                    key: nextKey++,
                    place,
                    label_az: '',
                    label_ru: '',
                    label_en: '',
                    href: '',
                    visible: true,
                  },
                ])
              }
            >
              {t('menu.add')}
            </Btn>
          </section>
        );
      })}
      <Versions
        list={versions.list}
        onRestore={(old) => void form.save((old as MenuRow[]).map((m) => ({ ...m, key: nextKey++ })))}
      />
      {form.bar}
    </>
  );
}

/** Порядок, в котором меню уходит на сервер: по нему же сервер нумерует ошибки. */
const ordered = (list: Item[]) => [...ofPlace(list, 'header'), ...ofPlace(list, 'footer')];

function errorsOf(error: ErrorInfo | null, index: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, code] of Object.entries(error?.fields ?? {}))
    if (key.startsWith(`${index}.`)) out[key.slice(key.indexOf('.') + 1)] = code;
  return out;
}

function MenuItem(props: {
  item: Item;
  targets: [string, string, string, string][];
  errors: Record<string, string>;
  onChange: (set: Partial<Item>) => void;
  onUp?: () => void;
  onDown?: () => void;
  onRemove: () => void;
}) {
  const { item: m, targets, errors, onChange } = props;
  const { t, err } = useI18n();
  const [open, setOpen] = useState(!m.href);
  const known = targets.some(([href]) => href === m.href);
  const name = m.label_az || t('menu.new');
  const wrong = Object.keys(errors).length > 0;
  return (
    <li className={m.visible ? 'box' : 'box off'}>
      <div className="version-head">
        <p>
          <strong>{name}</strong> {!m.visible && <span className="tag">{t('menu.hidden')}</span>}
          <br />
          <small>{m.href}</small>
        </p>
        <div className="row">
          <Btn
            icon={ArrowUp}
            disabled={!props.onUp}
            aria-label={`${t('menu.up')}: ${name}`}
            onClick={props.onUp}
          >
            {t('menu.up')}
          </Btn>
          <Btn
            icon={ArrowDown}
            disabled={!props.onDown}
            aria-label={`${t('menu.down')}: ${name}`}
            onClick={props.onDown}
          >
            {t('menu.down')}
          </Btn>
          <Btn
            aria-expanded={open || wrong}
            aria-label={`${t('change')}: ${name}`}
            onClick={() => setOpen(!open)}
          >
            {t('change')}
          </Btn>
        </div>
      </div>
      {(open || wrong) && (
        <div className="stack-wide">
          <Field label={t('menu.where')}>
            {(p) => (
              <select
                {...p}
                value={known ? m.href : 'other'}
                onChange={(e) => {
                  const to = targets.find(([href]) => href === e.target.value);
                  if (!to) return onChange({ href: '' });
                  const [href, az, ru, en] = to;
                  // готовая подпись только в пустые поля: написанное редактором не трогаем
                  onChange({
                    href,
                    label_az: m.label_az || az,
                    label_ru: m.label_ru || ru,
                    label_en: m.label_en || en,
                  });
                }}
              >
                <option value="other">{t('menu.other')}</option>
                {targets.map(([href, az]) => (
                  <option key={href} value={href}>
                    {az}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {!known && (
            <TextField
              label={t('rich.linkUrl')}
              help={t('menu.hrefHelp')}
              error={errors.href && err(errors.href)}
              value={m.href}
              onChange={(href) => onChange({ href: href.trim() })}
            />
          )}
          <div className="pair">
            <TextField
              label="Azərbaycanca"
              maxLength={100}
              error={errors.label_az && err(errors.label_az, { n: 100 })}
              value={m.label_az}
              onChange={(label_az) => onChange({ label_az })}
            />
            <TextField
              label="Русский"
              maxLength={100}
              value={m.label_ru}
              onChange={(label_ru) => onChange({ label_ru })}
            />
            <TextField
              label="English"
              maxLength={100}
              value={m.label_en}
              onChange={(label_en) => onChange({ label_en })}
            />
          </div>
          <p className="help">{t('menu.langHelp')}</p>
          <div className="row">
            <Check
              label={t('menu.visible')}
              checked={m.visible}
              onChange={(visible) => onChange({ visible })}
            />
            <Btn kind="quiet" icon={Trash2} onClick={props.onRemove}>
              {t('menu.remove')}
            </Btn>
          </div>
        </div>
      )}
    </li>
  );
}

type Settings = { theme: Partial<Theme>; contact: Record<string, string> };
const loadSettings = () => api.get<Settings>('/settings');

export function ThemePage() {
  const { t } = useI18n();
  const loaded = useLoad('theme', loadSettings);
  return (
    <Page title={t('nav.theme')}>
      <p>{t('theme.text')}</p>
      <Async of={loaded}>{(s) => <ThemeEditor first={{ ...THEME, ...s.theme }} />}</Async>
    </Page>
  );
}

const COLORS = Object.keys(THEME) as (keyof Theme)[];
/** Стандартные цвета не записываем: если их поменяют в коде, сайт подхватит новые. */
const own = (theme: Theme) =>
  Object.fromEntries(COLORS.filter((c) => theme[c] !== THEME[c]).map((c) => [c, theme[c]]));

function ThemeEditor({ first }: { first: Theme }) {
  const { t, err } = useI18n();
  const versions = useVersions('theme');
  const form = useForm(first, (theme) => versions.put('/settings/theme', own(theme)));
  const [asking, setAsking] = useState(false);
  const theme = form.value;
  const valid = COLORS.every((c) => /^#[0-9a-f]{6}$/i.test(theme[c]));
  const bad = valid ? badColors(theme) : [];
  return (
    <>
      <Problem error={form.error} />
      <div className="theme">
        <div className="stack-wide">
          {COLORS.map((c) => {
            const code = bad.includes(c) ? 'low_contrast' : form.error?.fields?.[c];
            return (
              <Field key={c} label={t(`theme.${c}`)} help={t(`theme.${c}Help`)} error={code && err(code)}>
                {(p) => (
                  <div className="row tight">
                    <input
                      type="color"
                      aria-label={`${t(`theme.${c}`)}: ${t('theme.pick')}`}
                      value={/^#[0-9a-f]{6}$/i.test(theme[c]) ? theme[c] : '#000000'}
                      onChange={(e) => form.setValue({ ...theme, [c]: e.target.value })}
                    />
                    <input
                      {...p}
                      className="short"
                      spellCheck={false}
                      value={theme[c]}
                      onChange={(e) => form.setValue({ ...theme, [c]: e.target.value.trim().toLowerCase() })}
                    />
                  </div>
                )}
              </Field>
            );
          })}
        </div>
        <figure className="sample" style={{ background: theme.paper, color: theme.ink }}>
          <figcaption>{t('theme.sample')}</figcaption>
          <h2>Göyçə mahalı</h2>
          <p>{t('theme.sampleText')}</p>
          <p>
            <span style={{ color: theme.lake, textDecoration: 'underline' }}>{t('theme.sampleLink')}</span>
          </p>
          <p>
            <span className="sample-btn" style={{ background: theme.action }}>
              {t('theme.sampleButton')}
            </span>
          </p>
          <p>
            <span className="sample-tag" style={{ background: theme.status }}>
              {t('fact.yoxlanilir')}
            </span>
          </p>
        </figure>
      </div>
      <Btn icon={RotateCcw} disabled={!Object.keys(own(theme)).length} onClick={() => setAsking(true)}>
        {t('theme.reset')}
      </Btn>
      {asking && (
        <Confirm
          title={t('theme.reset')}
          text={<p>{t('theme.resetText')}</p>}
          yes={t('theme.reset')}
          onClose={() => setAsking(false)}
          onYes={() => {
            setAsking(false);
            void form.save({ ...THEME });
          }}
        />
      )}
      <Versions
        list={versions.list}
        onRestore={(old) => void form.save({ ...THEME, ...(old as Partial<Theme>) })}
      />
      {form.bar}
    </>
  );
}

export function ContactsPage() {
  const { t } = useI18n();
  const loaded = useLoad('contact', loadSettings);
  return (
    <Page title={t('nav.contacts')}>
      <p>{t('contact.text')}</p>
      <Async of={loaded}>
        {(s) => <ContactsEditor first={{ email: '', phone: '', address: '', ...s.contact }} />}
      </Async>
    </Page>
  );
}

function ContactsEditor({ first }: { first: Record<'email' | 'phone' | 'address', string> }) {
  const { t, err } = useI18n();
  const versions = useVersions('contact');
  const form = useForm(first, (v) => versions.put('/settings/contact', v));
  return (
    <>
      <Problem error={form.error} />
      <div className="stack-wide narrow">
        {(['email', 'phone', 'address'] as const).map((k) => (
          <TextField
            key={k}
            label={t(k === 'email' ? 'login.email' : k === 'phone' ? 'contact.phone' : 'contact.address')}
            maxLength={150}
            error={form.error?.fields?.[k] && err(form.error.fields[k], { n: 150 })}
            value={form.value[k]}
            onChange={(v) => form.setValue({ ...form.value, [k]: v })}
          />
        ))}
      </div>
      <Versions
        list={versions.list}
        onRestore={(old) =>
          void form.save({ email: '', phone: '', address: '', ...(old as Record<string, string>) })
        }
      />
      {form.bar}
    </>
  );
}

type Redirect = Schemas['CmsRedirect'];

export function RedirectsPage() {
  const i18n = useI18n();
  const { t, err } = i18n;
  const { say, fail } = useToast();
  const loaded = useLoad('redirects', () => api.get<Redirect[]>('/redirects'));
  const [form, setForm] = useState({ from_path: '', to_path: '', permanent: true });
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Redirect | null>(null);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/redirects', form);
      setForm({ from_path: '', to_path: '', permanent: true });
      say(t('done.savedLive'));
      loaded.reload();
    } catch (x) {
      if (infoOf(x).fields) setError(infoOf(x));
      else fail(x);
    } finally {
      setBusy(false);
    }
  };
  const field = (name: string) => error?.fields?.[name] && err(error.fields[name]);
  return (
    <Page title={t('nav.redirects')}>
      <p>{t('redirect.text')}</p>
      <form className="box narrow" noValidate onSubmit={(e) => void add(e)}>
        <h2>{t('redirect.new')}</h2>
        <TextField
          label={t('redirect.from')}
          help={t('redirect.fromHelp')}
          error={field('from_path')}
          value={form.from_path}
          onChange={(from_path) => setForm({ ...form, from_path })}
        />
        <TextField
          label={t('redirect.to')}
          help={t('redirect.toHelp')}
          error={field('to_path')}
          value={form.to_path}
          onChange={(to_path) => setForm({ ...form, to_path })}
        />
        <Check
          label={t('redirect.forever')}
          checked={form.permanent}
          onChange={(permanent) => setForm({ ...form, permanent })}
        />
        <Btn type="submit" kind="main" icon={Plus} busy={busy}>
          {t('add')}
        </Btn>
      </form>
      <Async of={loaded}>
        {(list) =>
          list.length ? (
            <DataTable
              caption={t('nav.redirects')}
              rows={list}
              columns={[
                { key: 'from', label: t('redirect.from'), view: (r) => <strong>{r.from_path}</strong> },
                {
                  key: 'to',
                  label: t('redirect.to'),
                  view: (r) => (
                    <a href={r.to_path} target="_blank" rel="noreferrer">
                      {r.to_path} <ExternalLink aria-hidden />
                    </a>
                  ),
                },
                { key: 'at', label: t('redirect.at'), view: (r) => day(r.created_at) },
                {
                  key: 'drop',
                  label: t('clear'),
                  view: (r) => (
                    <Btn
                      icon={Trash2}
                      aria-label={`${t('clear')}: ${r.from_path}`}
                      onClick={() => setAsking(r)}
                    >
                      {t('clear')}
                    </Btn>
                  ),
                },
              ]}
            />
          ) : (
            <Note>{t('redirect.none')}</Note>
          )
        }
      </Async>
      {asking && (
        <Confirm
          title={t('redirect.dropTitle')}
          text={<p>{t('redirect.dropText', { from: asking.from_path })}</p>}
          yes={t('clear')}
          onClose={() => setAsking(null)}
          onYes={() => {
            const r = asking;
            setAsking(null);
            api.del(`/redirects/${r.id}`).then(() => {
              loaded.reload();
              say(t('redirect.dropped'), {
                label: t('undo'),
                run: () =>
                  void api
                    .post('/redirects', {
                      from_path: r.from_path,
                      to_path: r.to_path,
                      permanent: r.permanent,
                    })
                    .then(loaded.reload, fail),
              });
            }, fail);
          }}
        />
      )}
    </Page>
  );
}
