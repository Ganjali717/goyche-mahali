import { ClipboardPaste, History, Library, Plus, Save, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { Link, useParams } from 'react-router';
import { api, infoOf, type Draft, type ErrorInfo, type Item, type PopRow, type Population } from '../api';
import { errorText, useI18n, type Key } from '../i18n';
import { same, type Values } from '../lib/form';
import { num } from '../lib/format';
import { compare, resolve, type Change } from '../lib/merge';
import {
  applyPaste,
  checkRows,
  COLS,
  emptyRow,
  fromServer,
  parseCount,
  parsePaste,
  parseYear,
  toServer,
  type Col,
  type Pasted,
  type Row,
} from '../lib/population';
import { useSession } from '../session';
import { NotFound } from '../Shell';
import { Async, Btn, Dialog, Note, Page, useLoad } from '../ui/base';
import { ConflictDialog } from '../ui/Conflict';
import { Check, Field, TextField } from '../ui/Field';
import { SourcePicker } from '../ui/Sources';
import { useToast } from '../ui/toast';
import { DraftOffer, LeaveGuard, Presence, useAutosave } from '../ui/work';
import { BackToList, Tabs } from './editor';

export function PopulationRoute() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const loaded = useLoad(id, async () => {
    const [village, table] = await Promise.all([
      api.get<Item>(`/content/village/${id}`),
      api.get<Population>(`/villages/${id}/population`),
    ]);
    const draft =
      can('content.write') && village.can_edit ? await api.get<Draft>(`/drafts/population/${id}`) : null;
    return { village, table, draft: draft?.found ? draft : null };
  });
  if (loaded.error?.code === 'not_found') return <NotFound />;
  return <Async of={loaded}>{(d) => <Editor key={d.village.id} {...d} />}</Async>;
}

/** Таблица как набор частей «год → строка»: так решается конфликт двух редакторов. */
const partsOf = (rows: Row[]): Values =>
  Object.fromEntries(
    rows.map((r) => [r.year.trim() || `?${r.key}`, { ...toServer(r), total: r.total.trim() }]),
  );

interface Stored {
  base: Values;
  rows: Row[];
}

/** Пределы для текста ошибки: у года свои, у чисел свои (те же, что в app.checkRows). */
const limits = (col: string): Record<string, string | number> =>
  col === 'year' ? { min: 1500, max: 2100 } : { min: 0, max: num(10_000_000), n: col === '_' ? 500 : 200 };
const colLabel: Record<Col, Key> = {
  year: 'pop.year',
  total: 'pop.total',
  male: 'pop.male',
  female: 'pop.female',
  households: 'pop.households',
};

