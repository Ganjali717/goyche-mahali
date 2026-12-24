import { Copy, Crown, KeyRound, Link as LinkIcon, MonitorX, Pencil, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, infoOf, type ErrorInfo, type Invite, type User, type UserSession } from '../api';
import { errorText, useI18n, type Key } from '../i18n';
import { useSession } from '../session';
import { Async, Btn, Confirm, Dialog, Note, Page, useLoad, useWhen } from '../ui/base';
import { Check, Field, PasswordField, Radios, TextField } from '../ui/Field';
import { SessionList } from '../ui/SessionList';
import { useToast } from '../ui/toast';

const ROLES = ['admin', 'editor', 'author', 'moderator', 'translator'];

type Action = 'edit' | 'invite' | 'code' | 'sessions' | 'owner';

export function UsersPage() {
  const { t } = useI18n();
  const users = useLoad('users', () => api.get<User[]>('/users'));
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<{ link: string; name: string } | null>(null);
  const [open, setOpen] = useState<{ user: User; action: Action } | null>(null);
  const close = () => setOpen(null);
  const done = () => {
    close();
    users.reload();
  };
  const user = open?.user;
  return (
    <Page
      title={t('nav.users')}
      actions={
        <Btn kind="main" icon={UserPlus} onClick={() => setInviting(true)}>
          {t('users.invite')}
        </Btn>
      }
    >
      <Async of={users}>
        {(list) => (
          <ul className="users">
            {list.map((u) => (
              <UserCard key={u.id} user={u} onAction={(action) => setOpen({ user: u, action })} />
            ))}
          </ul>
        )}
      </Async>
      {inviting && (
        <UserForm
          title={t('users.invite')}
          onClose={() => setInviting(false)}
          onSave={async (v) => {
            const out = await api.post<Invite>('/users', { email: v.email, name: v.name, role: v.role });
            setInviting(false);
            setLink({ link: out.link, name: v.name });
            users.reload();
          }}
        />
      )}
      {link && <InviteLink {...link} onClose={() => setLink(null)} />}
      {user && open.action === 'edit' && (
        <UserForm
          title={t('users.edit')}
          user={user}
          onClose={close}
          onSave={async (v) => {
            await api.put(`/users/${user.id}`, { name: v.name, role: v.role, active: v.active });
            done();
          }}
        />
      )}
      {user && open.action === 'invite' && (
        <Ask
          title={`${t('users.newLink')}: ${user.name}`}
          text={t('users.newLinkText')}
          yes={t('users.newLink')}
          onClose={close}
          run={async () => {
            const out = await api.post<Invite>(`/users/${user.id}/invite`);
            setLink({ link: out.link, name: user.name });
            done();
          }}
        />
      )}
      {user && open.action === 'code' && (
        <Ask
          title={`${t('users.resetCode')}: ${user.name}`}
          text={t('users.resetCodeText')}
          yes={t('users.resetCode')}
          onClose={close}
          run={async () => {
            await api.post(`/users/${user.id}/reset-code`);
            done();
          }}
        />
      )}
      {user && open.action === 'sessions' && <Sessions user={user} onClose={done} />}
      {user && open.action === 'owner' && <Transfer user={user} onClose={close} />}
    </Page>
  );
}

function UserCard({ user: u, onAction }: { user: User; onAction: (a: Action) => void }) {
  const { t, code } = useI18n();
  const { me, can } = useSession();
  const when = useWhen();
  const locked = u.role === 'owner' || u.id === me.id; // сервер всё равно откажет
  const state = !u.active ? 'off' : !u.has_password ? 'invited' : !u.has_totp ? 'noCode' : 'on';
  const btn = (action: Action, icon: typeof Copy, label: Key) => (
    <Btn icon={icon} aria-label={`${t(label)}: ${u.name}`} onClick={() => onAction(action)}>
      {t(label)}
    </Btn>
  );
  return (
    <li className="box">
      <h2>
        {u.name} {u.id === me.id && <small>({t('users.you')})</small>}
      </h2>
      <p>
        {u.email}
        <br />
        <strong>{code('role', u.role)}</strong>: {code('roleText', u.role)}
        <br />
        <span className={`tag u-${state}`}>{t(`users.state.${state}`)}</span>{' '}
        <small>{u.last_login_at ? t('users.last', { when: when(u.last_login_at) }) : t('users.never')}</small>
      </p>
      {locked ? (
        <p className="help">{t(u.id === me.id ? 'users.self' : 'users.owner')}</p>
      ) : (
        <div className="row">
          {btn('edit', Pencil, 'users.edit')}
          {btn('invite', LinkIcon, 'users.newLink')}
          {u.has_totp && btn('code', KeyRound, 'users.resetCode')}
          {u.sessions > 0 && btn('sessions', MonitorX, 'users.sessions')}
          {can('ownership') && u.active && u.has_totp && btn('owner', Crown, 'users.transfer')}
        </div>
      )}
    </li>
  );
}

