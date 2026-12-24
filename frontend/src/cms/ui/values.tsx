import { Fragment, useEffect, useState } from 'react';
import { api, type Citation, type Entity, type FieldDef, type Item } from '../api';
import { useI18n } from '../i18n';
import { diffText, htmlText } from '../lib/diff';
import { CITES, FACT } from '../lib/form';
import { day } from '../lib/format';

const titles = new Map<string, Promise<string>>();

/** В версиях лежат номера ссылок. Человеку нужен заголовок. */
export function RefTitle({ entity, id, known }: { entity: string; id: number; known?: string }) {
  const [title, setTitle] = useState(known ?? '');
  useEffect(() => {
    if (known) return setTitle(known);
    const key = `${entity}/${id}`;
    if (!titles.has(key))
      titles.set(
        key,
        api.get<Item>(`/content/${key}`).then(
          (it) => it.title,
          () => `№ ${id}`,
        ),
      );
    let alive = true;
    void titles.get(key)!.then((x) => alive && setTitle(x));
    return () => {
      alive = false;
    };
  }, [entity, id, known]);
  return title || '…';
}

/** Значение поля словами. html показывается как текст: на экране сравнения оформление только мешает. */
export function useFieldText() {
  const { t, l } = useI18n();
  return (f: FieldDef, v: unknown): string => {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
    if (f.kind === 'bool') return t(v ? 'yes' : 'no');
    if (f.kind === 'enum') {
      const o = f.options?.find((x) => x.value === v);
      return o ? l(o.label) : String(v);
    }
    if (f.kind === 'tags') return (v as string[]).join(', ');
    if (f.kind === 'date') return day(String(v));
    if (f.kind === 'rich') return htmlText(String(v));
    return String(v);
  };
}

/** Подпись части материала: поля, статуса факта или списка источников. */
export function usePartLabel(entity: Entity) {
  const { t, l } = useI18n();
  return (key: string) => {
    if (key === FACT) return t('fact.title');
    if (key === CITES) return t('cites.title');
    const f = entity.fields.find((x) => x.name === key);
    return f ? l(f.label) : key;
  };
}

/** Одна часть материала для чтения. */
export function PartView(props: {
  entity: Entity;
  part: string;
  value: unknown;
  labels?: Record<string, string>;
}) {
  const { entity, part, value, labels } = props;
  const { t, code } = useI18n();
  const text = useFieldText();
  if (part === FACT) return code('fact', String(value));
  if (part === CITES) return <CitesView entity={entity} list={(value as Citation[] | undefined) ?? []} />;
  const f = entity.fields.find((x) => x.name === part);
  if (!f) return String(value ?? '');
  if (f.kind === 'ref' && value)
    return <RefTitle entity={f.ref!} id={Number(value)} known={labels?.[part]} />;
  const s = text(f, value);
  if (!s) return <span className="none">{t('empty')}</span>;
  return <span className="pre">{s}</span>;
}

export function CitesView({ entity, list }: { entity: Entity; list: Citation[] }) {
  const { t, l } = useI18n();
  if (!list.length) return <span className="none">{t('cites.none')}</span>;
  return (
    <ul className="cites-view">
      {list.map((c, i) => {
        const f = entity.fields.find((x) => x.name === c.field);
        return (
          <li key={i}>
            <RefTitle entity="source" id={c.source_id} known={c.source_title} />
            {c.page && `, ${c.page}`}
            {f && ` (${l(f.label)})`}
            {c.claim && <q>{c.claim}</q>}
          </li>
        );
      })}
    </ul>
  );
}

/** Было и стало. В тексте подсвечены слова, остальное показано двумя строками. */
export function PartDiff(props: {
  entity: Entity;
  part: string;
  before: unknown;
  after: unknown;
  labels?: Record<string, string>;
}) {
  const { entity, part, before, after, labels } = props;
  const { t } = useI18n();
  const text = useFieldText();
  const f = entity.fields.find((x) => x.name === part);
  if (f && ['text', 'area', 'rich', 'slug'].includes(f.kind) && before && after) {
    const [a, b] = [text(f, before), text(f, after)];
    return a === b ? <p className="none">{t('diff.style')}</p> : <TextDiff a={a} b={b} />;
  }
  return (
    <div className="was-now">
      <div>
        <small>{t('diff.was')}</small>
        <del>
          <PartView entity={entity} part={part} value={before} />
        </del>
      </div>
      <div>
        <small>{t('diff.now')}</small>
        <ins>
          <PartView entity={entity} part={part} value={after} labels={labels} />
        </ins>
      </div>
    </div>
  );
}

function TextDiff({ a, b }: { a: string; b: string }) {
  return (
    <p className="pre diff">
      {diffText(a, b).map((x, i) =>
        x.op === 'add' ? (
          <ins key={i}>{x.text}</ins>
        ) : x.op === 'del' ? (
          <del key={i}>{x.text}</del>
        ) : (
          <Fragment key={i}>{x.text}</Fragment>
        ),
      )}
    </p>
  );
}
