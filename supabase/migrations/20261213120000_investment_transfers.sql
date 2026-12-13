-- One receipt per savings movement. Gift uniqueness spans periods, not personal orders.
alter table public.transactions add column investment_kind text
  check (investment_kind in ('contribution','payout'));
alter table public.investment_entries
  drop constraint investment_entries_child_id_family_day_key,
  drop constraint investment_entries_source_check,
  drop constraint investment_entries_amount_usd_check,
  add column transaction_id uuid unique references public.transactions(id) on delete restrict,
  add constraint investment_source check (
    (source='gift' and transaction_id is null and amount_usd=5) or
    (source in ('contribution','payout') and transaction_id is not null
      and amount_usd > 0 and amount_usd < 'Infinity'::numeric
      and (source <> 'payout' or quote_round is not null))
  );
create unique index investment_gift_day on public.investment_entries(child_id,family_day) where source='gift';
create unique index investment_payout_period on public.investment_entries(child_id,period) where source='payout';

create function investment.protect_movement() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op <> 'INSERT' and old.investment_kind is not null then
    raise exception 'Investment movement is read-only';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.investment_kind is not null and (tg_op <> 'INSERT' or current_user <> 'postgres') then
    raise exception 'Investment movement is read-only';
  end if;
  return new;
end $$;
create trigger investment_movement before insert or update or delete on public.transactions
for each row execute function investment.protect_movement();

create function investment.protect_account() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.transactions t join public.investment_entries e on e.transaction_id=t.id
    where t.account_id=old.id and ((e.quote_round is null and not new.is_active) or new.owner_child_id <> old.owner_child_id
      or new.currency <> old.currency)) then
    raise exception 'Investment account link is still required';
  end if;
  return new;
end $$;
create trigger investment_account_guard before update of is_active,owner_child_id,currency on public.accounts
for each row execute function investment.protect_account();

create or replace function investment.book_gifts()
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
    from public.investment_entries e where e.child_id = a.child_id and e.source = 'gift'
  ) tail
  cross join lateral generate_series(0, (as_of at time zone a.timezone)::date - tail.first_day) offset_days(n)
  cross join lateral (select tail.first_day + offset_days.n as day_key) d
  where investment.due_time(a.opened_at, a.timezone, d.day_key) <= as_of
  order by a.child_id, d.day_key
  on conflict (child_id, family_day) where source = 'gift' do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

create function investment.receipt(actor uuid,request uuid) returns jsonb language sql stable set search_path='' set timezone='UTC' as $$
  select jsonb_build_object('transaction',t.id,'request',request,'child',e.child_id,'account',t.account_id,
    'kind',e.source,'period',e.period,'currency',t.currency,'local',t.amount,'usd',e.amount_usd,
    'shares',case when e.source='payout' then e.shares::text end,'round',case when e.source='payout' then e.quote_round::text end,'due',e.due_at)
  from public.transactions t join public.investment_entries e on e.transaction_id=t.id
  where t.created_by=actor and t.request_id=request
$$;

-- Only the trusted backend supplies a newly verified observation on each preview and commit.
-- No public RPC accepts a price. The operator supplies only the two agreed money amounts.
create function investment.transfer(
  actor uuid, child uuid, account uuid, kind text, local_amount numeric, usd numeric,
  request uuid, preview jsonb default null, observation public.investment_quotes default null,
  fetch_generation bigint default null, session_verified boolean default null,
  oracle_paused boolean default null, sequencer_ready boolean default null
) returns jsonb language plpgsql set search_path=pg_catalog,public set timezone='UTC' as $$
declare
  a public.accounts;
  inv public.investment_accounts;
  pos investment.positions;
  previous public.transactions;
  plan public.investment_plan;
  stamp timestamptz;
  due_day date;
  due timestamptz;
  tx uuid;
  quote_id numeric;
  quantity numeric;
  terms jsonb;
  inputs jsonb := jsonb_build_array(kind,child,account,local_amount,usd,preview);