function UserForm(props: {
  title: string;
  user?: User;
  onSave: (v: { email: string; name: string; role: string; active: boolean }) => Promise<void>;
  onClose: () => void;
}) {
  const { user } = props;
  const i18n = useI18n();
  const { t, err, code } = i18n;
  const [form, setForm] = useState({
    email: user?.email ?? '',
    name: user?.name ?? '',
    role: user?.role ?? 'author',
    active: user?.active ?? true,
  });
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await props.onSave(form);
    } catch (x) {
      setError(infoOf(x));
      setBusy(false);
    }
  };
  const field = (name: string) => error?.fields?.[name] && err(error.fields[name]);
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <form className="stack" noValidate onSubmit={(e) => void submit(e)}>
        <TextField
          label={t('users.name')}
          required
          autoComplete="off"
          error={field('name')}
          value={form.name}
          onChange={(name) => setForm({ ...form, name })}
        />
        {!user && (
          <TextField
            label={t('login.email')}
            type="email"
            required
            autoComplete="off"
            error={field('email')}
            value={form.email}
            onChange={(email) => setForm({ ...form, email })}
          />
        )}
        <Field label={t('users.role')} error={field('role')} group>
          {(p) => (
            <Radios
              name={p.id}
              value={form.role}
              onChange={(role) => setForm({ ...form, role })}
              options={ROLES.map((r) => ({ value: r, label: code('role', r), hint: code('roleText', r) }))}
            />
          )}
        </Field>
        {user && (
          <>
            <Check
              label={t('users.active')}
              checked={form.active}
              onChange={(active) => setForm({ ...form, active })}
            />
            {(!form.active || form.role !== user.role) && <Note kind="warn">{t('users.willLogout')}</Note>}
          </>
        )}
        {error && !error.fields && (
          <Note kind="bad" live>
            {errorText(i18n, error)}
          </Note>
        )}
        <div className="row end">
          <Btn onClick={props.onClose}>{t('cancel')}</Btn>
          <Btn type="submit" kind="main" busy={busy}>
            {t(user ? 'save' : 'users.makeLink')}
          </Btn>
        </div>
      </form>
    </Dialog>
  );
}

function InviteLink(props: { link: string; name: string; onClose: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog title={t('users.linkTitle')}>
      <p>{t('users.linkText', { name: props.name })}</p>
      <Field label={t('users.link')}>
        {(p) => <input {...p} readOnly value={props.link} onFocus={(e) => e.target.select()} />}
      </Field>
      <Note kind="warn">{t('users.linkOnce')}</Note>
      <div className="row end">
        <Btn onClick={props.onClose}>{t('close')}</Btn>
        <Btn
          kind="main"
          icon={Copy}
          onClick={() => void navigator.clipboard.writeText(props.link).then(() => setCopied(true))}
        >
          {t(copied ? 'copied' : 'copy')}
        </Btn>
      </div>
    </Dialog>
  );
}

function Ask(props: {
  title: string;
  text: string;
  yes: string;
  run: () => Promise<void>;
  onClose: () => void;
}) {
  const { fail } = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Confirm
      title={props.title}
      text={<p>{props.text}</p>}
      yes={props.yes}
      busy={busy}
      onClose={props.onClose}
      onYes={() => {
        setBusy(true);
        props.run().catch((e: unknown) => {
          fail(e);
          setBusy(false);
        });
      }}
    />
  );
}

function Sessions({ user, onClose }: { user: User; onClose: () => void }) {
  const { t } = useI18n();
  const { say, fail } = useToast();
  const loaded = useLoad(String(user.id), () => api.get<UserSession[]>(`/users/${user.id}/sessions`));
  const closeAll = () =>
    api.post(`/users/${user.id}/close-sessions`).then(() => {
      say(t('sessions.allClosed', { name: user.name }));
      onClose();
    }, fail);
  return (
    <Dialog title={`${t('users.sessions')}: ${user.name}`} onClose={onClose}>
      <Async of={loaded}>{(list) => <SessionList list={list} />}</Async>
      <div className="row end">
        <Btn kind="main" icon={MonitorX} onClick={() => void closeAll()}>
          {t('sessions.closeAll')}
        </Btn>
      </div>
    </Dialog>
  );
}

function Transfer({ user, onClose }: { user: User; onClose: () => void }) {
  const i18n = useI18n();
  const { t, err } = i18n;
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/ownership', { user_id: user.id, password });
      window.location.reload(); // права сменились: меню и кнопки собираются заново
    } catch (x) {
      setError(infoOf(x));
      setBusy(false);
    }
  };
  const code = error?.fields?.password ?? error?.fields?.user;
  return (
    <Dialog title={`${t('users.transfer')}: ${user.name}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <Note kind="warn">{t('users.transferText', { name: user.name })}</Note>
        <PasswordField
          label={t('users.yourPassword')}
          autoComplete="current-password"
          required
          error={code && err(code)}
          value={password}
          onChange={setPassword}
        />
        {error && !error.fields && (
          <Note kind="bad" live>
            {errorText(i18n, error)}
          </Note>
        )}
        <div className="row end">
          <Btn onClick={onClose}>{t('cancel')}</Btn>
          <Btn type="submit" kind="main" icon={Crown} busy={busy}>
            {t('users.transfer')}
          </Btn>
        </div>
      </form>
    </Dialog>
  );
}
