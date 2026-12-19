// Nagebootste Supabase voor tests: echte Postgres (PGlite) met supabase/schema.sql,
// plus de paar onderdelen die Supabase zelf levert (auth.users, auth.uid(), rollen).
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export async function createDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text unique, password text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema);
  await db.exec(schema); // opnieuw uitvoeren moet mogen

  let lock = Promise.resolve();
  /** Voer uit als ingelogde gebruiker (of anoniem met uid = null). */
  const as = (uid, sql, params = []) => {
    const run = lock.then(async () => {
      await db.query("select set_config('test.uid', $1, false)", [uid || '']);
      await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`);
      try { return (await db.query(sql, params)).rows; } finally { await db.exec('reset role'); }
    });
    lock = run.catch(() => {});
    return run;
  };
  const addUser = async (email, password = 'geheim123') => {
    const id = randomUUID();
    await db.query('insert into auth.users (id, email, password) values ($1, $2, $3)', [id, email, password]);
    return id;
  };
  return { db, as, addUser };
}

const RPC = {
  me: ['select public.me() as r', []],
  pull: ['select public.pull($1::bigint) as r', ['since']],
  push_changes: ['select public.push_changes($1::jsonb) as r', ['changes']],
  heartbeat: ['select public.heartbeat($1, $2, $3::boolean, $4::boolean) as r', ['device', 'match', 'wants_manage', 'claim']],
  match_log: ['select public.match_log($1) as r', ['match']],
};

/** Verwerk /auth/v1/... en /rest/v1/rpc/... zoals Supabase dat doet. */
export function supabaseHandler({ db, as }) {
  const tokens = new Map();
  const session = (user) => {
    const access = randomUUID(), refresh = randomUUID();
    tokens.set(access, user.id);
    tokens.set('r:' + refresh, user);
    return { access_token: access, refresh_token: refresh, expires_in: 3600, user: { id: user.id, email: user.email } };
  };
  return async (req, res, body) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    const input = body ? JSON.parse(body) : {};
    const uid = tokens.get((req.headers.authorization || '').replace('Bearer ', ''));
    if (url.pathname === '/auth/v1/token') {
      let user;
      if (url.searchParams.get('grant_type') === 'password') {
        user = (await db.query('select id, email from auth.users where lower(email) = lower($1) and password = $2', [input.email, input.password])).rows[0];
      } else user = tokens.get('r:' + input.refresh_token);
      return user ? send(200, session(user)) : send(400, { error_description: 'Invalid login credentials' });
    }
    if (url.pathname === '/auth/v1/logout') return send(200, {});
    const name = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1];
    if (name && RPC[name]) {
      if (!uid) return send(401, { message: 'JWT ontbreekt' });
      const [sql, keys] = RPC[name];
      try {
        const rows = await as(uid, sql, keys.map((k) => (k === 'changes' ? JSON.stringify(input[k]) : input[k])));
        return send(200, rows[0].r);
      } catch (e) {
        return send(e.code === '42501' ? 403 : 400, { message: e.message, code: e.code });
      }
    }
    return send(404, { message: 'onbekend' });
  };
}