begin
  if request is null or not public.is_active_parent(actor) then raise exception 'Invalid investment actor or request'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ledger-request:'||actor::text||':'||request::text,0));
  select * into previous from public.transactions where created_by=actor and request_id=request;
  if found then
    if previous.request_input is distinct from inputs then raise exception 'Request mismatch'; end if;
    return investment.receipt(actor,request);
  end if;
  if local_amount is null or not (local_amount > 0 and local_amount < 1e10 and round(local_amount,2)=local_amount)
     or kind is null or kind not in ('contribution','payout') then raise exception 'Invalid movement'; end if;
  perform 1 from public.app_users where id=actor and role='parent' and is_active for share;
  if not found then raise exception 'Inactive parent'; end if;
  perform 1 from public.app_users where id=child and role='child' and is_active for share;
  if not found then raise exception 'Inactive child'; end if;
  select * into strict a from public.accounts where id=account and owner_child_id=child and is_active for update;
  select * into strict plan from public.investment_plan for update;
  if plan.state <> 'active' or exists(select from investment.restore_guard) then raise exception 'Investment unavailable'; end if;
  select * into strict inv from public.investment_accounts where child_id=child for update;
  stamp := investment.settlement_time();
  due_day := (stamp at time zone inv.timezone)::date;

  if kind='contribution' then
    if usd is null or not (usd>0 and usd<1e10 and round(usd,2)=usd) or preview is not null
      then raise exception 'Invalid USD amount'; end if;
    if public.get_account_balance(account)<local_amount then raise exception 'Insufficient balance'; end if;
    due_day := due_day+1;
    due := investment.due_time(inv.opened_at,inv.timezone,due_day);
  else
    if usd is not null or fetch_generation is distinct from plan.generation or
       not (observation is not null) or session_verified is not true or oracle_paused is not false
       or sequencer_ready is not true or observation.observed_at < stamp - interval '60 seconds'
       or observation.observed_at > stamp or observation.published_at > observation.observed_at
       or stamp-observation.published_at > interval '24 hours'
       or not investment.week_open(stamp) or not investment.week_open(observation.published_at)
    then raise exception 'Fresh verified observation required'; end if;
    perform investment.book_gifts();
    perform investment.settle(fetch_generation,observation,'RHSPY / USD',session_verified,oracle_paused,sequencer_ready);
    select round_id into quote_id from public.investment_quotes order by round_id desc limit 1;
    select * into strict pos from investment.positions where child_id=child;
    stamp := investment.settlement_time();
    if (stamp at time zone inv.timezone)::date <> due_day or
       (investment.due_time(inv.opened_at,inv.timezone,due_day)<=stamp and not exists(
          select from public.investment_entries where child_id=child and source='gift' and family_day=due_day))
       or stamp-observation.observed_at > interval '60 seconds' or stamp-observation.published_at > interval '24 hours'
       or not investment.week_open(stamp) or quote_id is distinct from observation.round_id or pos.pending_usd<>0 or pos.shares<=0
       or pos.value_usd<=0 or observation.block_number < (select block_number from public.investment_quotes where round_id=quote_id)
    then raise exception 'Position not ready'; end if;
    quantity := pos.shares;
    usd := pos.value_usd;
    due := observation.published_at;
    terms := jsonb_build_object('child',child,'account',account,'currency',a.currency,
      'local',local_amount,'period',inv.period,'shares',quantity::text,'round',quote_id::text,
      'usd',usd,'generation',plan.generation,'price',pos.price_usd::text,'published',due,
      'request',request,'actor',actor,'observed',observation.observed_at);
    if preview is null then return terms; end if;
    if (preview - 'observed') is distinct from (terms - 'observed')
       or (preview->>'observed') is null or stamp-(preview->>'observed')::timestamptz > interval '5 minutes'
        or (preview->>'observed')::timestamptz >= observation.observed_at then raise exception 'Preview changed'; end if;
  end if;

  insert into public.transactions(account_id,type,amount,currency,note,created_by,is_void,
    request_id,request_input,investment_kind,created_at)
  values(account,case when kind='contribution' then 'withdrawal' else 'deposit' end,
    local_amount,a.currency,usd::text||' USD · SPY',actor,false,request,inputs,kind,stamp)
  returning id into tx;
  insert into public.investment_entries(child_id,period,source,family_day,due_at,amount_usd,transaction_id,quote_round,shares)
    values(child,inv.period,kind,due_day,due,usd,tx,quote_id,quantity);
  if kind='payout' then
    update public.investment_accounts set period=period+1 where child_id=child;
  end if;
  return investment.receipt(actor,request);
