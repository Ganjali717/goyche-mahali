import {
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { useSearchParams } from 'react-router';
import { Backdrop } from '../backdrop';
import { TEXTS, type TextKey } from '../../shared/i18n';
import type { Api } from '../api';
import { page } from '../page';
import { useSite } from '../site';
import { Page } from '../ui';
import { ArticleList } from './culture';

const KINDS = ['memory', 'photo', 'document', 'person', 'family'] as const;
const MAX_FILE = 25 * 1024 * 1024;
const DRAFT = 'xatire';

type Errors = Record<string, string>;

/** Черновик переживает и ошибку, и случайно закрытую вкладку. */
const draft = {
  read: () => {
    try {
      return sessionStorage.getItem(DRAFT) ?? '';
    } catch {
      return '';
    }
  },
  write: (s: string) => {
    try {
      if (s) sessionStorage.setItem(DRAFT, s);
      else sessionStorage.removeItem(DRAFT);
    } catch {
      /* хранилище закрыто настройками браузера: текст остаётся в поле */
    }
  },
};

function check(form: FormData): Errors {
  const errors: Errors = {};
  const file = form.get('file') as File;
  if (!String(form.get('body')).trim() && !file.size) errors.body = 'body';
  if (file.size > MAX_FILE) errors.file = 'too_large';
  if (!form.get('consent')) errors.consent = 'consent';
  return errors;
}

/** Ответ сервера → ошибки полей и общая строка. */
async function send(form: FormData): Promise<{ errors: Errors; failed?: string }> {
  let res: Response;
  try {
    res = await fetch('/api/v1/submissions', { method: 'POST', body: form });
  } catch {
    return { errors: {}, failed: 'failed' };
  }
  if (res.ok) return { errors: {} };
  if (res.status === 413) return { errors: { file: 'too_large' }, failed: 'invalid' };
  if (res.status === 429) return { errors: {}, failed: 'rate_limited' };
  const body = (await res.json().catch(() => null)) as Api['ErrorBody'] | null;
  const fields = body?.error.fields;
  return fields ? { errors: fields, failed: 'invalid' } : { errors: {}, failed: 'failed' };
}

export function SubmitForm({ full = false }: { full?: boolean }) {
  const { t, lang, site } = useSite();
  const [params] = useSearchParams();
  const form = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<'writing' | 'sending' | 'sent'>('writing');
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState('');
  const [body, setBody] = useState('');
  const [round, setRound] = useState(0);
  const Title = full ? 'h1' : 'h2';

  useEffect(() => setBody(draft.read()), []);
  useEffect(() => {
    if (failed) form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus();
  }, [failed, errors]);

  const submit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state === 'sending') return;
    const data = new FormData(e.currentTarget);
    const wrong = check(data);
    if (Object.keys(wrong).length) {
      setErrors(wrong);
      setFailed('invalid');
      return;
    }
    setState('sending');
    setFailed('');
    const answer = await send(data);
    setErrors(answer.errors);
    if (answer.failed) {
      setFailed(answer.failed);
      setRound((n) => n + 1); // проверка «не робот» одноразовая
      setState('writing');
      return;
    }
    draft.write('');
    setBody('');
    setState('sent');
  };

  /** Код ошибки → текст. Незнакомый код не прячем, говорим «проверьте поле». */
  const errorText = (field: string) => {
    const code = errors[field];
    if (!code) return undefined;
    const known = [`form.error.${code}`, `form.error.${field}`].find((k) => k in TEXTS.az);
    return t((known ?? 'form.error.field') as TextKey);
  };
  /** Подсказка и ошибка связаны с полем для скринридера. */
  const input = (field: string, hint = false) => ({
    id: `f-${field}`,
    name: field,
    'aria-invalid': errors[field] ? true : undefined,
    'aria-describedby':
      [hint && `h-${field}`, errors[field] && `e-${field}`].filter(Boolean).join(' ') || undefined,
  });

  const kind = KINDS.find((k) => k === params.get('nov')) ?? 'memory';
  return (
    <section id="xatire" className="meadow">
      <Backdrop view="meadow" />
      <Page className="meadow-in">
        <div className="form-card">
          <Title>{t('form.title')}</Title>
          {state === 'sent' ? (
            <div role="status">
              <p className="lead">{t('form.sent')}</p>
              <button type="button" className="button" onClick={() => setState('writing')}>
                {t('form.again')}
              </button>
            </div>
          ) : (
            <>
              <p>{t('form.text')}</p>
              <form ref={form} className="form" onSubmit={(e) => void submit(e)} noValidate>
                <input type="hidden" name="lang" value={lang} />
                <Field id="kind" label={t('form.kind')}>
                  <select {...input('kind')} defaultValue={kind}>
                    {KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`form.kind.${k}`)}
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="pair">
                  <Field id="name" label={t('form.name')} error={errorText('name')}>
                    <input {...input('name')} autoComplete="name" maxLength={200} />
                  </Field>
                  <Field id="village" label={t('form.village')} error={errorText('village')}>
                    <input {...input('village')} defaultValue={params.get('kend') ?? ''} maxLength={200} />
                  </Field>
                </div>
                <Field
                  id="contact"
                  label={t('form.contact')}
                  hint={t('form.contact.hint')}
                  error={errorText('contact')}
                >
                  <input {...input('contact', true)} autoComplete="email" maxLength={200} />
                </Field>
                <Field id="body" label={t('form.body')} error={errorText('body')}>
                  <textarea
                    {...input('body')}
                    rows={full ? 8 : 4}
                    value={body}
                    onChange={(e) => {
                      setBody(e.target.value);
                      draft.write(e.target.value);
                    }}
                  />
                </Field>
                <Field id="file" label={t('form.file')} hint={t('form.file.hint')} error={errorText('file')}>
                  <FilePicker {...input('file', true)} />
                </Field>
                <div className="consent">
                  <label>
                    <input {...input('consent')} type="checkbox" value="true" required />
                    <span>{t('form.consent')}</span>
                  </label>
                  <FieldError id="consent" text={errorText('consent')} />
                </div>
                {/* ловушка: человек это поле не видит, робот заполняет */}
                <div className="trap" aria-hidden="true">
                  <label htmlFor="f-website">{t('form.trap')}</label>
                  <input id="f-website" name="website" tabIndex={-1} autoComplete="off" />
                </div>
                {site.turnstile_site_key && (
                  <Captcha key={round} siteKey={site.turnstile_site_key} lang={lang} />
                )}
                <p role="alert" className="form-failed">
                  {failed && t(`form.error.${failed}` as TextKey)}
                </p>
                <button type="submit" className="button button-big" aria-disabled={state === 'sending'}>
                  {state === 'sending' ? t('form.sending') : t('form.send')}
                </button>
              </form>
            </>
          )}
        </div>
      </Page>
    </section>
  );
}

