import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { api, infoOf, type Citation, type Entity, type Item } from '../api';
import { errorText, useI18n } from '../i18n';
import { emptyWork, settleFact, toData, type Values } from '../lib/form';
import { useSession } from '../session';
import { Btn, Dialog, Note } from './base';
import { EntityFields } from './EntityFields';
import { Field, Radios, TextField, type ControlProps } from './Field';
import { RefPicker } from './RefPicker';

/** Поиск источника; если его ещё нет, он создаётся тут же, не уходя со страницы. */
export function SourcePicker(props: {
  value: number | null;
  label: string;
  control: ControlProps;
  onChange: (id: number | null, title: string) => void;
}) {
  const { t } = useI18n();
  const { entity, canWrite } = useSession();
  const [title, setTitle] = useState<string | null>(null);
  const source = entity('source')!;
  return (
    <>
      <RefPicker
        {...props}
        entity="source"
        createLabel={t('source.new')}
        onCreate={canWrite(source) ? setTitle : undefined}
      />
      {title !== null && (
        <NewSource
          entity={source}
          title={title}
          onClose={() => setTitle(null)}
          onDone={(it) => {
            setTitle(null);
            props.onChange(it.id, it.title);
          }}
        />
      )}
    </>
  );
}

function NewSource(props: {
  entity: Entity;
  title: string;
  onClose: () => void;
  onDone: (it: Item) => void;
}) {
  const { entity } = props;
  const i18n = useI18n();
  const { t } = i18n;
  const { canPublish } = useSession();
  const [form, setForm] = useState<Values>(() => emptyWork(entity, { title: props.title }).data);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      let it = await api.post<Item>('/content/source', {
        version: 0,
        data: toData(entity, form),
        fact: '',
        citations: [],
      });
      // неопубликованный источник сайт не показывает, а редактор ждёт, что ссылка на него видна сразу
      if (canPublish)
        it = await api.post<Item>(`/content/source/${it.id}/status`, {
          version: it.version,
          status: 'published',
        });
      props.onDone(it);
    } catch (e) {
      const info = infoOf(e);
      setErrors(info.fields ?? {});
      setProblem(errorText(i18n, info));
      setBusy(false);
    }
  };
  return (
    <Dialog title={t('source.new')} onClose={props.onClose}>
      {problem && (
        <Note kind="bad" live>
          {problem}
        </Note>
      )}
      <EntityFields
        entity={entity}
        form={form}
        labels={{}}
        errors={errors}
        only={['title', 'kind', 'author', 'year', 'publisher', 'url', 'archive_ref']}
        onChange={(name, v) => setForm((f) => ({ ...f, [name]: v }))}
      />
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" busy={busy} onClick={() => void save()}>
          {t('source.create')}
        </Btn>
      </div>
    </Dialog>
  );
}

interface Props {
  /** Нет материала: источник ставится целиком (новый человек в дереве). */
  entity?: Entity;
  citations: Citation[];
  fact: string;
  error?: string;
  onChange: (v: { citations: Citation[]; fact: string }) => void;
}

/** Источники и статус факта вместе: одно без другого сервер не примет. */
export function Sources({ entity, citations, fact, error, onChange }: Props) {
  const { t, l, err } = useI18n();
  const name = useId();
  const settled = settleFact(fact, citations.length);
  const disputed = settled === 'disputed';
  const put = (list: Citation[]) => onChange({ citations: list, fact });
  const edit = (i: number, set: Partial<Citation>) =>
    put(citations.map((c, k) => (k === i ? { ...c, ...set } : c)));
  return (
    <section className="box" id="sources">
      <h2>{t('cites.title')}</h2>
      <p>{t('cites.why')}</p>
      {error && <Note kind="bad">{err(error, { n: 2000 })}</Note>}
      {citations.map((c, i) => (
        <div key={i} className="cite">
          <Field label={t('cites.source', { n: i + 1 })}>
            {(control) => (
              <SourcePicker
                control={control}
                value={c.source_id}
                label={c.source_title ?? ''}
                // «Убрать» у выбранного источника убирает всю строку: пустая ссылка смысла не имеет
                onChange={(id, title) =>
                  id
                    ? edit(i, { source_id: id, source_title: title })
                    : put(citations.filter((_, k) => k !== i))
                }
              />
            )}
          </Field>
          <div className="pair">
            <TextField
              label={t('cites.page')}
              help={t('cites.pageHelp')}
              maxLength={100}
              value={c.page}
              onChange={(page) => edit(i, { page })}
            />
            {entity && (
              <Field label={t('cites.field')} help={t('cites.fieldHelp')}>
                {(p) => (
                  <select {...p} value={c.field} onChange={(e) => edit(i, { field: e.target.value })}>
                    <option value="">{t('cites.whole')}</option>
                    {entity.fields
                      .filter((f) => !f.readOnly && f.kind !== 'slug')
                      .map((f) => (
                        <option key={f.name} value={f.name}>
                          {l(f.label)}
                        </option>
                      ))}
                  </select>
                )}
              </Field>
            )}
          </div>
          {(disputed || c.claim) && (
            <Field label={t('cites.claim')} help={t('cites.claimHelp')}>
              {(p) => (
                <textarea
                  {...p}
                  rows={2}
                  maxLength={1000}
                  value={c.claim}
                  onChange={(e) => edit(i, { claim: e.target.value })}
                />
              )}
            </Field>
          )}
          <Btn kind="quiet" icon={Trash2} onClick={() => put(citations.filter((_, k) => k !== i))}>
            {t('cites.remove')}
          </Btn>
        </div>
      ))}
      <AddSource
        key={citations.length}
        first={citations.length === 0}
        onAdd={(id, title) =>
          put([...citations, { source_id: id, source_title: title, field: '', page: '', claim: '' }])
        }
      />
      <Field label={t('fact.title')} group>
        {() => (
          <Radios
            name={name}
            value={settled}
            onChange={(v) => onChange({ citations, fact: v })}
            options={[
              { value: 'yoxlanilir', label: t('fact.yoxlanilir'), hint: t('fact.hint.yoxlanilir') },
              {
                value: 'verified',
                label: t('fact.verified'),
                hint: t(citations.length ? 'fact.hint.verified' : 'fact.need1'),
                disabled: citations.length < 1,
              },
              {
                value: 'disputed',
                label: t('fact.disputed'),
                hint: t(citations.length > 1 ? 'fact.hint.disputed' : 'fact.need2'),
                disabled: citations.length < 2,
              },
            ]}
          />
        )}
      </Field>
    </section>
  );
}

function AddSource({ first, onAdd }: { first: boolean; onAdd: (id: number, title: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(first);
  if (!open)
    return (
      <Btn icon={Plus} onClick={() => setOpen(true)}>
        {t('cites.add')}
      </Btn>
    );
  return (
    <Field label={t('cites.find')} help={t('cites.findHelp')}>
      {(control) => (
        <SourcePicker
          control={control}
          value={null}
          label=""
          onChange={(id, title) => id && onAdd(id, title)}
        />
      )}
    </Field>
  );
}
