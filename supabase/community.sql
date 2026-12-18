-- Fastmerkel community storage (Supabase / Postgres).
--
-- Run once in the Supabase SQL editor (Project -> SQL Editor -> New query).
-- The browser talks to the two RPC functions below with the public anon key:
--   community_list(p_voter)        -> the ranked list with likes and "mine"
--   community_vote(p_voter, p_ops) -> applies queued votes atomically and
--                                     returns the fresh list
--
-- Everything else stays private: RLS is enabled without policies and all
-- table privileges are revoked from anon/authenticated. The functions run as
-- SECURITY DEFINER, validate every input and are the only allowed entry point.

create table if not exists public.community_pairs (
  id text primary key,
  parts jsonb not null,
  t bigint not null
);

create table if not exists public.community_votes (
  pair_id text not null references public.community_pairs(id) on delete cascade,
  voter text not null check (voter ~ '^[a-z0-9]{4,12}$'),
  created_at timestamptz not null default now(),
  primary key (pair_id, voter)
);

create index if not exists community_votes_pair_id_idx on public.community_votes (pair_id);

alter table public.community_pairs enable row level security;
alter table public.community_votes enable row level security;

revoke all on table public.community_pairs from public, anon, authenticated;
revoke all on table public.community_votes from public, anon, authenticated;

-- Words are 1-13 lowercase letters (German umlauts and ß allowed), same rule
-- as WORD_RE in web/assets/community.js. Never trust what the browser sends.
create or replace function public.community_parts_ok(p_parts jsonb)
returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(p_parts) is distinct from 'array' then false
    when jsonb_array_length(p_parts) <> 2 then false
    else coalesce((
      select bool_and(
        case
          when jsonb_typeof(w) = 'array' and jsonb_array_length(w) = 2 then
            coalesce((w->>0) ~ '^[a-zäöüß]{1,13}$', false)
            and coalesce((w->>1) ~ '^[a-zäöüß]{1,13}$', false)
          else false
        end
      )
      from jsonb_array_elements(p_parts) w
    ), false)
  end;
$$;

-- Same canonical id as canonicalId() in the client: the two compound words,
-- sorted and joined. Keeps the "wahnplagen" spelling so blocking/comparison
-- works on the compound forms.
create or replace function public.community_id(p_parts jsonb)
returns text
language sql immutable
as $$
  select string_agg(x, '|' order by x)
  from (
    select (w->>0) || (w->>1) as x
    from jsonb_array_elements(p_parts) w
  ) s;
$$;

create or replace function public.community_list(p_voter text)
returns table (id text, parts jsonb, t bigint, likes int, mine boolean)
language sql stable security definer set search_path = public
as $$
  select p.id, p.parts, p.t,
         count(v.voter)::int as likes,
         coalesce(bool_or(v.voter = coalesce(p_voter, '')), false) as mine
  from public.community_pairs p
  join public.community_votes v on v.pair_id = p.id
  group by p.id, p.parts, p.t
  order by count(v.voter) desc, p.t desc, p.id
  limit 500;
$$;

create or replace function public.community_vote(p_voter text, p_ops jsonb)
returns table (id text, parts jsonb, t bigint, likes int, mine boolean)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  op jsonb;
  v_parts jsonb;
  v_id text;
  v_count int;
begin
  if p_voter is null or p_voter !~ '^[a-z0-9]{4,12}$' then
    raise exception 'invalid voter';
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then
    raise exception 'invalid ops';
  end if;
  v_count := jsonb_array_length(p_ops);
  if v_count > 100 then
    raise exception 'too many ops';
  end if;

  for op in select jsonb_array_elements(p_ops) loop
    v_parts := op->'parts';
    if not public.community_parts_ok(v_parts) then
      raise exception 'invalid parts';
    end if;
    if coalesce(op->>'d', '') not in ('1', '-1') then
      raise exception 'invalid delta';
    end if;
    v_id := public.community_id(v_parts);

    if op->>'d' = '1' then
      insert into public.community_pairs (id, parts, t)
      values (v_id, v_parts, floor(extract(epoch from now()) * 1000)::bigint)
      on conflict (id) do nothing;
      insert into public.community_votes (pair_id, voter)
      values (v_id, p_voter)
      on conflict (pair_id, voter) do nothing;
    else
      delete from public.community_votes
      where pair_id = v_id and voter = p_voter;
      delete from public.community_pairs p
      where p.id = v_id
        and not exists (select 1 from public.community_votes v where v.pair_id = p.id);
    end if;
  end loop;

  return query select * from public.community_list(p_voter);
end;
$$;

revoke all on function public.community_parts_ok(jsonb) from public;
revoke all on function public.community_id(jsonb) from public;
revoke all on function public.community_list(text) from public;
revoke all on function public.community_vote(text, jsonb) from public;

grant execute on function public.community_list(text) to anon;
grant execute on function public.community_vote(text, jsonb) to anon;
