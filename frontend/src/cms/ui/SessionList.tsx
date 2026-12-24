import type { UserSession } from '../api';
import { useI18n } from '../i18n';
import { Btn, useWhen } from './base';

/** «Chrome, Windows» вместо строки User-Agent. */
function device(ua: string): string {
  const pick = (list: [RegExp, string][]) => list.find(([re]) => re.test(ua))?.[1];
  const browser = pick([
    [/Edg\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/YaBrowser\//, 'Yandex'],
    [/Firefox\//, 'Firefox'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ]);
  const system = pick([
    [/iPhone|iPad/, 'iOS'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'macOS'],
    [/Linux/, 'Linux'],
  ]);
  return [browser, system].filter(Boolean).join(', ') || ua.slice(0, 40);
}

export function SessionList(props: {
  list: UserSession[];
  current?: number;
  onClose?: (id: number) => void;
}) {
  const { t } = useI18n();
  const when = useWhen();
  if (!props.list.length) return <p>{t('sessions.none')}</p>;
  return (
    <ul className="plain-list">
      {props.list.map((s) => (
        <li key={s.id}>
          <strong>{device(s.user_agent)}</strong>
          <span>
            {t('sessions.row', { ip: s.ip, since: when(s.created_at), last: when(s.last_seen_at) })}
          </span>
          {s.id === props.current ? (
            <span className="tag s-published">{t('sessions.this')}</span>
          ) : (
            props.onClose && (
              <Btn
                aria-label={`${t('sessions.close')}: ${device(s.user_agent)}, ${s.ip}`}
                onClick={() => props.onClose!(s.id)}
              >
                {t('sessions.close')}
              </Btn>
            )
          )}
        </li>
      ))}
    </ul>
  );
}
