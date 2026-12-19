-- V en V '68 2 — Coach-app: database voor Supabase.
-- Plak dit hele bestand in de Supabase SQL Editor en klik op "Run". Opnieuw uitvoeren mag.

-- ---------- Tabellen ----------
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null
);

create table if not exists public.coaches (
  user_id uuid primary key references auth.users (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  name text not null,
  email text not null,
  active boolean not null default true
);

create table if not exists public.invites (
  email text primary key,
  team_id uuid not null references public.teams (id) on delete cascade,
  name text not null
);

create sequence if not exists public.record_seq;

-- Alle teamgegevens: instellingen, seizoenen, spelers, wedstrijden en gebeurtenissen.
create table if not exists public.records (
  team_id uuid not null references public.teams (id) on delete cascade,
  kind text not null check (kind in ('settings', 'season', 'player', 'match', 'event')),
  id text not null check (length(id) between 1 and 80),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 65536),
  version integer not null default 1,
  deleted boolean not null default false,
  seq bigint not null,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (team_id, kind, id)
);
create index if not exists records_seq on public.records (team_id, seq);

-- Logboek: wie heeft wat aangepast.
create table if not exists public.changes (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams (id) on delete cascade,
  kind text not null,
  record_id text not null,
  match_id text,
  action text not null,
  detail text,
  user_id uuid,
  at timestamptz not null default now()
);
create index if not exists changes_match on public.changes (team_id, match_id, id desc);

-- Wie is er nu met welke wedstrijd bezig.
create table if not exists public.presence (
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id text not null,
  team_id uuid not null references public.teams (id) on delete cascade,
  match_id text not null,
  managing boolean not null default false,
  seen_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

-- ---------- Wie ben ik ----------
create or replace function public.my_team() returns uuid
language sql stable security definer set search_path = '' as $$
  select team_id from public.coaches where user_id = auth.uid() and active
$$;

-- ---------- Beveiliging (Row Level Security) ----------
alter table public.teams enable row level security;
alter table public.coaches enable row level security;
alter table public.invites enable row level security;
alter table public.records enable row level security;
alter table public.changes enable row level security;
alter table public.presence enable row level security;

-- Niemand mag rechtstreeks schrijven; alleen lezen van het eigen team.
revoke all on public.teams, public.coaches, public.invites, public.records, public.changes, public.presence from anon, authenticated;
grant select on public.teams, public.coaches, public.records, public.changes, public.presence to authenticated;

drop policy if exists eigen_team on public.teams;
create policy eigen_team on public.teams for select to authenticated using (id = public.my_team());
drop policy if exists eigen_team on public.coaches;
create policy eigen_team on public.coaches for select to authenticated using (team_id = public.my_team());
drop policy if exists eigen_team on public.records;
create policy eigen_team on public.records for select to authenticated using (team_id = public.my_team());
drop policy if exists eigen_team on public.changes;
create policy eigen_team on public.changes for select to authenticated using (team_id = public.my_team());
drop policy if exists eigen_team on public.presence;
create policy eigen_team on public.presence for select to authenticated using (team_id = public.my_team());
-- public.invites heeft bewust geen policy: alleen de beheerder (SQL Editor) ziet uitnodigingen.

-- ---------- Functies voor de app ----------
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('userId', c.user_id, 'name', c.name, 'teamId', c.team_id, 'teamName', t.name)
  from public.coaches c join public.teams t on t.id = c.team_id
  where c.user_id = auth.uid() and c.active
$$;

-- Nieuwe en gewijzigde gegevens ophalen.
create or replace function public.pull(since bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t uuid := public.my_team();
begin
  if t is null then raise exception 'geen_coach' using errcode = '42501'; end if;
  return jsonb_build_object(
    'now', floor(extract(epoch from clock_timestamp()) * 1000),
    'coaches', (select coalesce(jsonb_object_agg(user_id, name), '{}'::jsonb) from public.coaches where team_id = t),
    'records', (select coalesce(jsonb_agg(to_jsonb(r) - 'team_id' order by r.seq), '[]'::jsonb) from (
      select * from public.records where team_id = t and seq > since order by seq limit 1000) r)
  );
end $$;

-- Wijzigingen opslaan. Een wijziging lukt alleen als de coach de laatste versie had
-- (anders 'conflict'). Opnieuw versturen van dezelfde wijziging is onschadelijk.
create or replace function public.push_changes(changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := public.my_team();
  c jsonb;
  r public.records%rowtype;
  results jsonb := '[]'::jsonb;
  v_kind text; v_id text; v_data jsonb; v_del boolean; v_base integer; v_status text; v_action text;
begin
  if t is null then raise exception 'geen_coach' using errcode = '42501'; end if;
  if jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 500 then
    raise exception 'ongeldige_invoer' using errcode = '22023';
  end if;
  -- Eén schrijver per team tegelijk, zodat niemand een wijziging mist.
  perform pg_advisory_xact_lock(hashtextextended(t::text, 0));

  for c in select * from jsonb_array_elements(changes) loop
    v_kind := c->>'kind'; v_id := c->>'id'; v_data := c->'data';
    v_del := coalesce((c->>'deleted')::boolean, false);
    v_base := coalesce((c->>'base')::integer, 0);
    v_status := 'ok'; v_action := null;

    select * into r from public.records where team_id = t and kind = v_kind and id = v_id;
    if not found then
      insert into public.records (team_id, kind, id, data, deleted, seq, updated_by)
      values (t, v_kind, v_id, v_data, v_del, nextval('public.record_seq'), auth.uid())
      returning * into r;
      v_action := 'toegevoegd';
    elsif r.data = v_data and r.deleted = v_del then
      null; -- al opgeslagen
    elsif r.version = v_base then
      v_action := case when v_del then 'verwijderd' when r.deleted then 'teruggezet' else 'gewijzigd' end;
      update public.records set data = v_data, deleted = v_del, version = r.version + 1,
        seq = nextval('public.record_seq'), updated_at = now(), updated_by = auth.uid()
      where team_id = t and kind = v_kind and id = v_id
      returning * into r;
    else
      v_status := 'conflict';
    end if;

    if v_action is not null then
      insert into public.changes (team_id, kind, record_id, match_id, action, detail, user_id)
      values (t, v_kind, v_id,
        case v_kind when 'match' then v_id when 'event' then v_data->>'matchId' end,
        v_action, case v_kind when 'event' then v_data->>'type' end, auth.uid());
    end if;
    results := results || jsonb_build_array((to_jsonb(r) - 'team_id') || jsonb_build_object('status', v_status));
  end loop;
  return results;
end $$;

-- Aanwezigheid melden. `claim` neemt het beheer van de wedstrijd over.
create or replace function public.heartbeat(device text, match text, wants_manage boolean, claim boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t uuid := public.my_team(); mine boolean;
begin
  if t is null then raise exception 'geen_coach' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(t::text || match, 1));
  delete from public.presence where team_id = t and seen_at < now() - interval '1 day';
  if claim then
    update public.presence set managing = false where team_id = t and match_id = match;
  end if;
  mine := wants_manage and (claim or not exists (
    select 1 from public.presence p where p.team_id = t and p.match_id = match and p.managing
      and p.seen_at > now() - interval '45 seconds' and not (p.user_id = auth.uid() and p.device_id = device)));
  insert into public.presence (user_id, device_id, team_id, match_id, managing, seen_at)
  values (auth.uid(), left(device, 80), t, match, mine, now())
  on conflict (user_id, device_id) do update
    set team_id = excluded.team_id, match_id = excluded.match_id, managing = excluded.managing, seen_at = now();
  return jsonb_build_object('managing', mine, 'others', (
    select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'managing', p.managing)), '[]'::jsonb)
    from public.presence p join public.coaches c on c.user_id = p.user_id
    where p.team_id = t and p.match_id = match and p.seen_at > now() - interval '45 seconds'
      and not (p.user_id = auth.uid() and p.device_id = device)));
