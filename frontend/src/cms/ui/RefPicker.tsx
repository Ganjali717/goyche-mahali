import { Plus, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api, type LookupRow } from '../api';
import { useI18n } from '../i18n';
import { Btn, StatusTag } from './base';
import type { ControlProps } from './Field';
import { RefTitle } from './values';

interface Props {
  entity: string;
  value: number | null;
  label: string; // заголовок выбранного
  onChange: (id: number | null, title: string) => void;
  /** Предложить создать то, чего нет в списке. */
  onCreate?: (query: string) => void;
  createLabel?: string;
  exclude?: number;
  /** Картинка рядом с названием: у файлов медиатеки. */
  picture?: (id: number) => ReactNode;
  control: ControlProps;
}

/** Поиск материала с подсказкой. Рядом с именем примечание: годы, село. Так различаются тёзки. */
export function RefPicker(props: Props) {
  const { entity, value, exclude, onCreate, control } = props;
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<LookupRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(-1);
  const [editing, setEditing] = useState(false); // выбранное не пропадает, пока не выбрано новое
  const input = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const timer = setTimeout(
      () => {
        api.get<LookupRow[]>(`/lookup/${entity}?q=${encodeURIComponent(q)}`).then(
          (r) => {
            if (!alive) return;
            setRows(r.filter((x) => x.id !== exclude));
            setFailed(false);
            setAt(-1);
          },
          () => alive && setFailed(true),
        );
      },
      q ? 200 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, open, entity, exclude]);

  if (value && !editing) {
    return (
      <div className="ref chosen">
        {props.picture?.(value)}
        <strong>
          <RefTitle entity={entity} id={value} known={props.label} />
        </strong>
        <button
          type="button"
          className="btn plain"
          ref={change}
          {...control}
          aria-required={undefined}
          aria-label={`${t('change')}: ${props.label}`}
          onClick={() => {
            setEditing(true);
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          <Search aria-hidden />
          <span>{t('change')}</span>
        </button>
        <Btn
          kind="quiet"
          icon={X}
          aria-label={`${t('clear')}: ${props.label}`}
          onClick={() => {
            props.onChange(null, '');
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          {t('clear')}
        </Btn>
      </div>
    );
  }

  const canCreate = onCreate !== undefined;
  const options = (rows ?? []).map((r) => ({
    key: String(r.id),
    view: (
      <>
        {props.picture?.(r.id)}
        <strong>{r.title}</strong> {r.note && <small>{r.note}</small>}{' '}
        {r.status !== 'published' && <StatusTag status={r.status} />}
      </>
    ),
  }));
  if (canCreate)
    options.push({
      key: 'new',
      view: (
        <strong className="create">
          <Plus aria-hidden /> {props.createLabel} {q.trim() && `«${q.trim()}»`}
        </strong>
      ),
    });
  const count = options.length;
  const close = () => {
    setOpen(false);
    setEditing(false);
  };
  const choose = (i: number) => {
    const row = rows?.[i];
    close();
    if (row) {
      props.onChange(row.id, row.title);
      setQ('');
      requestAnimationFrame(() => change.current?.focus());
    } else if (canCreate) onCreate(q.trim());
  };

  return (
    <div
      className="ref"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <div className="ref-input">
        <Search aria-hidden />
        <input
          {...control}
          ref={input}
          role="combobox"
          autoComplete="off"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && at >= 0 ? `${listId}-${at}` : undefined}
          placeholder={t('ref.type')}
          value={q}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (count) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + count) % count);
            } else if (e.key === 'Enter' && open && at >= 0) {
              e.preventDefault();
              choose(at);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
      </div>
      <div className="ref-list" hidden={!open}>
        <ul id={listId} role="listbox" aria-label={t('ref.results')}>
          {options.map((o, i) => (
            <li
              key={o.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={at === i}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i)}
              onKeyDown={(e) => e.key === 'Enter' && choose(i)}
            >
              {o.view}
            </li>
          ))}
        </ul>
        <p role="status">{failed ? t('ref.failed') : !rows ? t('loading') : !rows.length && t('ref.none')}</p>
      </div>
    </div>
  );
}
