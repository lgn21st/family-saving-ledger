-- A fetch must belong to the current uninterrupted active period.
alter table public.investment_plan add column generation bigint not null default 0;
create function investment.advance_generation() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.generation := old.generation + 1;
  return new;
end;
$$;
create trigger investment_generation before update of state on public.investment_plan
for each row when (old.state is distinct from new.state)
execute function investment.advance_generation();

-- One fixed feed. Round IDs exceed the JavaScript safe integer range.
create table public.investment_quotes (
  round_id numeric(25,0) primary key check (round_id between 1 and 1208925819614629174706175),
  chain_id integer not null check (chain_id = 4663),
  proxy text not null check (proxy = '0x319724394d3a0e3669269846abe664cd621f9f6a'),
  decimals integer not null check (decimals = 8),
  answer numeric(78,0) not null check (answer > 0 and answer < 'Infinity'::numeric),
  block_number bigint not null check (block_number > 0),
  published_at timestamptz not null,
  observed_at timestamptz not null,
  check (isfinite(published_at) and isfinite(observed_at) and
         observed_at >= published_at and observed_at - published_at <= interval '24 hours')
);
alter table public.investment_quotes enable row level security;
revoke all on public.investment_quotes from public, anon, authenticated, service_role;

alter table public.investment_entries
  add column quote_round numeric(25,0) references public.investment_quotes(round_id),
  add column shares numeric(38,18),
  add constraint complete_fill check (
    (quote_round is null and shares is null) or
    (quote_round is not null and shares is not null and shares > 0 and shares < 'Infinity'::numeric)
  );
create index investment_pending on public.investment_entries(due_at) where quote_round is null;

-- Integer division in 10^-18 units avoids intermediate numeric division rounding.
create function investment.units(usd numeric, raw_price numeric)
returns numeric language sql immutable strict set search_path = '' as $$
  select div(2 * usd * 1e26 + raw_price, 2 * raw_price) * 1e-18
$$;

create function investment.week_open(ts timestamptz)
returns boolean language sql stable strict set search_path = '' as $$
  select extract(isodow from t) between 1 and 4
    or (extract(isodow from t) = 5 and t::time < time '17:00')
    or (extract(isodow from t) = 7 and t::time >= time '18:00')
  from (select ts at time zone 'America/New_York' as t) local_time
$$;

-- Only rollback tests replace this clock. No API accepts a caller-supplied settlement time.
create function investment.settlement_time() returns timestamptz
language sql volatile set search_path = '' as $$ select clock_timestamp() $$;

-- Internal only. session_verified covers special closures and both ends of the interval.
-- sequencer_ready includes the recovery grace period. Unknown signals fail closed.
create function investment.settle(
  expected_generation bigint, q public.investment_quotes, feed_name text,
  session_verified boolean, oracle_paused boolean, sequencer_ready boolean
) returns integer language plpgsql set search_path = '' as $$
declare
  current_time_utc timestamptz;
  previous public.investment_quotes;
  filled integer;
begin
  perform 1 from public.investment_plan
    where state = 'active' and generation = expected_generation for update;
  if not found or exists (select from investment.restore_guard) then return 0; end if;
  current_time_utc := investment.settlement_time();
  if not (q is not null) or not isfinite(q.published_at) or not isfinite(q.observed_at)
     or feed_name is distinct from 'RHSPY / USD'
     or session_verified is not true or oracle_paused is not false or sequencer_ready is not true
     or q.published_at > q.observed_at or q.observed_at > current_time_utc
     or current_time_utc - q.published_at > interval '24 hours'
     or not investment.week_open(current_time_utc) or not investment.week_open(q.published_at)
  then return 0; end if;

  select * into previous from public.investment_quotes where round_id = q.round_id;
  if found and (previous.answer, previous.published_at, previous.chain_id, previous.proxy, previous.decimals)
    is distinct from (q.answer, q.published_at, q.chain_id, q.proxy, q.decimals) then
    raise exception 'Conflicting investment quote round';
  end if;
  select * into previous from public.investment_quotes order by round_id desc limit 1;
  if found and (q.round_id < previous.round_id or q.published_at < previous.published_at
    or q.block_number < previous.block_number) then return 0; end if;

  insert into public.investment_quotes select (q).* on conflict (round_id) do nothing;
  update public.investment_entries
    set quote_round = q.round_id, shares = investment.units(amount_usd, q.answer)
    where quote_round is null and due_at <= q.published_at;
  get diagnostics filled = row_count;
  return filled;
end;
$$;

create view investment.positions as
with totals as (
  select a.child_id, a.period,
    coalesce(sum(e.amount_usd) filter (where e.quote_round is null), 0) pending_usd,
    coalesce(sum(e.amount_usd) filter (where e.quote_round is not null), 0) invested_usd,
    coalesce(sum(e.shares), 0) shares
  from public.investment_accounts a left join public.investment_entries e
    on e.child_id = a.child_id and e.period = a.period
  group by a.child_id
), marked as (
  select totals.*, q.published_at, q.answer * 1e-8 price_usd,
    case when shares > 0 then round(shares * q.answer * 1e-8, 2) end value_usd
  from totals left join (select * from public.investment_quotes order by round_id desc limit 1) q on true
)
select marked.*, value_usd - invested_usd profit_usd from marked;

revoke all on investment.positions from public, anon, authenticated, service_role;
revoke all on all functions in schema investment from public, anon, authenticated, service_role;
