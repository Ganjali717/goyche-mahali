import { Copy, Download, KeyRound, LogIn, Printer } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, infoOf, setSession, type ErrorInfo, type Schemas, type Session } from '../api';
import { errorText, useI18n } from '../i18n';
import { Btn, Loading, Note } from '../ui/base';
import { Check, PasswordField, TextField } from '../ui/Field';
import { LangSwitch } from '../ui/LangSwitch';

export function LoginScreen(props: { session: Session | null; onDone: (s: Session) => void }) {
  const { t } = useI18n();
  useEffect(() => {
    document.title = `${t('login.title')} · ${t('app')}`;
  }, [t]);
  return (
    <Alone>
      <LoginFlow {...props} />
    </Alone>
  );
}

/** Страницы без меню: вход и приглашение. */
export function Alone({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main className="alone">
      <p className="brand">{t('app')}</p>
      <div className="box">{children}</div>
      <LangSwitch />
    </main>
  );
}

interface FlowProps {
  session: Session | null;
  /** Повторный вход: войти может только тот же человек, иначе его форма ушла бы от чужого имени. */
  email?: string;
  onDone: (s: Session) => void;
}

export function LoginFlow({ session, email, onDone }: FlowProps) {
  const [step, setStep] = useState(session);
  const go = (s: Session) => {
    setSession(s);
    if (s.stage === 'full') onDone(s);
    else setStep(s);
  };
  const back = () => {
    void api.post('/auth/logout').catch(() => undefined);
    setSession(null);
    setStep(null);
  };
  if (step?.stage === 'code') return <CodeStep onNext={go} onBack={back} />;
  if (step?.stage === 'enroll') return <EnrollStep onDone={onDone} onBack={back} />;
  return <PasswordStep email={email} onNext={go} />;
}

