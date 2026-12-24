import { type LucideIcon, LoaderCircle, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { infoOf, type ErrorInfo } from '../api';
import { errorText, useI18n } from '../i18n';
import { when } from '../lib/format';

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'main' | 'plain' | 'quiet';
  icon?: LucideIcon;
  busy?: boolean;
}

export function Btn({ kind = 'plain', icon: Icon, busy, children, className = '', ...rest }: BtnProps) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={`btn ${kind} ${className}`}>
      {busy ? <LoaderCircle className="spin" aria-hidden /> : Icon && <Icon aria-hidden />}
      <span>{children}</span>
    </button>
  );
}

export function StatusTag({ status }: { status: string }) {
  const { code } = useI18n();
  return <span className={`tag s-${status}`}>{code('status', status)}</span>;
}

export function FactTag({ fact }: { fact: string }) {
  const { code } = useI18n();
  return <span className={`tag f-${fact}`}>{code('fact', fact)}</span>;
}

export function Note(props: { kind?: 'info' | 'warn' | 'bad'; children: ReactNode; live?: boolean }) {
  return (
    <div className={`note ${props.kind ?? 'info'}`} role={props.live ? 'alert' : undefined}>
      {props.children}
    </div>
  );
}

export function useWhen() {
  const { t } = useI18n();
  return (iso: string) => when(iso, { today: t('today'), yesterday: t('yesterday') });
}

/** Страница: заголовок в окне и на экране, фокус на заголовок после перехода по меню. */
export function Page(props: { title: string; before?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  const { t } = useI18n();
  useEffect(() => {
    document.title = `${props.title} · ${t('app')}`;
  }, [props.title, t]);
  useEffect(() => {
    if (document.activeElement === document.body || document.activeElement?.closest('nav'))
      h1.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  return (
    <>
      {props.before}
      <header className="page-head">
        <h1 ref={h1} tabIndex={-1}>
          {props.title}
        </h1>
        {props.actions && <div className="row">{props.actions}</div>}
      </header>
      {props.children}
    </>
  );
}

export interface Loaded<T> {
  data: T | null;
  error: ErrorInfo | null;
  reload: () => void;
  set: (v: T) => void;
}

/** Загрузка по ключу. Пока едут новые данные, на экране остаются прежние. */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: ErrorInfo | null }>({
    data: null,
    error: null,
  });
  const [round, setRound] = useState(0);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    let alive = true;
    latest.current().then(
      (data) => alive && setState({ data, error: null }),
      (e: unknown) => alive && setState((s) => ({ ...s, error: infoOf(e) })),
    );
    return () => {
      alive = false;
    };
  }, [key, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  const set = useCallback((data: T) => setState({ data, error: null }), []);
  return { ...state, reload, set };
}

export function Async<T>({ of, children }: { of: Loaded<T>; children: (data: T) => ReactNode }) {
  const i18n = useI18n();
  return (
    <>
      {of.error && (
        <Note kind="bad" live>
          <p>{errorText(i18n, of.error)}</p>
          <Btn onClick={of.reload}>{i18n.t('retry')}</Btn>
        </Note>
      )}
      {of.data !== null ? children(of.data) : !of.error && <Loading />}
    </>
  );
}

export function Loading() {
  const { t } = useI18n();
  return (
    <p className="loading" role="status">
      <LoaderCircle className="spin" aria-hidden /> {t('loading')}
    </p>
  );
}

interface DialogProps {
  title: string;
  children: ReactNode;
  /** Нет onClose: окно нельзя закрыть, нужно выбрать один из ответов. */
  onClose?: () => void;
  wide?: boolean;
}

/** Окно на <dialog>: браузер сам держит фокус внутри и закрывает по Esc. */
export function Dialog({ title, children, onClose, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const { t } = useI18n();
  useEffect(() => {
    const d = ref.current!;
    const back = document.activeElement;
    d.showModal();
    return () => {
      d.close();
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog wide' : 'dialog'}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      // Chrome закрывает окно вторым Esc, минуя cancel
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        {onClose && (
          <Btn kind="quiet" icon={X} onClick={onClose}>
            {t('close')}
          </Btn>
        )}
      </div>
      {children}
    </dialog>
  );
}

export function Confirm(props: {
  title: string;
  text: ReactNode;
  yes: string;
  busy?: boolean;
  onYes: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <div className="stack">{props.text}</div>
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" busy={props.busy} onClick={props.onYes}>
          {props.yes}
        </Btn>
      </div>
    </Dialog>
  );
}