end $$;

revoke all on all functions in schema investment from public,anon,authenticated,service_role;

-- Same trusted-family actor model as the ledger RPCs. No direct table grants.
create or replace function public.read_investment(p_actor_id uuid, p_child_id uuid, p_before date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not exists (
    select from public.app_users where id = p_actor_id and is_active
      and (role = 'parent' or (role = 'child' and id = p_child_id))
  ) then
    raise exception 'Investment access denied' using errcode = '42501';
  end if;

  with page as (
    select e.family_day, e.amount_usd, e.shares, q.published_at, q.answer
    from public.investment_entries e
    join public.investment_accounts a using (child_id, period)
    left join public.investment_quotes q on q.round_id = e.quote_round
    where e.child_id = p_child_id and e.source = 'gift' and (p_before is null or e.family_day < p_before)
    order by e.family_day desc limit 11
  ), visible as (
    select * from page order by family_day desc limit 10
  )
  select jsonb_build_object(
    'childId', p.child_id, 'period', p.period, 'timezone', a.timezone,
    'paused', plan.state = 'paused', 'pending', p.pending_usd,
    'personalPending', (select coalesce(sum(amount_usd),0) from public.investment_entries
      where child_id=p.child_id and period=p.period and source='contribution' and quote_round is null),
    'movements', coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'kind', e.source, 'period', e.period, 'created', t.created_at,
      'local', t.amount, 'currency', t.currency, 'usd', e.amount_usd, 'due', e.due_at,
      'shares', e.shares::text, 'price', (q.answer * 1e-8)::text, 'published', q.published_at,
      'profit', case when e.source='payout' then e.amount_usd - (
        select sum(h.amount_usd) from public.investment_entries h
        where h.child_id=e.child_id and h.period=e.period and h.source <> 'payout') end
    ) order by t.created_at desc,t.id)
    from public.investment_entries e join public.transactions t on t.id=e.transaction_id
    left join public.investment_quotes q on q.round_id=e.quote_round
    where e.child_id=p.child_id), '[]'::jsonb),
    'family', contributions.family, 'personal', p.invested_usd - contributions.family,
    'monthInvested', contributions.month_invested,
    'invested', p.invested_usd, 'shares', p.shares::text,
    'value', p.value_usd, 'profit', p.profit_usd,
    'price', p.price_usd::text, 'published', p.published_at,
    'previousPrice', p.published_at is not null and (
      not investment.week_open(statement_timestamp()) or
      statement_timestamp() - p.published_at > interval '24 hours'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'day', family_day, 'amount', amount_usd, 'shares', shares::text,
      'published', published_at, 'price', (answer * 1e-8)::text
    ) order by family_day desc) from visible), '[]'::jsonb),
    'more', (select count(*) > 10 from page)
  ) into result
  from investment.positions p join public.investment_accounts a using (child_id)
  join public.app_users u on u.id = p.child_id and u.role = 'child' and u.is_active
  cross join lateral (
    select coalesce(sum(e.amount_usd) filter (where e.source = 'gift'), 0) family,
      coalesce(sum(e.amount_usd) filter (where
        date_trunc('month', q.published_at at time zone a.timezone) =
        date_trunc('month', statement_timestamp() at time zone a.timezone)), 0) month_invested
    from public.investment_entries e join public.investment_quotes q on q.round_id = e.quote_round
    where e.child_id = p.child_id and e.period = p.period
  ) contributions
  cross join public.investment_plan plan
  where p.child_id = p_child_id and plan.state <> 'disabled';
  return result;
end;
$$;
revoke all on function public.read_investment(uuid,uuid,date) from public;
grant execute on function public.read_investment(uuid,uuid,date) to anon, authenticated, service_role;