/** Отправка формы: ошибка на экране, кнопка ждёт ответа. */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const run = async (e: FormEvent, f: () => Promise<void>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (x) {
      setError(infoOf(x));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function PasswordStep({ email: fixed, onNext }: { email?: string; onNext: (s: Session) => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const [email, setEmail] = useState(fixed ?? '');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useSubmit();
  return (
    <form
      className="stack"
      onSubmit={(e) =>
        run(e, async () => onNext(await api.post<Session>('/auth/login', { email, password })))
      }
    >
      {!fixed && <h1>{t('login.title')}</h1>}
      <TextField
        label={t('login.email')}
        type="email"
        autoComplete="username"
        required
        value={email}
        readOnly={!!fixed}
        onChange={setEmail}
      />
      <PasswordField
        label={t('login.password')}
        autoComplete="current-password"
        required
        value={password}
        onChange={setPassword}
      />
      {error && (
        <Note kind="bad" live>
          {errorText(i18n, error)}
        </Note>
      )}
      <Btn type="submit" kind="main" icon={LogIn} busy={busy}>
        {t('login.next')}
      </Btn>
      <p className="help">{t('login.forgot')}</p>
    </form>
  );
}

function CodeStep({ onNext, onBack }: { onNext: (s: Session) => void; onBack: () => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const [code, setCode] = useState('');
  const [spare, setSpare] = useState(false);
  const { busy, error, run } = useSubmit();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('input')?.focus(), [spare]);
  return (
    <form
      ref={form}
      className="stack"
      onSubmit={(e) =>
        run(e, async () => onNext(await api.post<Session>('/auth/code', { code: code.trim() })))
      }
    >
      <h1>{t(spare ? 'code.spareTitle' : 'code.title')}</h1>
      <p>{t(spare ? 'code.spareText' : 'code.text')}</p>
      <TextField
        key={String(spare)}
        label={t(spare ? 'code.spareLabel' : 'code.label')}
        className="code"
        inputMode={spare ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        required
        value={code}
        onChange={setCode}
      />
      {error && (
        <Note kind="bad" live>
          {errorText(i18n, error)}
        </Note>
      )}
      <Btn type="submit" kind="main" icon={LogIn} busy={busy}>
        {t('login.enter')}
      </Btn>
      <div className="row">
        <Btn
          kind="quiet"
          icon={KeyRound}
          onClick={() => {
            setSpare(!spare);
            setCode('');
          }}
        >
          {t(spare ? 'code.useApp' : 'code.useSpare')}
        </Btn>
        <Btn kind="quiet" onClick={onBack}>
          {t('login.other')}
        </Btn>
      </div>
    </form>
  );
}

function EnrollStep({ onDone, onBack }: { onDone: (s: Session) => void; onBack: () => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const [secret, setSecret] = useState<Schemas['CmsEnrollment'] | null>(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState<Schemas['EnrollOut'] | null>(null);
  const [failed, setFailed] = useState<ErrorInfo | null>(null);
  const { busy, error, run } = useSubmit();
  useEffect(() => {
    api.get<Schemas['CmsEnrollment']>('/auth/enroll').then(setSecret, (e: unknown) => setFailed(infoOf(e)));
  }, []);
  if (done) return <SpareCodes codes={done.recovery_codes} onDone={() => onDone(done)} />;
  if (failed)
    return (
      <Note kind="bad" live>
        <p>{errorText(i18n, failed)}</p>
        <Btn onClick={onBack}>{t('login.other')}</Btn>
      </Note>
    );
  if (!secret) return <Loading />;
  return (
    <form
      className="stack"
      onSubmit={(e) =>
        run(e, async () => {
          const out = await api.post<Schemas['EnrollOut']>('/auth/enroll', { code: code.trim() });
          setSession(out);
          setDone(out);
        })
      }
    >
      <h1>{t('enroll.title')}</h1>
      <p>{t('enroll.why')}</p>
      <ol className="steps">
        <li>{t('enroll.step1')}</li>
        <li>
          {t('enroll.step2')}
          <img className="qr" src={secret.qr} alt={t('enroll.qrAlt')} />
          <details>
            <summary>{t('enroll.noCamera')}</summary>
            <p>{t('enroll.typeSecret')}</p>
            <code className="secret">{secret.secret.match(/.{1,4}/g)?.join(' ')}</code>
          </details>
        </li>
        <li>{t('enroll.step3')}</li>
      </ol>
      <TextField
        label={t('code.label')}
        className="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        value={code}
        onChange={setCode}
      />
      {error && (
        <Note kind="bad" live>
          {errorText(i18n, error)}
        </Note>
      )}
      <Btn type="submit" kind="main" busy={busy}>
        {t('enroll.on')}
      </Btn>
      <Btn kind="quiet" onClick={onBack}>
        {t('login.other')}
      </Btn>
    </form>
  );
}

function SpareCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    h1.current?.focus();
    // второй раз эти коды не показываются
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  const text = `${t('app')}\n${t('spare.title')}\n\n${codes.join('\n')}\n\n${t('spare.once')}\n`;
  const file = `data:text/plain;charset=utf-8,${encodeURIComponent('\ufeff' + text)}`;
  return (
    <div className="stack">
      <div className="stack print">
        <h1 ref={h1} tabIndex={-1}>
          {t('spare.title')}
        </h1>
        <p>{t('spare.text')}</p>
        <ul className="codes">
          {codes.map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          ))}
        </ul>
        <p>{t('spare.once')}</p>
      </div>
      <div className="row">
        <a className="btn plain" href={file} download="goyce-kodlar.txt">
          <Download aria-hidden />
          <span>{t('spare.download')}</span>
        </a>
        <Btn icon={Printer} onClick={() => window.print()}>
          {t('spare.print')}
        </Btn>
        <Btn icon={Copy} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
          {t(copied ? 'copied' : 'copy')}
        </Btn>
      </div>
      <Check label={t('spare.saved')} checked={saved} onChange={setSaved} />
      <Btn kind="main" disabled={!saved} onClick={onDone}>
        {t('spare.go')}
      </Btn>
    </div>
  );
}

/** /cms/invite#токен: человек сам задаёт себе пароль. */
export function InvitePage() {
  const i18n = useI18n();
  const { t, err } = i18n;
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [ok, setOk] = useState(false);
  const { busy, error, run } = useSubmit();
  useEffect(() => {
    document.title = `${t('invite.title')} · ${t('app')}`;
  }, [t]);
  if (ok || !token || error?.code === 'bad_link')
    return (
      <Alone>
        <div className="stack">
          <h1>{t(ok ? 'invite.done' : 'invite.badTitle')}</h1>
          <p>{ok ? t('invite.doneText') : err('bad_link')}</p>
          <a className="btn main" href="/cms">
            <LogIn aria-hidden />
            <span>{t('invite.toLogin')}</span>
          </a>
        </div>
      </Alone>
    );
  return (
    <Alone>
      <form
        className="stack"
        onSubmit={(e) =>
          run(e, async () => {
            setMismatch(password !== again);
            if (password !== again) return;
            await api.post('/auth/invite', { token, password });
            setOk(true);
          })
        }
      >
        <h1>{t('invite.title')}</h1>
        <p>{t('invite.text')}</p>
        <PasswordField
          label={t('password.new')}
          help={t('password.help')}
          error={error?.fields?.password && err(error.fields.password, { n: 200 })}
          autoComplete="new-password"
          required
          value={password}
          onChange={setPassword}
        />
        <TextField
          label={t('password.again')}
          type="password"
          autoComplete="new-password"
          required
          error={mismatch ? t('password.mismatch') : undefined}
          value={again}
          onChange={setAgain}
        />
        {error && !error.fields && (
          <Note kind="bad" live>
            {errorText(i18n, error)}
          </Note>
        )}
        <Btn type="submit" kind="main" busy={busy}>
          {t('password.save')}
        </Btn>
      </form>
    </Alone>
  );
}
