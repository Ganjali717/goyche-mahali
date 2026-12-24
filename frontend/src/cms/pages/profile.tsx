import { useState, type FormEvent } from 'react';
import { api, infoOf, type ErrorInfo, type UserSession } from '../api';
import { errorText, useI18n } from '../i18n';
import { useSession } from '../session';
import { Async, Btn, Note, Page, useLoad } from '../ui/base';
import { PasswordField, TextField } from '../ui/Field';
import { LangSwitch } from '../ui/LangSwitch';
import { SessionList } from '../ui/SessionList';
import { useToast } from '../ui/toast';

export function ProfilePage() {
  const { t, code } = useI18n();
  const { me } = useSession();
  const { say, fail } = useToast();
  const sessions = useLoad('me', () => api.get<UserSession[]>('/me/sessions'));
  return (
    <Page title={t('profile.title')}>
      <section className="box narrow">
        <h2>{me.name}</h2>
        <p>
          {me.email}
          <br />
          {code('role', me.role)}: {code('roleText', me.role)}
        </p>
        <h3>{t('lang')}</h3>
        <LangSwitch />
      </section>
      <section className="box narrow">
        <h2>{t('password.change')}</h2>
        <PasswordForm />
      </section>
      <section className="box narrow">
        <h2>{t('sessions.mine')}</h2>
        <p>{t('sessions.text')}</p>
        <Async of={sessions}>
          {(list) => (
            <SessionList
              list={list}
              current={me.session_id}
              onClose={(id) => {
                api.del(`/me/sessions/${id}`).then(() => {
                  say(t('sessions.closed'));
                  sessions.reload();
                }, fail);
              }}
            />
          )}
        </Async>
      </section>
    </Page>
  );
}

function PasswordForm() {
  const i18n = useI18n();
  const { t, err } = i18n;
  const { me } = useSession();
  const { say } = useToast();
  const [form, setForm] = useState({ old: '', next: '', again: '' });
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = error?.code === 'mismatch';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.next !== form.again) return setError({ code: 'mismatch' });
    setBusy(true);
    setError(null);
    try {
      await api.post('/me/password', { old_password: form.old, password: form.next });
      setForm({ old: '', next: '', again: '' });
      say(t('password.changed'));
    } catch (x) {
      setError(infoOf(x));
    } finally {
      setBusy(false);
    }
  };
  const field = (name: string) => error?.fields?.[name] && err(error.fields[name], { n: 200 });
  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      {/* менеджеру паролей нужно знать, чей это пароль */}
      <input type="hidden" name="username" autoComplete="username" value={me.email} />
      <TextField
        label={t('password.old')}
        type="password"
        autoComplete="current-password"
        required
        error={field('old_password')}
        value={form.old}
        onChange={(old) => setForm({ ...form, old })}
      />
      <PasswordField
        label={t('password.new')}
        help={t('password.help')}
        autoComplete="new-password"
        required
        error={field('password')}
        value={form.next}
        onChange={(next) => setForm({ ...form, next })}
      />
      <TextField
        label={t('password.again')}
        type="password"
        autoComplete="new-password"
        required
        error={mismatch ? t('password.mismatch') : undefined}
        value={form.again}
        onChange={(again) => setForm({ ...form, again })}
      />
      {error && !error.fields && !mismatch && (
        <Note kind="bad" live>
          {errorText(i18n, error)}
        </Note>
      )}
      <Btn type="submit" kind="main" busy={busy}>
        {t('password.save')}
      </Btn>
    </form>
  );
}