/** Стандартная кнопка выбора файла подписана языком браузера, а не сайта, и мелкая. */
function FilePicker(props: InputHTMLAttributes<HTMLInputElement>) {
  const { t } = useSite();
  const [name, setName] = useState('');
  return (
    <div className="file">
      <input
        {...props}
        type="file"
        className="file-input"
        onChange={(e) => setName(e.target.files?.[0]?.name ?? '')}
      />
      <label htmlFor={props.id} className="chip">
        {t('form.file.choose')}
      </label>
      <span role="status">{name || t('form.file.none')}</span>
    </div>
  );
}

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={`e-${id}`} className="field-error">
      {text}
    </p>
  ) : null;
}

function Field(p: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={`f-${p.id}`}>{p.label}</label>
      {p.children}
      {p.hint && (
        <p id={`h-${p.id}`} className="hint">
          {p.hint}
        </p>
      )}
      <FieldError id={p.id} text={p.error} />
    </div>
  );
}

interface Turnstile {
  render(el: HTMLElement, o: { sitekey: string; language: string }): string;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let script: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  script ??= new Promise((done, fail) => {
    const el = document.createElement('script');
    el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    el.async = true;
    el.onload = () => done();
    el.onerror = () => {
      script = null;
      fail(new Error('Turnstile не загрузился'));
    };
    document.head.append(el);
  });
  return script;
}

/** Виджет сам кладёт в форму поле cf-turnstile-response. Скрипт грузим, когда форма рядом с экраном. */
function Captcha({ siteKey, lang }: { siteKey: string; lang: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined;
    let gone = false;
    const show = () =>
      loadTurnstile()
        .then(() => {
          if (!gone) id = window.turnstile?.render(box.current!, { sitekey: siteKey, language: lang });
        })
        .catch((e: unknown) => console.warn(e));
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        void show();
      },
      { rootMargin: '600px' },
    );
    near.observe(box.current!);
    return () => {
      gone = true;
      near.disconnect();
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey, lang]);
  return <div ref={box} />;
}

export const submitPage = page<Api['ArticleRef'][]>('xatire', {
  load: ({ get }) => get('/articles', { section: 'memory' }),
  head: (_, t) => ({ title: t('form.title'), description: t('form.text') }),
  View: ({ data }) => {
    const { t } = useSite();
    return (
      <>
        <SubmitForm full />
        {data.length > 0 && (
          <Page>
            <h2 className="h1">{t('section.memory')}</h2>
            <ArticleList articles={data} />
          </Page>
        )}
      </>
    );
  },
});
