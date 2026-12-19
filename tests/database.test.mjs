// Test van supabase/schema.sql: toegang, versies, dubbele verzending en logboek.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './supabase-sim.mjs';

const sim = await createDatabase();
const { db, as, addUser } = sim;
await db.query("select public.invite_coach('anne@test.nl', 'Anne')");
await db.query("select public.invite_coach('bram@test.nl', 'Bram')");
const anne = await addUser('anne@test.nl');
const bram = await addUser('Bram@test.nl');
const vreemde = await addUser('iemand@elders.nl');

const rpc = async (uid, sql, params) => (await as(uid, sql, params))[0].r;
const push = (uid, changes) => rpc(uid, 'select public.push_changes($1::jsonb) as r', [JSON.stringify(changes)]);
const pull = (uid, since = 0) => rpc(uid, 'select public.pull($1::bigint) as r', [since]);
const change = (id, data, base = 0, kind = 'match', deleted = false) => ({ kind, id, data, base, deleted });

test('uitgenodigde coaches worden gekoppeld, vreemden niet', async () => {
  assert.equal((await rpc(anne, 'select public.me() as r')).name, 'Anne');
  assert.equal((await rpc(bram, 'select public.me() as r')).teamName, "V en V '68 2");
  assert.equal(await rpc(vreemde, 'select public.me() as r'), null);
});

test('zonder toegang valt er niets te lezen of te schrijven', async () => {
  await push(anne, [change('m1', { id: 'm1', opponent: 'A' })]);
  await assert.rejects(pull(vreemde), /geen_coach/);
  await assert.rejects(push(vreemde, [change('x', {})]), /geen_coach/);
  assert.deepEqual(await as(vreemde, 'select * from public.records'), []);
  assert.deepEqual(await as(vreemde, 'select * from public.coaches'), []);
  await assert.rejects(as(null, 'select * from public.records'), /permission denied/);
  await assert.rejects(as(null, "select public.pull(0)"), /permission denied/);
});

test('rechtstreeks schrijven en beheerfuncties zijn geblokkeerd voor de app', async () => {
  await assert.rejects(as(anne, "update public.records set data = '{}'"), /permission denied/);
  await assert.rejects(as(anne, 'delete from public.records'), /permission denied/);
  await assert.rejects(as(anne, "insert into public.coaches select gen_random_uuid(), id, 'x', 'x' from public.teams"), /permission denied/);
  await assert.rejects(as(anne, "select public.invite_coach('x@y.nl', 'x')"), /permission denied/);
  await assert.rejects(as(anne, 'select * from public.invites'), /permission denied/);
});

test('versiecontrole: verouderde wijziging geeft een conflict en overschrijft niets', async () => {
  const [first] = await push(anne, [change('m2', { opponent: 'A' })]);
  assert.equal(first.version, 1);
  const [second] = await push(bram, [change('m2', { opponent: 'B' }, 1)]);
  assert.deepEqual([second.status, second.version], ['ok', 2]);
  const [stale] = await push(anne, [change('m2', { opponent: 'C' }, 1)]);
  assert.deepEqual([stale.status, stale.data.opponent, stale.updated_by], ['conflict', 'B', bram]);
  const [again] = await push(anne, [change('m2', { opponent: 'A2' }, 0)]);
  assert.equal(again.status, 'conflict');
});

test('dezelfde wijziging twee keer versturen geeft geen dubbele registratie', async () => {
  const goal = change('e1', { id: 'e1', matchId: 'm2', type: 'doelpunt' }, 0, 'event');
  await push(anne, [goal]);
  const [retry] = await push(anne, [goal]);
  assert.deepEqual([retry.status, retry.version], ['ok', 1]);
  const rows = (await pull(anne)).records.filter((r) => r.id === 'e1');
  assert.equal(rows.length, 1);
});

test('ophalen vanaf een cursor geeft alleen nieuwe wijzigingen', async () => {
  const all = await pull(anne);
  const cursor = all.records.at(-1).seq;
  assert.equal((await pull(bram, cursor)).records.length, 0);
  await push(bram, [change('m2', { opponent: 'B' }, 2, 'match', true)]);
  const next = await pull(anne, cursor);
  assert.deepEqual(next.records.map((r) => [r.id, r.deleted]), [['m2', true]]);
  assert.equal(next.coaches[bram], 'Bram');
});

test('logboek toont wie wat deed', async () => {
  const log = await rpc(anne, 'select public.match_log($1) as r', ['m2']);
  assert.deepEqual(log.map((l) => [l.name, l.action]), [['Bram', 'verwijderd'], ['Anne', 'toegevoegd'], ['Bram', 'gewijzigd'], ['Anne', 'toegevoegd']]);
});

test('beheer van een wedstrijd: één tegelijk, met overnemen', async () => {
  const beat = (uid, device, claim = false) => rpc(uid, 'select public.heartbeat($1, $2, true, $3) as r', [device, 'm9', claim]);
  assert.equal((await beat(anne, 'a')).managing, true);
  const second = await beat(bram, 'b');
  assert.equal(second.managing, false);
  assert.deepEqual(second.others, [{ name: 'Anne', managing: true }]);
  assert.equal((await beat(bram, 'b', true)).managing, true);
  assert.equal((await beat(anne, 'a')).managing, false);
});

test('ingetrokken coach verliest direct de toegang', async () => {
  await db.query("select public.remove_coach('bram@test.nl')");
  await assert.rejects(pull(bram), /geen_coach/);
  assert.equal((await pull(anne)).records.length > 0, true);
});
