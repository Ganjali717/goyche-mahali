import { CircleAlert } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { useI18n } from '../i18n';

export interface ControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': boolean | undefined;
  'aria-required': boolean | undefined;
}

interface FieldProps {
  label: ReactNode;
  help?: ReactNode;
  error?: string;
  required?: boolean;
  /** Несколько элементов под одной подписью: рисуем fieldset. */
  group?: boolean;
  children: (p: ControlProps) => ReactNode;
}

/** Подпись, подсказка и ошибка вокруг любого элемента ввода. */
export function Field({ label, help, error, required, group, children }: FieldProps) {
  const id = useId();
  const { t } = useI18n();
  const about = [help && `${id}h`, error && `${id}e`].filter(Boolean).join(' ');
  const name = (
    <>
      {label} {required && <small>({t('required')})</small>}
    </>
  );
  const inner = (
    <>
      {help && (
        <p className="help" id={`${id}h`}>
          {help}
        </p>
      )}
      {children({
        id,
        'aria-describedby': about || undefined,
        'aria-invalid': error ? true : undefined,
        'aria-required': required || undefined,
      })}
      {error && (
        <p className="error" id={`${id}e`}>
          <CircleAlert aria-hidden /> {error}
        </p>
      )}
    </>
  );
  const css = error ? 'field has-error' : 'field';
  return group ? (
    <fieldset className={css} aria-describedby={about || undefined}>
      <legend>{name}</legend>
      {inner}
    </fieldset>
  ) : (
    <div className={css}>
      <label htmlFor={id}>{name}</label>
      {inner}
    </div>
  );
}

type TextProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  label: string;
  value: string;
  onChange: (v: string) => void;
  help?: string;
  error?: string;
};

export function TextField({ label, value, onChange, help, error, ...rest }: TextProps) {
  return (
    <Field label={label} help={help} error={error}>
      {(p) => <input {...rest} {...p} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

export function PasswordField(props: Omit<TextProps, 'type'>) {
  const [shown, setShown] = useState(false);
  const { t } = useI18n();
  return (
    <>
      <TextField {...props} type={shown ? 'text' : 'password'} />
      <Check label={t('password.show')} checked={shown} onChange={setShown} />
    </>
  );
}

export function Check(props: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

export interface Choice {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export function Radios(props: {
  name: string;
  value: string;
  options: Choice[];
  onChange: (v: string) => void;
}) {
  return (
    <div className={props.options.some((o) => o.hint) ? 'radios tall' : 'radios'}>
      {props.options.map((o) => (
        <label key={o.value} className="check">
          <input
            type="radio"
            name={props.name}
            checked={props.value === o.value}
            disabled={o.disabled}
            onChange={() => props.onChange(o.value)}
          />
          <span>
            {o.label}
            {o.hint && <small>{o.hint}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}
