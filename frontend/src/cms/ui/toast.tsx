import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { infoOf } from '../api';
import { errorText, useI18n } from '../i18n';
import { Btn } from './base';

interface Toast {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}
interface Toasts {
  say: (text: string, action?: Toast['action']) => void;
  fail: (e: unknown) => void;
}

const Ctx = createContext<Toasts | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(1);
  const i18n = useI18n();
  const drop = useCallback((id: number) => setList((l) => l.filter((x) => x.id !== id)), []);
  const add = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = next.current++;
      setList((l) => [...l.slice(-2), { ...toast, id }]);
      // читают не спеша; ошибка ждёт, пока её закроют
      if (!toast.bad) setTimeout(() => drop(id), toast.action ? 20_000 : 8_000);
    },
    [drop],
  );
  const value = useMemo<Toasts>(
    () => ({
      say: (text, action) => add({ text, action }),
      fail: (e) => add({ text: errorText(i18n, infoOf(e)), bad: true }),
    }),
    [add, i18n],
  );
  return (
    <Ctx value={value}>
      {children}
      <div className="toasts" role="status">
        {list.map((x) => (
          <div key={x.id} className={x.bad ? 'toast bad' : 'toast'}>
            <p>{x.text}</p>
            {x.action && (
              <Btn
                onClick={() => {
                  drop(x.id);
                  x.action!.run();
                }}
              >
                {x.action.label}
              </Btn>
            )}
            <Btn kind="quiet" icon={X} onClick={() => drop(x.id)}>
              {i18n.t('close')}
            </Btn>
          </div>
        ))}
      </div>
    </Ctx>
  );
}

export function useToast(): Toasts {
  const v = useContext(Ctx);
  if (!v) throw new Error('нет ToastProvider');
  return v;
}
