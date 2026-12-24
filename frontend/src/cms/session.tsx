import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, infoOf, onSessionLost, setSession, type Entity, type Session } from './api';
import { errorText, isLang, useI18n } from './i18n';
import { Btn, Dialog, Loading, Note } from './ui/base';
import { LoginFlow, LoginScreen } from './pages/login';

interface Ctx {
  me: Session;
  schema: Entity[];
  entity: (name: string) => Entity | undefined;
  can: (perm: string) => boolean;
  /** Может ли роль вообще создавать такие материалы. */
  canWrite: (e: Entity) => boolean;
  canPublish: boolean;
}

const SessionCtx = createContext<Ctx | null>(null);

export function useSession(): Ctx {
  const v = useContext(SessionCtx);
  if (!v) throw new Error('нет сеанса');
  return v;
}

/** Пускает дальше только вошедшего. Вход рисуется по тому же адресу: после него открывается нужная страница. */
export function Gate({ children }: { children: ReactNode }) {
  const i18n = useI18n();
  const { setLang } = i18n;
  const [me, setMe] = useState<Session | null>(null);
  const [schema, setSchema] = useState<Entity[] | null>(null);
  const [state, setState] = useState<'wait' | 'login' | 'ready' | 'failed'>('wait');
  const [error, setError] = useState('');
  const [lost, setLost] = useState<{ done: (s: Session) => void } | null>(null);

  const enter = useCallback(
    async (s: Session) => {
      setSession(s);
      setMe(s);
      if (s.stage !== 'full') return setState('login');
      if (isLang(s.lang)) setLang(s.lang);
      setSchema(await api.get<Entity[]>('/schema'));
      setState('ready');
    },
    [setLang],
  );

  const start = useCallback(() => {
    api
      .get<Session>('/auth/session')
      .then(enter)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) return setState('login');
        setError(infoOf(e).code);
        setState('failed');
      });
  }, [enter]);
  useEffect(start, [start]);

  // сеанс закончился посреди работы: окно входа ложится поверх, форма под ним остаётся
  useEffect(() => {
    if (state !== 'ready') return;
    onSessionLost(() => new Promise<Session>((done) => setLost({ done })));
    return () => onSessionLost(null);
  }, [state]);

  const value = useMemo<Ctx | null>(() => {
    if (!me || !schema) return null;
    const can = (p: string) => me.perms.includes(p);
    return {
      me,
      schema,
      can,
      entity: (name) => schema.find((e) => e.name === name),
      canWrite: (e) => can('content.write') && can(e.write || 'content.write'),
      canPublish: can('content.publish'),
    };
  }, [me, schema]);

  if (state === 'wait') return <Loading />;
  if (state === 'failed')
    return (
      <main className="alone">
        <Note kind="bad" live>
          <p>{errorText(i18n, { code: error })}</p>
          <Btn onClick={start}>{i18n.t('retry')}</Btn>
        </Note>
      </main>
    );
  if (state === 'login' || !value) return <LoginScreen session={me} onDone={(s) => void enter(s)} />;
  return (
    <SessionCtx value={value}>
      {children}
      {lost && (
        <Dialog title={i18n.t('login.again')}>
          <p>{i18n.t('login.againText')}</p>
          <LoginFlow
            session={null}
            email={value.me.email}
            onDone={(s) => {
              setSession(s);
              setMe(s);
              setLost(null);
              lost.done(s);
            }}
          />
        </Dialog>
      )}
    </SessionCtx>
  );
}