function Editor(props: { village: Item; table: Population; draft: Draft | null }) {
  const { village } = props;
  const i18n = useI18n();
  const { t, err } = i18n;
  const { entity } = useSession();
  const { say } = useToast();
  const [rows, setRows] = useState<Row[]>(() => props.table.rows.map(fromServer));
  const [base, setBase] = useState<Values>(() => partsOf(rows));
  const [version, setVersion] = useState(props.table.version);
  const [draft, setDraft] = useState(props.draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const [sourceFor, setSourceFor] = useState<Row | 'all' | null>(null);
  const [conflict, setConflict] = useState<{ fresh: Population; changes: Change[] } | null>(null);
  const grid = useRef<HTMLTableElement>(null);

  const canEdit = village.can_edit;
  const parts = useMemo(() => partsOf(rows), [rows]);
  const dirty = !same(parts, base);
  const slot = `population/${village.id}`;
  const stored = useMemo<Stored>(() => ({ base, rows }), [base, rows]);
  const autosave = useAutosave(slot, version, stored, dirty, canEdit && !draft);
  const guard = useRef(dirty);
  useEffect(() => {
    guard.current = dirty;
  }, [dirty]);
  const isDirty = useCallback(() => guard.current, []);

  const show = (p: Population) => {
    const next = p.rows.map(fromServer);
    setRows(next);
    setBase(partsOf(next));
    setVersion(p.version);
    setErrors({});
    setProblem(null);
  };
  const edit = (key: number, set: Partial<Row>) => {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...set } : r)));
    setErrors({});
  };
  // Фокус переходит сразу, без ожидания кадра: иначе при быстром наборе первая цифра
  // попадала в прежнюю ячейку. flushSync нужен, чтобы новая строка уже была на экране.
  const focus = (row: number, col: number, before: () => void = () => {}) => {
    flushSync(before);
    const input = grid.current?.querySelector<HTMLInputElement>(`[data-cell="${row}.${col}"]`);
    input?.focus();
    input?.select();
  };
  const refuse = (fields: Record<string, string>, info: ErrorInfo) => {
    setErrors(fields);
    setProblem(info);
    const [key = ''] = Object.keys(fields);
    const [row, col] = key.split('.');
    const at = COLS.indexOf(col as Col);
    if (at >= 0) focus(Number(row), at);
  };

  const save = async (list = rows, v = version): Promise<boolean> => {
    const filled = list.filter((r) => COLS.some((c) => r[c].trim()));
    if (filled.length !== list.length) setRows(filled); // номера строк в ошибках должны совпасть с экраном
    const bad = checkRows(filled);
    if (Object.keys(bad).length) {
      refuse(bad, { code: 'invalid' });
      return false;
    }
    setBusy(true);
    try {
      const body = { version: v, rows: filled.map(toServer) };
      const saved = await api.put<Population>(`/villages/${village.id}/population`, body);
      guard.current = false;
      show(saved);
      await autosave.clear();
      say(t(village.status === 'published' ? 'done.savedLive' : 'done.saved'));
      return true;
    } catch (e) {
      const info = infoOf(e);
      if (info.code !== 'conflict') {
        refuse(info.fields ?? {}, info);
        return false;
      }
      try {
        const fresh = await api.get<Population>(`/villages/${village.id}/population`);
        const theirs = partsOf(fresh.rows.map(fromServer));
        setConflict({ fresh, changes: compare(base, partsOf(filled), theirs) });
      } catch (x) {
        setProblem(infoOf(x));
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const applyConflict = (pick: Record<string, 'mine' | 'theirs'>) => {
    const { fresh, changes } = conflict!;
    setConflict(null);
    const theirs = fresh.rows.map(fromServer);
    const merged = resolve(partsOf(theirs), changes, pick);
    const all = new Map([...theirs, ...rows].map((r) => [r.year.trim(), r.source_title]));
    const next = Object.values(merged)
      .filter(Boolean) // строку удалили
      .map((r) => fromServer({ ...(r as PopRow), source_title: all.get(String((r as PopRow).year)) }))
      .sort((a, b) => Number(a.year) - Number(b.year));
    setBase(partsOf(theirs));
    setRows(next);
    setVersion(fresh.version);
    void save(next, fresh.version);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>, row: number, col: number) => {
    const input = e.currentTarget;
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length;
    const whole = input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const go = (r: number, c: number) => {
      e.preventDefault();
      const add = r === rows.length;
      if (r >= 0 && c >= 0 && c < COLS.length) focus(r, c, () => add && setRows([...rows, emptyRow()]));
    };
    if (e.key === 'Enter') go(row + 1, col);
    else if (e.key === 'ArrowDown' && row + 1 < rows.length) go(row + 1, col);
    else if (e.key === 'ArrowUp' && row > 0) go(row - 1, col);
    else if (e.key === 'ArrowRight' && (atEnd || whole)) go(row, col + 1);
    else if (e.key === 'ArrowLeft' && (atStart || whole)) go(row, col - 1);
  };
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain');
    if (!/[\t\n]/.test(text.trim())) return; // одно число вставляется как обычно
    e.preventDefault();
    setPaste(text);
  };

  const missing = rows.filter((r) => !r.source_id).length;
  return (
    <Page title={village.title} before={<BackToList entity={entity('village')!} />}>
      <Tabs entity="village" id={village.id} />
      {canEdit && <Presence slot={slot} />}
      <p>{t(canEdit ? 'pop.text' : 'pop.view')}</p>
      <Chart rows={rows} />
      {problem && (
        <Note kind="bad" live>
          <p>{errorText(i18n, problem)}</p>
          {errors._ && <p>{err(errors._, limits('_'))}</p>}
        </Note>
      )}
      {canEdit && (
        <div className="row pop-tools">
          <Btn icon={ClipboardPaste} onClick={() => setPaste('')}>
            {t('pop.paste')}
          </Btn>
          {rows.length > 0 && (
            <Btn icon={Library} onClick={() => setSourceFor('all')}>
              {t('pop.sourceAll')}
            </Btn>
          )}
          <Link className="btn plain" to="history">
            <History aria-hidden />
            <span>{t('pop.history')}</span>
          </Link>
        </div>
      )}
      {rows.length === 0 && <Note>{t('pop.empty')}</Note>}
      {rows.length > 0 && (
        <div className="table-box">
          <table className="table grid" ref={grid}>
            <caption className="hidden">{t('tab.population')}</caption>
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c}>{t(colLabel[c])}</th>
                ))}
                <th>{t('pop.source')}</th>
                <th>{t('col.fact')}</th>
                {canEdit && <th>{t('pop.delete')}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key}>
                  {COLS.map((c, k) => {
                    const code = errors[`${i}.${c}`];
                    const name = `${t(colLabel[c])}, ${r.year || t('pop.newRow')}`;
                    return (
                      <td key={c} data-label={t(colLabel[c])} className="num">
                        {canEdit ? (
                          <>
                            <input
                              data-cell={`${i}.${k}`}
                              inputMode="numeric"
                              autoComplete="off"
                              aria-label={name}
                              aria-invalid={code ? true : undefined}
                              aria-describedby={code ? `e${i}${c}` : undefined}
                              value={r[c]}
                              onChange={(e) => edit(r.key, { [c]: e.target.value, imported: false })}
                              onKeyDown={(e) => onKey(e, i, k)}
                              onPaste={onPaste}
                            />
                            {code && (
                              <p className="error" id={`e${i}${c}`}>
                                {err(code, limits(c))}
                              </p>
                            )}
                          </>
                        ) : c === 'year' ? (
                          r.year
                        ) : (
                          r[c] && num(Number(r[c]))
                        )}
                      </td>
                    );
                  })}
                  <td data-label={t('pop.source')} className="src">
                    {canEdit ? (
                      <button type="button" className="link" onClick={() => setSourceFor(r)}>
                        {r.source_id ? r.source_title || `№ ${r.source_id}` : t('pop.addSource')}
                        {r.page && `, ${r.page}`}
                        <span className="hidden">, {r.year}</span>
                      </button>
                    ) : (
                      [r.source_title, r.page].filter(Boolean).join(', ')
                    )}
                    {errors[`${i}.note`] && (
                      <p className="error">{err(errors[`${i}.note`]!, limits('note'))}</p>
                    )}
                  </td>
                  <td data-label={t('col.fact')}>
                    {canEdit && r.source_id ? (
                      <Check
                        label={
                          <>
                            {t('fact.verified')}
                            <span className="hidden">, {r.year}</span>
                          </>
                        }
                        checked={r.checked}
                        onChange={(checked) => edit(r.key, { checked })}
                      />
                    ) : (
                      t(r.checked && r.source_id ? 'fact.verified' : 'fact.yoxlanilir')
                    )}
                  </td>
                  {canEdit && (
                    <td>
                      <Btn
                        kind="quiet"
                        icon={Trash2}
                        aria-label={`${t('pop.delete')}: ${r.year || t('pop.newRow')}`}
                        onClick={() => {
                          const was = rows;
                          setRows(rows.filter((x) => x.key !== r.key));
                          setErrors({});
                          say(t('pop.deleted', { year: r.year }), {
                            label: t('undo'),
                            run: () => setRows(was),
                          });
                        }}
                      >
                        {t('pop.delete')}
                      </Btn>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && (
        <>
          <Btn
            icon={Plus}
            onClick={() => {
              focus(rows.length, 0, () => setRows([...rows, emptyRow()]));
            }}
          >
            {t('pop.add')}
          </Btn>
          {missing > 0 && <Note>{t('pop.noSource', { n: missing })}</Note>}
          <div className="savebar">
            <Btn kind="main" icon={Save} busy={busy} disabled={!dirty} onClick={() => void save()}>
              {t(village.status === 'published' ? 'saveLive' : 'save')}
            </Btn>
            <p className="saving" role="status">
              {!dirty
                ? t('allSaved')
                : t(
                    autosave.state === 'saved'
                      ? 'autosaved'
                      : autosave.state === 'failed'
                        ? 'autosaveFailed'
                        : 'unsaved',
                  )}
            </p>
          </div>
          <LeaveGuard dirty={isDirty} onSave={() => save()} />
        </>
      )}
      {paste !== null && (
        <PasteDialog
          text={paste}
          rows={rows}
          onClose={() => setPaste(null)}
          onApply={(list) => {
            setRows(applyPaste(rows, list));
            setErrors({});
            setPaste(null);
          }}
        />
      )}
      {sourceFor && (
        <SourceDialog
          row={sourceFor === 'all' ? null : sourceFor}
          onClose={() => setSourceFor(null)}
          onDone={(set, onlyEmpty) => {
            setRows((list) =>
              list.map((r) =>
                sourceFor === 'all'
                  ? onlyEmpty && r.source_id
                    ? r
                    : { ...r, ...set }
                  : r.key === sourceFor.key
                    ? { ...r, ...set }
                    : r,
              ),
            );
            setSourceFor(null);
          }}
        />
      )}
      {draft && (
        <DraftOffer
          draft={draft}
          onRestore={() => {
            const d = draft.data as Stored;
            setBase(d.base);
            // ключи строк прошлого раза могут совпасть с нынешними
            setRows(d.rows.map((r) => ({ ...r, key: emptyRow().key })));
            setVersion(draft.base_version);
            autosave.markStored();
            setDraft(null);
          }}
          onDrop={() => {
            void autosave.clear();
            setDraft(null);
          }}
        />
      )}
      {conflict && (
        <ConflictDialog
          by={conflict.fresh.by}
          changes={conflict.changes}
          label={(year) => t('pop.yearN', { year })}
          view={(_, v) => {
            const r = v as PopRow | undefined;
            if (!r) return t('pop.noRow');
            const numbers = [r.male, r.female, r.households].some((n) => n != null);
            return `${num(Number(r.total))}${numbers ? ` (${[r.male, r.female, r.households].map((n) => n ?? '—').join(' / ')})` : ''}`;
          }}
          onApply={applyConflict}
          onClose={() => setConflict(null)}
        />
      )}
    </Page>
  );
}

