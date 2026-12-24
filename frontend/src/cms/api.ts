import type { components } from '../shared/api.gen';

type S = components['schemas'];
export type Entity = S['CmsEntity'];
export type FieldDef = S['CmsField'];
export type L = S['CmsL'];
export type Item = S['ItemOut'];
export type ListItem = S['CmsItem'];
export type Citation = S['CmsCitation'];
export type Revision = S['CmsRevision'];
export type LookupRow = S['LookupRow'];
export type Session = S['SessionInfo'];
export type ErrorInfo = S['ErrorInfo'];
export type PopRow = S['CmsPopRow'];
export type Population = S['CmsPopulation'];
export type Tree = S['CmsTree'];
export type TreePerson = S['CmsTreePerson'];
export type TreeLink = S['CmsTreeLink'];
export type User = S['CmsUsersRow'];
export type UserSession = S['CmsUserSessionsRow'];
export type Invite = S['CmsInvite'];
export type Dashboard = S['Dashboard'];
export type AuditRow = S['CmsAuditPageRow'];
export type Draft = S['DraftOut'];
export type FileCopy = S['CmsFile'];
export type Upload = S['CmsUpload'];
export type Submission = S['SubmissionOut'];
export type MenuRow = S['CmsMenuRow'];
export type FieldTranslation = S['CmsFieldTranslation'];
export type Translations = S['CmsTranslations'];
export type Schemas = S;

export const BASE = '/api/cms/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly info: ErrorInfo,
  ) {
    super(info.code);
  }
}

export const infoOf = (e: unknown): ErrorInfo => (e instanceof ApiError ? e.info : { code: 'internal' });

let current: Session | null = null;
let askLogin: (() => Promise<Session>) | null = null;
let waiting: Promise<Session> | null = null;

/** Сеанс, от имени которого идут записи. */
export function setSession(s: Session | null) {
  current = s;
}

/** Кто покажет окно входа, если сеанс закончился посреди работы. */
export function onSessionLost(f: typeof askLogin) {
  askLogin = f;
}

function loginAgain(): Promise<Session> {
  // запросов, получивших 401, может быть несколько, а окно входа одно
  waiting ??= askLogin!().finally(() => {
    waiting = null;
  });
  return waiting;
}

/** В соседней вкладке вошли заново: берём её CSRF, но от чужого имени не пишем. */
async function refresh() {
  const s = await request<Session>('GET', '/auth/session', undefined, true);
  if (current?.id && s.id !== current.id) throw new ApiError(403, { code: 'other_user' });
  current = s;
}

async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const write = method !== 'GET';
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: write ? { 'Content-Type': 'application/json', 'X-CSRF-Token': current?.csrf ?? '' } : {},
      body: write ? JSON.stringify(body ?? {}) : null,
    });
  } catch {
    throw new ApiError(0, { code: 'network' });
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const info = (data as { error?: ErrorInfo } | null)?.error ?? { code: 'internal' };
  if (!retried && askLogin && (info.code === 'login_required' || info.code === 'code_required')) {
    current = await loginAgain();
    return request<T>(method, path, body, true);
  }
  if (!retried && info.code === 'bad_csrf') {
    await refresh();
    return request<T>(method, path, body, true);
  }
  throw new ApiError(res.status, info);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

/** Кусок файла. fetch не сообщает, сколько уже отправлено, поэтому XMLHttpRequest. */
export async function putBytes(
  path: string,
  body: Blob,
  onSent: (bytes: number) => void,
  signal: AbortSignal,
  retried = false,
): Promise<void> {
  const info = await new Promise<{ status: number; info: ErrorInfo | null }>((done) => {
    const x = new XMLHttpRequest();
    const stop = () => x.abort();
    signal.addEventListener('abort', stop);
    x.open('PUT', BASE + path);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('X-CSRF-Token', current?.csrf ?? '');
    x.upload.onprogress = (e) => onSent(e.loaded);
    x.onloadend = () => {
      signal.removeEventListener('abort', stop);
      if (x.status >= 200 && x.status < 300) return done({ status: x.status, info: null });
      let error: ErrorInfo = { code: x.status ? 'internal' : 'network' };
      try {
        error = (JSON.parse(x.responseText) as { error: ErrorInfo }).error;
      } catch {
        // ответа нет: обрыв связи
      }
      done({ status: x.status, info: error });
    };
    x.send(body);
  });
  if (!info.info) return;
  if (!retried && askLogin && info.info.code === 'login_required') {
    current = await loginAgain();
    return putBytes(path, body, onSent, signal, true);
  }
  throw new ApiError(info.status, info.info);
}
