import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router';
import { api, type Draft, type Schemas } from '../api';
import { useI18n } from '../i18n';
import { Btn, Dialog, Note, useWhen } from './base';

const AUTOSAVE_MS = 3_000;
const PRESENCE_MS = 20_000;

export type Saving = 'idle' | 'saved' | 'failed';

/** Правки уходят на сервер сами через несколько секунд: закрытая вкладка или выключенный свет их не съедят. */
export function useAutosave<T>(slot: string, version: number, value: T, dirty: boolean, enabled: boolean) {
  const [state, setState] = useState<Saving>('idle');
  const latest = useRef({ version, value, dirty });
  const stored = useRef(false); // на сервере лежит мой черновик
  const pending = useRef(false); // есть правки, которых на сервере ещё нет
  const chain = useRef<Promise<unknown>>(Promise.resolve()); // запись и удаление не должны обогнать друг друга

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (!pending.current) return;
    pending.current = false;
    const now = latest.current;
    if (!now.dirty && !stored.current) return;
    chain.current = chain.current.then(async () => {
      try {
        if (now.dirty) await api.put(`/drafts/${slot}`, { base_version: now.version, data: now.value });
        else await api.del(`/drafts/${slot}`);
        stored.current = now.dirty;
        setState(now.dirty ? 'saved' : 'idle');
      } catch {
        pending.current = true; // попробуем со следующей правкой
        setState('failed');
      }
    });
  }, [slot]);

  const first = useRef(true);
  useEffect(() => {
    latest.current = { version, value, dirty };
    if (first.current) {
      first.current = false;
      return;
    }
    if (!enabled) return;
    pending.current = true;
    // отсчёт не сбрасывается каждой буквой: иначе тот, кто пишет без остановки, не сохранится никогда
    timer.current ??= setTimeout(() => {
      timer.current = null;
      flush();
    }, AUTOSAVE_MS);
  }, [version, value, dirty, enabled, flush]);

  useEffect(() => {
    if (!enabled) return;
    const hide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      flush();
    };
  }, [enabled, flush]);

  /** Материал сохранён по-настоящему: черновик больше не нужен. */
  const clear = useCallback(() => {
    pending.current = false;
    chain.current = chain.current.then(async () => {
      try {
        await api.del(`/drafts/${slot}`);
        stored.current = false;
        setState('idle');
      } catch {
        // останется старый черновик: при открытии редактор увидит предложение и сможет его удалить
      }
    });
    return chain.current;
  }, [slot]);
  const markStored = useCallback(() => {
    stored.current = true;
  }, []);
  return { state, clear, markStored };
}

/** Черновик прошлого раза. Окно без «Закрыть»: пока не выбрано, новые правки его бы затёрли. */
export function DraftOffer(props: { draft: Draft; onRestore: () => void; onDrop: () => void }) {
  const { t } = useI18n();
  const when = useWhen();
  return (
    <Dialog title={t('draft.title')}>
      <p>{t('draft.text', { when: props.draft.updated_at ? when(props.draft.updated_at) : '' })}</p>
      <div className="row end">
        <Btn onClick={props.onDrop}>{t('draft.drop')}</Btn>
        <Btn kind="main" onClick={props.onRestore}>
          {t('draft.restore')}
        </Btn>
      </div>
    </Dialog>
  );
}

/** Кто ещё открыл этот материал. */
export function Presence({ slot }: { slot: string }) {
  const { t } = useI18n();
  const [others, setOthers] = useState<Schemas['Here'][]>([]);
  useEffect(() => {
    let alive = true;
    const ping = () =>
      api.post<Schemas['Here'][]>(`/presence/${slot}`).then(
        (list) => alive && setOthers(list),
        () => undefined, // подсказка необязательная: молчим
      );
    void ping();
    const timer = setInterval(ping, PRESENCE_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [slot]);
  if (!others.length) return null;
  return (
    <Note kind="warn" live>
      {t('presence', { who: others.map((o) => o.name).join(', ') })}
    </Note>
  );
}

/** Предупреждение при уходе со страницы с несохранёнными правками. */
export function LeaveGuard(props: { dirty: () => boolean; onSave: () => Promise<boolean> }) {
  const { dirty, onSave } = props;
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => dirty() && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (blocker.state !== 'blocked') return null;
  return (
    <Dialog title={t('leave.title')} onClose={blocker.reset}>
      <p>{t('leave.text')}</p>
      <div className="row end">
        <Btn onClick={blocker.proceed}>{t('leave.go')}</Btn>
        <Btn onClick={blocker.reset}>{t('leave.stay')}</Btn>
        <Btn
          kind="main"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await onSave();
            setBusy(false);
            if (ok) blocker.proceed();
            else blocker.reset();
          }}
        >
          {t('leave.save')}
        </Btn>
      </div>
    </Dialog>
  );
}
