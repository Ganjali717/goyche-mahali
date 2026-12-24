import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';

export interface Column<T> {
  key: string;
  label: string;
  /** По какой колонке сортирует сервер. */
  sort?: string;
  view: (row: T) => ReactNode;
}

interface Props<T extends { id: number }> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  sort?: string;
  onSort?: (sort: string) => void;
  selected?: Set<number>;
  onSelect?: (ids: Set<number>) => void;
  nameOf?: (row: T) => string;
}

/** Таблица. На телефоне каждая строка превращается в карточку с подписями (см. .table в cms.css). */
export function DataTable<T extends { id: number }>(props: Props<T>) {
  const { columns, rows, sort, onSort, selected, onSelect } = props;
  const { t } = useI18n();
  const all = rows.length > 0 && rows.every((r) => selected?.has(r.id));
  const toggle = (id: number) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onSelect!(next);
  };
  return (
    <div className="table-box">
      <table className="table">
        <caption className="hidden">{props.caption}</caption>
        <thead>
          <tr>
            {onSelect && (
              <th className="pick">
                <label className="check only">
                  <input
                    type="checkbox"
                    checked={all}
                    onChange={() => onSelect(all ? new Set() : new Set(rows.map((r) => r.id)))}
                  />
                  <span className="hidden">{t('pickAll')}</span>
                </label>
              </th>
            )}
            {columns.map((c) => {
              const dir = c.sort && (sort === c.sort ? 'up' : sort === `-${c.sort}` ? 'down' : '');
              const Icon = dir === 'up' ? ArrowUp : dir === 'down' ? ArrowDown : ArrowUpDown;
              return (
                <th key={c.key} aria-sort={dir ? (dir === 'up' ? 'ascending' : 'descending') : undefined}>
                  {c.sort && onSort ? (
                    <button type="button" onClick={() => onSort(dir === 'up' ? `-${c.sort}` : c.sort!)}>
                      {c.label} <Icon aria-hidden />
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {onSelect && (
                <td className="pick">
                  <label className="check only">
                    <input
                      type="checkbox"
                      checked={selected?.has(r.id) ?? false}
                      onChange={() => toggle(r.id)}
                    />
                    <span className="hidden">{t('pick', { name: props.nameOf?.(r) ?? r.id })}</span>
                  </label>
                </td>
              )}
              {columns.map((c, i) => (
                <td key={c.key} data-label={i ? c.label : undefined}>
                  <div>{c.view(r)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
