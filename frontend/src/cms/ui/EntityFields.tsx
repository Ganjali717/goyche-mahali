import { Plus, X } from 'lucide-react';
import { lazy, Suspense, useId, useState } from 'react';
import type { Entity, FieldDef } from '../api';
import { useI18n } from '../i18n';
import { isProtected, type Values } from '../lib/form';
import { slugify } from '../lib/slug';
import { Btn, Loading, Note } from './base';
import { Check, Field, Radios, type ControlProps } from './Field';
import { MediaPicker } from './media';
import { RefPicker } from './RefPicker';

const RichText = lazy(() => import('./RichText'));

interface Props {
  entity: Entity;
  form: Values;
  labels: Record<string, string>;
  errors: Record<string, string>;
  onChange: (name: string, value: unknown, label?: string) => void;
  /** Показать только эти поля, в этом порядке. */
  only?: string[];
  hide?: string[];
  id?: number;
}

const LIFE = ['living', 'consent_by', 'consent_on'];

/** Поля любого материала по описанию из /schema. */
export function EntityFields(props: Props) {
  const { entity, only } = props;
  const { t } = useI18n();
  const fields = only
    ? only.flatMap((n) => entity.fields.find((f) => f.name === n) ?? [])
    : entity.fields.filter((f) => !f.readOnly && !props.hide?.includes(f.name));
  const life = entity.name === 'person' && !only;
  return fields.map((f) => {
    if (!life || !LIFE.includes(f.name)) return <OneField key={f.name} {...props} field={f} />;
    if (f.name !== 'living') return null;
    const hidden = isProtected(props.form);
    return (
      <section key="life" className="box life">
        <h2>{t('life.title')}</h2>
        <p>{t('life.text')}</p>
        {fields
          .filter((x) => LIFE.includes(x.name))
          .map((x) => (
            <OneField key={x.name} {...props} field={x} />
          ))}
        <Note kind={hidden ? 'warn' : 'info'}>{t(hidden ? 'life.hidden' : 'life.shown')}</Note>
      </section>
    );
  });
}

function OneField({ entity, form, labels, errors, onChange, id, field: f }: Props & { field: FieldDef }) {
  const { t, l, err } = useI18n();
  const code = errors[f.name];
  const error = code && err(code, { min: f.min ?? '', max: f.max ?? '', n: f.maxLen ?? '' });
  const value = form[f.name];
  const set = (v: unknown, label?: string) => onChange(f.name, v, label);
  const text = String(value ?? '');
  const radios = f.kind === 'enum' && (f.options?.length ?? 0) <= 4;
  let help = f.help ? l(f.help) : undefined;
  if (f.kind === 'tags') help = t('tags.help');

  if (f.kind === 'bool')
    return (
      <Field label={l(f.label)} help={help} error={error} group>
        {() => <Check label={t('yes')} checked={value === true} onChange={set} />}
      </Field>
    );

  const input = (p: ControlProps) => {
    switch (f.kind) {
      case 'area':
        return (
          <textarea {...p} rows={3} maxLength={f.maxLen} value={text} onChange={(e) => set(e.target.value)} />
        );
      case 'rich':
        return (
          <Suspense fallback={<Loading />}>
            <RichText control={p} label={l(f.label)} value={text} onChange={set} />
          </Suspense>
        );
      case 'enum':
        return radios ? (
          <Radios
            name={p.id}
            value={text}
            onChange={set}
            options={f.options!.map((o) => ({ value: o.value, label: l(o.label) }))}
          />
        ) : (
          <select {...p} value={text} onChange={(e) => set(e.target.value)}>
            {!f.options?.some((o) => o.value === '') && <option value="">{t('choose')}</option>}
            {f.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {l(o.label)}
              </option>
            ))}
          </select>
        );
      case 'ref':
        if (f.ref === 'media')
          return (
            <MediaPicker
              control={p}
              value={(value as number | null) ?? null}
              label={labels[f.name] ?? ''}
              onChange={set}
            />
          );
        return (
          <RefPicker
            control={p}
            entity={f.ref!}
            value={(value as number | null) ?? null}
            label={labels[f.name] ?? ''}
            exclude={f.ref === entity.name ? id : undefined}
            onChange={set}
          />
        );
      case 'tags':
        return <Tags control={p} value={Array.isArray(value) ? (value as string[]) : []} onChange={set} />;
      case 'date':
        return (
          <input {...p} type="date" className="short" value={text} onChange={(e) => set(e.target.value)} />
        );
      case 'int':
      case 'float':
        return (
          <input
            {...p}
            className="short"
            inputMode={f.kind === 'int' ? 'numeric' : 'decimal'}
            autoComplete="off"
            value={text}
            onChange={(e) => set(e.target.value)}
          />
        );
      case 'slug':
        return <SlugInput control={p} entity={entity} form={form} value={text} onChange={set} />;
      default:
        return (
          <input
            {...p}
            maxLength={f.maxLen}
            autoComplete="off"
            value={text}
            onChange={(e) => set(e.target.value)}
          />
        );
    }
  };
  return (
    <Field label={l(f.label)} help={help} error={error} required={f.required} group={radios}>
      {input}
    </Field>
  );
}

/** Пустой адрес сервер заполнит сам: показываем, каким он будет. */
function SlugInput(props: {
  control: ControlProps;
  entity: Entity;
  form: Values;
  value: string;
  onChange: (v: string) => void;
}) {
  const { entity, form, value } = props;
  const source = entity.fields.find((f) => f.name === 'name_az' || f.name === 'title_az');
  const auto = slugify(String(form[source?.name ?? ''] ?? ''));
  const [before] = (entity.path ?? '').split('{slug}');
  return (
    <div className="slug">
      <span aria-hidden>{before}</span>
      <input
        {...props.control}
        autoComplete="off"
        spellCheck={false}
        placeholder={auto}
        value={value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  );
}

function Tags(props: { control: ControlProps; value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const listId = useId();
  const add = () => {
    const next = text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (next.length) props.onChange([...new Set([...props.value, ...next])]);
    setText('');
  };
  return (
    <div>
      {props.value.length > 0 && (
        <ul className="chips" id={listId}>
          {props.value.map((v) => (
            <li key={v}>
              {v}
              <button
                type="button"
                aria-label={`${t('clear')}: ${v}`}
                onClick={() => props.onChange(props.value.filter((x) => x !== v))}
              >
                <X aria-hidden /> <span>{t('clear')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row tight">
        <input
          {...props.control}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={add} // набрали и пошли дальше, не нажав «Добавить»: слово не должно пропасть
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            add();
          }}
        />
        <Btn icon={Plus} onClick={add}>
          {t('add')}
        </Btn>
      </div>
    </div>
  );
}