const STATES: Pasted['state'][] = ['new', 'changed', 'same', 'bad'];

function PasteDialog(props: {
  text: string;
  rows: Row[];
  onApply: (list: Pasted[]) => void;
  onClose: () => void;
}) {
  const { t, err, code } = useI18n();
  const [text, setText] = useState(props.text);
  const list = useMemo(() => parsePaste(text, props.rows), [text, props.rows]);
  const good = list.filter((p) => p.state === 'new' || p.state === 'changed').length;
  return (
    <Dialog title={t('pop.paste')} wide onClose={props.onClose}>
      <p>{t('paste.text')}</p>
      <Field label={t('paste.here')}>
        {(p) => (
          <textarea {...p} rows={props.text ? 3 : 6} value={text} onChange={(e) => setText(e.target.value)} />
        )}
      </Field>
      {list.length > 0 && (
        <>
          <p role="status">
            {STATES.flatMap((s) => {
              const n = list.filter((p) => p.state === s).length;
              return n ? `${code('paste', s)}: ${n}` : [];
            }).join('. ')}
          </p>
          <div className="table-box preview">
            <table className="table">
              <caption className="hidden">{t('paste.preview')}</caption>
              <thead>
                <tr>
                  <th>{t('col.status')}</th>
                  {COLS.map((c) => (
                    <th key={c}>{t(colLabel[c])}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((p, i) => (
                  <tr key={i} className={`p-${p.state}`}>
                    <td>
                      <strong>{code('paste', p.state)}</strong>
                      {Object.entries(p.errors).map(([c, x]) => (
                        <p key={c} className="error">
                          {t(colLabel[c as Col])}: {err(x, limits(c))}
                        </p>
                      ))}
                    </td>
                    {COLS.map((c) => (
                      <td key={c} data-label={t(colLabel[c])} className="num">
                        {p.cells[c]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" disabled={!good} onClick={() => props.onApply(list)}>
          {t('paste.apply', { n: good })}
        </Btn>
      </div>
    </Dialog>
  );
}

type SourceSet = Pick<Row, 'source_id' | 'source_title' | 'page' | 'checked'>;

function SourceDialog(props: {
  row: Row | null; // null: источник для всей таблицы
  onDone: (set: SourceSet, onlyEmpty: boolean) => void;
  onClose: () => void;
}) {
  const { row } = props;
  const { t } = useI18n();
  const [set, setSet] = useState<SourceSet>({
    source_id: row?.source_id ?? null,
    source_title: row?.source_title ?? '',
    page: row?.page ?? '',
    checked: row?.checked ?? false,
  });
  const [onlyEmpty, setOnlyEmpty] = useState(true);
  return (
    <Dialog
      title={row ? t('pop.sourceFor', { year: row.year || t('pop.newRow') }) : t('pop.sourceAll')}
      onClose={props.onClose}
    >
      <Field label={t('pop.source')}>
        {(control) => (
          <SourcePicker
            control={control}
            value={set.source_id}
            label={set.source_title}
            onChange={(source_id, source_title) => setSet({ ...set, source_id, source_title })}
          />
        )}
      </Field>
      <TextField
        label={t('cites.page')}
        help={t('cites.pageHelp')}
        maxLength={100}
        value={set.page}
        onChange={(page) => setSet({ ...set, page })}
      />
      {set.source_id && (
        <Check
          label={t('pop.checked')}
          checked={set.checked}
          onChange={(checked) => setSet({ ...set, checked })}
        />
      )}
      {!row && <Check label={t('pop.onlyEmpty')} checked={onlyEmpty} onChange={setOnlyEmpty} />}
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" disabled={!row && !set.source_id} onClick={() => props.onDone(set, onlyEmpty)}>
          {t('done')}
        </Btn>
      </div>
    </Dialog>
  );
}

/** Небольшой график: опечатка в числе видна сразу как провал или пик. Точные числа рядом в таблице. */
function Chart({ rows }: { rows: Row[] }) {
  const { t } = useI18n();
  const [at, setAt] = useState<number | null>(null);
  const [W, setW] = useState(720); // рисуем в настоящих пикселях: на телефоне подписи не мельчают
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setW(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const points = rows
    .flatMap((r) => {
      const [year, total] = [parseYear(r.year), parseCount(r.total)];
      return year && typeof total === 'number' ? [{ year, total }] : [];
    })
    .sort((a, b) => a.year - b.year);
  if (points.length < 2) return <figure className="chart" ref={box} />;
  const [H, L, R, T, B] = [210, 64, 20, 24, 34];
  const [y0, y1] = [points[0]!.year, points.at(-1)!.year];
  const top = niceTop(Math.max(...points.map((p) => p.total)));
  const x = (year: number) => L + ((year - y0) / (y1 - y0 || 1)) * (W - L - R);
  const y = (n: number) => T + (1 - n / top) * (H - T - B);
  const near = (px: number) =>
    points.reduce(
      (best, p, i) => (Math.abs(x(p.year) - px) < Math.abs(x(points[best]!.year) - px) ? i : best),
      0,
    );
  const tip = at === null ? null : points[at];
  return (
    <figure className="chart" ref={box}>
      <figcaption>{t('pop.chart')}</figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t('pop.chartAlt', { from: y0, to: y1 })}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(near(((e.clientX - box.left) / box.width) * W));
        }}
        onPointerLeave={() => setAt(null)}
      >
        {[0, top / 2, top].map((n) => (
          <g key={n}>
            <line x1={L} x2={W - R} y1={y(n)} y2={y(n)} className="gridline" />
            <text x={L - 10} y={y(n) + 5} textAnchor="end">
              {num(Math.round(n))}
            </text>
          </g>
        ))}
        {[points[0]!, points.at(-1)!].map((p, i) => (
          <text key={i} x={x(p.year)} y={H - 8} textAnchor={i ? 'end' : 'start'}>
            {p.year}
          </text>
        ))}
        <path
          d={points.map((p, i) => `${i ? 'L' : 'M'}${x(p.year)} ${y(p.total)}`).join('')}
          className="line"
        />
        {points.map((p) => (
          <circle key={p.year} cx={x(p.year)} cy={y(p.total)} r={4.5} className="dot" />
        ))}
        {tip && (
          <g className="tip">
            <line x1={x(tip.year)} x2={x(tip.year)} y1={T} y2={H - B} />
            <text
              x={x(tip.year)}
              y={16}
              textAnchor={x(tip.year) < 140 ? 'start' : x(tip.year) > W - 120 ? 'end' : 'middle'}
            >
              {tip.year}: {num(tip.total)}
            </text>
          </g>
        )}
      </svg>
    </figure>
  );
}

function niceTop(max: number): number {
  const step = 10 ** Math.floor(Math.log10(max || 1));
  return [1, 2, 4, 5, 8, 10].map((k) => k * step).find((n) => n >= max) ?? max;
}
