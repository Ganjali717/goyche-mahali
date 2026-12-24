import { useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import type { Change } from '../lib/merge';
import { Btn, Dialog } from './base';
import { Radios } from './Field';

interface Props {
  by: string;
  changes: Change[];
  label: (key: string) => string;
  view: (key: string, value: unknown) => ReactNode;
  onApply: (pick: Record<string, 'mine' | 'theirs'>) => void;
  onClose: () => void;
}

/** Материал тем временем сохранил кто-то ещё. Что менял только один, берётся само; спорное выбирает человек. */
export function ConflictDialog({ by, changes, label, view, onApply, onClose }: Props) {
  const { t } = useI18n();
  const who = by || t('someone');
  const [pick, setPick] = useState<Record<string, 'mine' | 'theirs'>>(() =>
    Object.fromEntries(changes.map((c) => [c.key, c.by === 'theirs' ? 'theirs' : 'mine'])),
  );
  const both = changes.some((c) => c.by === 'both');
  return (
    <Dialog title={t('conflict.title')} wide onClose={onClose}>
      <p>{t(both ? 'conflict.text' : 'conflict.easy', { who })}</p>
      {changes.map((c) => (
        <fieldset key={c.key} className="conflict">
          <legend>
            {label(c.key)} <small>{t(`conflict.by.${c.by}`, { who })}</small>
          </legend>
          <div className="versions">
            <div>
              <small>{t('conflict.mine')}</small>
              <div>{view(c.key, c.mine)}</div>
            </div>
            <div>
              <small>{t('conflict.theirs', { who })}</small>
              <div>{view(c.key, c.theirs)}</div>
            </div>
          </div>
          <Radios
            name={`conflict-${c.key}`}
            value={pick[c.key]!}
            onChange={(v) => setPick({ ...pick, [c.key]: v as 'mine' | 'theirs' })}
            options={[
              { value: 'mine', label: t('conflict.takeMine') },
              { value: 'theirs', label: t('conflict.takeTheirs', { who }) },
            ]}
          />
        </fieldset>
      ))}
      <div className="row end">
        <Btn onClick={onClose}>{t('conflict.later')}</Btn>
        <Btn kind="main" onClick={() => onApply(pick)}>
          {t('conflict.apply')}
        </Btn>
      </div>
    </Dialog>
  );
}
