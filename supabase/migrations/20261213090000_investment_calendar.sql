-- No cron or external price source in phase 2A. Only postgres can operate the plan.
create schema investment;
revoke all on schema investment from public, anon, authenticated, service_role;

-- Environment-local interlock. Never copied with the public ledger.
create table investment.restore_guard (locked boolean primary key check (locked));

create table public.investment_plan (
  singleton boolean primary key default true check (singleton),
  state text not null default 'disabled' check (state in ('disabled','active','paused')),
  enabled_at timestamptz,
  check ((state = 'disabled') = (enabled_at is null))
);
insert into public.investment_plan default values;

create table public.investment_accounts (
  child_id uuid primary key references public.app_users(id) on delete restrict,
  opened_at timestamptz not null,
  timezone text not null,
  period integer not null default 1 check (period > 0)
);

-- Pending gifts only. Later settlement must preserve the per-day uniqueness across periods.
create table public.investment_entries (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.investment_accounts(child_id) on delete restrict,
  period integer not null check (period > 0),
  source text not null default 'gift' check (source = 'gift'),
  family_day date not null,
  due_at timestamptz not null,
  amount_usd numeric(12,2) not null default 5 check (amount_usd = 5),
  unique (child_id, family_day)
);

alter table public.investment_plan enable row level security;
alter table public.investment_accounts enable row level security;
alter table public.investment_entries enable row level security;
revoke all on public.investment_plan, public.investment_accounts, public.investment_entries
  from public, anon, authenticated, service_role;

create function investment.due_time(opened timestamptz, zone_name text, day_key date)
returns timestamptz language sql stable strict set search_path = '' as $$
  select greatest(opened, (day_key + time '08:00') at time zone zone_name)
$$;

create function investment.book_gifts()
returns integer language plpgsql set search_path = '' as $$
declare
  inserted integer;
  as_of timestamptz;
begin
  perform 1 from public.investment_plan where state = 'active' for update;
  if not found or exists (select from investment.restore_guard) then return 0; end if;
  as_of := clock_timestamp();

  -- Each account has a contiguous prefix of days. Resume at the first missing tail day.
  insert into public.investment_entries(child_id, period, family_day, due_at)
  select a.child_id, a.period, d.day_key, investment.due_time(a.opened_at, a.timezone, d.day_key)
  from public.investment_accounts a
  cross join lateral (
    select coalesce(max(e.family_day) + 1, (a.opened_at at time zone a.timezone)::date) as first_day
    from public.investment_entries e where e.child_id = a.child_id
  ) tail
  cross join lateral generate_series(0, (as_of at time zone a.timezone)::date - tail.first_day) offset_days(n)
  cross join lateral (select tail.first_day + offset_days.n as day_key) d
  where investment.due_time(a.opened_at, a.timezone, d.day_key) <= as_of
  order by a.child_id, d.day_key
  on conflict (child_id, family_day) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

create function investment.change_plan(action text)
returns public.investment_plan language plpgsql set search_path = '' as $$
declare
  plan public.investment_plan;
  zone_name text;
begin
  -- Serialize first enrollment with child insertion and archival before locking the plan.
  if action = 'enable' then lock table public.app_users in share row exclusive mode; end if;
  select * into strict plan from public.investment_plan for update;
  if exists (select from investment.restore_guard) then raise exception 'Restored investment ledger is frozen'; end if;
  if action = 'enable' then
    if plan.state <> 'disabled' then return plan; end if;
    select timezone into strict zone_name from public.settings where id = '00000000-0000-0000-0000-000000000001';
    perform clock_timestamp() at time zone zone_name;
    update public.investment_plan set state = 'active', enabled_at = clock_timestamp() returning * into plan;
    insert into public.investment_accounts(child_id, opened_at, timezone)
    select id, greatest(plan.enabled_at, created_at), zone_name from public.app_users
    where role = 'child' and is_active order by id;
  elsif action in ('pause','resume') and plan.state <> 'disabled' then
    update public.investment_plan set state = case when action = 'pause' then 'paused' else 'active' end
    returning * into plan;
  else
    raise exception 'Invalid investment plan transition';
  end if;
  if plan.state = 'active' then perform investment.book_gifts(); end if;
  return plan;
end;
$$;

create function investment.child_lifecycle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  plan public.investment_plan;
  zone_name text;
begin
  if tg_op = 'UPDATE' and old.role = 'child' and old.is_active
     and (new.role <> 'child' or not new.is_active) then
    if exists (select from public.investment_accounts where child_id = old.id) then
      raise exception 'Child has an ongoing investment plan';
    end if;
    return new;
  end if;
  if new.role <> 'child' or not new.is_active then return new; end if;
  select * into strict plan from public.investment_plan for update;
  if plan.state = 'disabled' or exists (select from investment.restore_guard) then return new; end if;
  select timezone into strict zone_name from public.settings where id = '00000000-0000-0000-0000-000000000001';
  perform clock_timestamp() at time zone zone_name;
  -- Open even while paused so the joining day and timezone are retained.
  insert into public.investment_accounts(child_id, opened_at, timezone)
  values (new.id, greatest(plan.enabled_at, new.created_at), zone_name)
  on conflict (child_id) do nothing;
  if plan.state = 'active' then perform investment.book_gifts(); end if;
  return new;
end;
$$;

create trigger investment_child_lifecycle after insert or update of is_active, role on public.app_users
for each row execute function investment.child_lifecycle();
revoke all on all functions in schema investment from public, anon, authenticated, service_role;