end $$;

-- Geschiedenis van een wedstrijd: wie deed wat.
create or replace function public.match_log(match text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb) from (
    select l.id, l.kind, l.action, l.detail, l.at, coalesce(c.name, 'Onbekend') as name
    from public.changes l left join public.coaches c on c.user_id = l.user_id
    where l.team_id = public.my_team() and l.match_id = match
    order by l.id desc limit 40) x
$$;

revoke execute on function public.my_team(), public.me(), public.pull(bigint), public.push_changes(jsonb),
  public.heartbeat(text, text, boolean, boolean), public.match_log(text) from public, anon;
grant execute on function public.my_team(), public.me(), public.pull(bigint), public.push_changes(jsonb),
  public.heartbeat(text, text, boolean, boolean), public.match_log(text) to authenticated;

-- ---------- Beheer (alleen via de SQL Editor) ----------
-- Coach uitnodigen:   select public.invite_coach('naam@voorbeeld.nl', 'Voornaam');
create or replace function public.invite_coach(p_email text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare t uuid; u uuid; e text := lower(trim(p_email));
begin
  select id into t from public.teams order by name limit 1;
  insert into public.invites (email, team_id, name) values (e, t, p_name)
    on conflict (email) do update set name = excluded.name, team_id = excluded.team_id;
  select id into u from auth.users where lower(email) = e;
  if u is null then
    return 'Uitgenodigd. Maak nu het account aan via Authentication > Users > Add user.';
  end if;
  insert into public.coaches (user_id, team_id, name, email) values (u, t, p_name, e)
    on conflict (user_id) do update set name = excluded.name, active = true, team_id = excluded.team_id;
  return 'Coach heeft toegang.';
end $$;

-- Toegang intrekken:  select public.remove_coach('naam@voorbeeld.nl');
create or replace function public.remove_coach(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.invites where email = lower(trim(p_email));
  update public.coaches set active = false where email = lower(trim(p_email));
  return case when found then 'Toegang ingetrokken.' else 'Geen coach met dit e-mailadres.' end;
end $$;

revoke execute on function public.invite_coach(text, text), public.remove_coach(text) from public, anon, authenticated;

-- Een nieuw account van een uitgenodigd e-mailadres wordt automatisch coach.
create or replace function public.link_invited_coach() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.coaches (user_id, team_id, name, email)
  select new.id, i.team_id, i.name, i.email from public.invites i where i.email = lower(new.email)
  on conflict (user_id) do nothing;
  return new;
end $$;
revoke execute on function public.link_invited_coach() from public, anon, authenticated;

drop trigger if exists link_invited_coach on auth.users;
create trigger link_invited_coach after insert on auth.users
  for each row execute function public.link_invited_coach();

-- ---------- Het team ----------
insert into public.teams (name) select 'V en V ''68 2' where not exists (select 1 from public.teams);
