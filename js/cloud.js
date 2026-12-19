// Kleine Supabase-client (inloggen en databasefuncties) zonder externe bibliotheek.
import * as config from './config.js';

const { SUPABASE_URL, SUPABASE_KEY } = config;
export const TEAM_EMAIL = config.TEAM_EMAIL ?? '';
/** De teamcode uit een geplakte teamlink, of de code zelf. */
export const teamCode = (text) => String(text).trim().replace(/^.*#team=/, '');

export const configured = !!(SUPABASE_URL && SUPABASE_KEY);
const SESSION = 'vv68-sessie';

export class CloudError extends Error {
  constructor(message, { offline = false, auth = false, denied = false } = {}) {
    super(message);
    Object.assign(this, { offline, auth, denied });
  }
}

export function session() {
  try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; }
}
const keep = (s) => {
  if (s) localStorage.setItem(SESSION, JSON.stringify(s)); else localStorage.removeItem(SESSION);
};

async function call(path, { body, token, method = 'POST' } = {}) {
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method,
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout?.(15000),
    });
  } catch {
    throw new CloudError('Geen verbinding.', { offline: true });
  }
  const json = await res.json().catch(() => null);
  if (res.ok) return json;
  const msg = json?.msg || json?.message || json?.error_description || `Fout ${res.status}`;
  if (res.status >= 500 || res.status === 429) throw new CloudError('De server is even niet bereikbaar.', { offline: true });
  throw new CloudError(msg, { auth: res.status === 401, denied: json?.message === 'geen_coach' });
}

const toSession = (r) => ({
  access: r.access_token, refresh: r.refresh_token,
  expires: Date.now() + r.expires_in * 1000, userId: r.user.id, email: r.user.email,
});

export async function signIn(email, password) {
  try {
    const r = await call('/auth/v1/token?grant_type=password', { body: { email: email.trim(), password } });
    keep(toSession(r));
  } catch (e) {
    if (e.offline) throw e;
    throw new CloudError('E-mailadres of wachtwoord klopt niet.');
  }
}

async function refresh() {
  const work = async () => {
    const s = session();
    if (!s) throw new CloudError('Niet ingelogd.', { auth: true });
    if (s.expires - Date.now() > 60000) return s; // ander tabblad was eerder
    try {
      const next = toSession(await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh } }));
      keep(next);
      return next;
    } catch (e) {
      if (e.offline) throw e;
      throw new CloudError('Log opnieuw in om te synchroniseren.', { auth: true });
    }
  };
  return navigator.locks ? navigator.locks.request(SESSION, work) : work();
}

async function authed(path, options) {
  let s = session();
  if (!s || s.expires - Date.now() < 60000) s = await refresh();
  return call(path, { ...options, token: s.access });
}

export const rpc = (name, args = {}) => authed(`/rest/v1/rpc/${name}`, { body: args });

export const changePassword = (password) => authed('/auth/v1/user', { method: 'PUT', body: { password } });

export async function signOut() {
  const s = session();
  keep(null);
  if (s) await call('/auth/v1/logout?scope=local', { token: s.access }).catch(() => {});
}
