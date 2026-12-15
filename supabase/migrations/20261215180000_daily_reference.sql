-- A closed period preserves unfilled principal at face value, including cash-only exits.
alter table public.investment_entries drop constraint investment_source,
  add constraint investment_source check (
    (source='gift' and transaction_id is null and amount_usd=5) or
    (source in ('contribution','payout') and transaction_id is not null
      and amount_usd>0 and amount_usd<'Infinity'::numeric)
  );

create view investment.pending_entries as
  select e.* from public.investment_entries e join public.investment_accounts a using(child_id,period)
  where e.quote_round is null and e.source<>'payout';
revoke all on investment.pending_entries from public,anon,authenticated,service_role;

create function investment.session_end(d date) returns time language sql immutable strict set search_path='' as $$
  select case when d between '2026-12-15' and '2027-12-31' and extract(isodow from d)<=5
    and d not in ('2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26',
      '2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24')
    then case when d in ('2026-12-24','2027-11-26') then time '13:00' else time '16:00' end end
$$;

create or replace function investment.watch_quote() returns public.investment_quotes
language sql volatile set search_path='' as $$
  with clock as (select investment.settlement_time() ts),
  samples as (
    select slot,finished,ts,data->'dex' dex,
      (data#>>'{rest,generated}')::timestamptz published,
      (data#>>'{rest,bid}')::numeric bid,(data#>>'{rest,ask}')::numeric ask
    from spy_watch.samples cross join clock
    where slot between floor(extract(epoch from ts)/60)-2 and floor(extract(epoch from ts)/60)
      and data->'rest' @> '{"error":null}' and data->'dex' @> '{"paused":false}'
      and data#>>'{dex,error}' is null
  )
  select slot::numeric,4663,'rest:0x117cc2133c37b721f49de2a7a74833232b3b4c0c'::text,
    8,round((bid+ask)*5e7),(dex->>'height')::bigint,published,ts
  from samples
  where finished between ts-interval '90 seconds' and ts
    and published between ts-interval '120 seconds' and ts
    and published between finished-interval '60 seconds' and finished
    and floor(extract(epoch from finished)/60)=slot
    and bid>0 and ask>=bid and ask<'Infinity'::numeric and ask<=bid*1.002
    and (dex->>'height')::bigint>0
    and (published at time zone 'America/New_York')::time>=time '10:00'
    and (ts at time zone 'America/New_York')::time <
      investment.session_end((ts at time zone 'America/New_York')::date)
  order by slot limit 1
$$;

create or replace function investment.watch_tick() returns text language plpgsql set search_path='' as $$
declare
  q public.investment_quotes;
  prev public.investment_quotes;
  n integer:=0;
  outcome text:='waiting';
begin
  if not exists(select from investment.watch_project) then return 'unbound'; end if;
  if investment.begin_tick()->>'generation' is null then return 'inactive'; end if;
  select * into prev from public.investment_quotes order by round_id desc limit 1;
  if prev.round_id is null or (prev.published_at at time zone 'America/New_York')::date
       < (investment.settlement_time() at time zone 'America/New_York')::date then
    q:=investment.watch_quote();
    if q is not null and (prev.round_id is null or (q.proxy=prev.proxy and q.round_id>prev.round_id
        and q.block_number>=prev.block_number)) then
      insert into public.investment_quotes select (q).*;
      update public.investment_entries e set quote_round=q.round_id,shares=investment.units(e.amount_usd,q.answer)
        from investment.pending_entries p where p.id=e.id and p.due_at<=q.published_at;
      get diagnostics n=row_count;
      outcome:='accepted';
    end if;
  end if;
  update investment.tick_status set finished_at=clock_timestamp(),status=outcome,filled=n where singleton;
  return outcome;
end $$;

-- A missing daily mark stays visible through weekends, until the next successful mark.
create function investment.daily_health() returns text language plpgsql set search_path='' as $$
declare
  ts timestamptz:=investment.settlement_time();
  ny timestamp:=ts at time zone 'America/New_York';
  required_day date;
  enabled timestamptz;
begin
  select enabled_at into enabled from public.investment_plan where state='active';
  if not found then return 'closed'; end if;
  if ny::date>date '2027-12-31' then return 'calendar'; end if;
  if not exists(select from investment.tick_status where finished_at>=ts-interval '3 minutes')
    then return 'tick'; end if;
  if exists(select from public.investment_accounts a
      cross join lateral (select (((ts-interval '3 minutes') at time zone a.timezone)-interval '8 hours')::date due_day) d
      where d.due_day>=(a.opened_at at time zone a.timezone)::date and investment.due_time(a.opened_at,a.timezone,d.due_day)<=ts-interval '3 minutes'
      and not exists(select from public.investment_entries e where e.child_id=a.child_id
        and e.source='gift' and e.family_day=d.due_day))
    then return 'gift'; end if;
  select max(ny::date-i) into required_day from generate_series(0,7) i
    where ny::date-i+investment.session_end(ny::date-i)<=ny
      and ny::date-i+investment.session_end(ny::date-i)>(enabled at time zone 'America/New_York');
  if required_day is not null and not exists(select from public.investment_quotes
      where published_at >= (required_day+time '10:00') at time zone 'America/New_York')
    then return 'missing'; end if;
  return 'ok';
end $$;

create or replace function investment.protect_account() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.transactions t join public.investment_entries e on e.transaction_id=t.id
    where t.account_id=old.id and ((exists(select from investment.pending_entries where id=e.id) and not new.is_active) or new.owner_child_id <> old.owner_child_id
      or new.currency <> old.currency)) then
    raise exception 'Investment account link is still required';
  end if;
  return new;
end $$;
create or replace function investment.settle(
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
    where id in (select id from investment.pending_entries) and due_at <= q.published_at;
  get diagnostics filled = row_count;
  return filled;
end;
$$;

create or replace function investment.transfer(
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
  elsif exists(select from investment.watch_project) then
    if usd is not null or fetch_generation is distinct from plan.generation or observation is distinct from null
      then raise exception 'Invalid movement'; end if;
    perform investment.book_gifts();
    select * into strict pos from investment.positions where child_id=child;
    stamp:=investment.settlement_time();
    if (stamp at time zone inv.timezone)::date<>due_day
      or (investment.due_time(inv.opened_at,inv.timezone,due_day)<=stamp and not exists(
        select from public.investment_entries where child_id=child and source='gift' and family_day=due_day))
      or (pos.shares>0 and pos.value_usd is null) then raise exception 'Position not ready'; end if;
    usd:=coalesce(pos.value_usd,0)+pos.pending_usd;
    if usd<=0 then raise exception 'Position not ready'; end if;
    if pos.shares>0 then
      select round_id into strict quote_id from public.investment_quotes order by round_id desc limit 1;
      quantity:=pos.shares;
    end if;
    due:=case when quantity is null then stamp else pos.published_at end;
    terms:=jsonb_build_object('child',child,'account',account,'currency',a.currency,
      'local',local_amount,'period',inv.period,'shares',quantity::text,'round',quote_id::text,
      'usd',usd,'pending',pos.pending_usd,'generation',plan.generation,
      'price',case when quantity is not null then pos.price_usd::text end,
      'published',case when quantity is not null then due end,'request',request,'actor',actor,'observed',stamp);
    if preview is null then return terms; end if;
    if (preview-'observed') is distinct from (terms-'observed') or (preview->>'observed') is null
      or (preview->>'observed')::timestamptz not between stamp-interval '5 minutes' and stamp
      then raise exception 'Preview changed'; end if;
  else
    if usd is not null or fetch_generation is distinct from plan.generation or
       not (observation is not null) or observation.proxy like 'rest:%' or
       session_verified is not true or oracle_paused is not false or sequencer_ready is not true or observation.observed_at < stamp - interval '60 seconds'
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

create or replace function investment.admin_status(target text) returns jsonb
language plpgsql set search_path='' set timezone='UTC' as $$
declare
  cfg investment.clearance;
  credentials boolean:=false;
  scheduled boolean:=false;
  result jsonb;
begin
  cfg:=investment.market_config(target);
  if target<>'local' and to_regnamespace('vault') is not null then
    execute $q$select count(*)=2 from vault.decrypted_secrets where
      (name='spy_project_url' and decrypted_secret='https://'||$1||'.supabase.co')
      or (name='spy_tick_secret' and length(decrypted_secret)>=32)$q$ into credentials using target;
  end if;
  if to_regnamespace('cron') is not null then
    execute $q$select count(*)=1 from cron.job where jobname='homebank-spy-tick' and active
      and schedule='*/15 * * * *' and command='select investment.dispatch_tick()'$q$ into scheduled;
  end if;
  if exists(select from investment.watch_project where project=target) then
    select exists(select from cron.job where jobname='homebank-spy-settle' and active
      and schedule='* * * * *' and command='select investment.watch_tick()') into scheduled;
    select scheduled and exists(select from cron.job where jobname='homebank-spy-watch' and active)
      and exists(select from vault.decrypted_secrets where name='spy_watch_url'
        and decrypted_secret='https://'||target||'.supabase.co') into credentials;
    cfg.valid_until:='2028-01-01 00:00+00';
    cfg.uptime_feed:=null;
  end if;
  select jsonb_build_object(
    'project',target,'state',p.state,'enabledAt',p.enabled_at,'generation',p.generation::text,
    'timezone',s.timezone,'day',(clock_timestamp() at time zone s.timezone)::date,
    'frozen',exists(select from investment.restore_guard),'credentials',credentials,
    'scheduled',scheduled,'clearanceUntil',cfg.valid_until,'uptimeFeed',cfg.uptime_feed,
    'parents',(select jsonb_agg(jsonb_build_object('id',id,'name',name) order by id)
      from public.app_users where is_active and role='parent'),
    'children',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name) order by u.id)
      from public.app_users u where u.is_active and u.role='child'),'[]'),
    'accounts',(select jsonb_agg(jsonb_build_object('id',id,'child',owner_child_id,'name',name,'currency',currency)
      order by id) from public.accounts where is_active),
    'positions',(select jsonb_agg(to_jsonb(v)||jsonb_build_object('shares',v.shares::text,
        'day',(investment.settlement_time() at time zone i.timezone)::date) order by child_id)
      from investment.positions v join public.investment_accounts i using(child_id)),
    'pending',(select coalesce(sum(amount_usd),0) from investment.pending_entries),
    'earliest',(select min(due_at) from investment.pending_entries),
    'lastQuote',(select jsonb_build_object('round',round_id::text,'published',published_at,'observed',observed_at)
      from public.investment_quotes order by round_id desc limit 1),
    'tick',(select to_jsonb(t) from investment.tick_status t)
  ) into strict result from public.investment_plan p cross join public.settings s
    where s.id='00000000-0000-0000-0000-000000000001';
  return result;
end $$;

create or replace function investment.admin_move(target text, actor uuid, child uuid, account uuid,
  kind text, amount numeric, usd numeric, request uuid, expected jsonb,
  obs jsonb default null, terms jsonb default null)
returns jsonb language plpgsql set search_path='' set timezone='UTC' as $$
declare
  saved jsonb;
  cfg investment.clearance;
  g bigint;
  verdict jsonb;
  quote public.investment_quotes;

  a public.accounts;
  inv public.investment_accounts;
begin
  if not public.is_active_parent(actor) or request is null then raise exception 'Invalid parent'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ledger-request:'||actor::text||':'||request::text,0));
  saved:=investment.receipt(actor,request);
  if saved is not null then
    if not (saved @> jsonb_build_object('kind',kind,'child',child,'account',account,'local',amount))
      or (kind='contribution' and (saved->>'usd')::numeric is distinct from usd)
      or (kind='payout' and usd is not null) then raise exception 'Request mismatch'; end if;
    return saved;
  end if;
  perform 1 from public.app_users where id in (actor,child) order by id for share;
  select * into strict a from public.accounts where id=account and is_active and owner_child_id=child for update;
  select generation into strict g from public.investment_plan where state='active' for update;
  select * into strict inv from public.investment_accounts where child_id=child for update;
  if expected is distinct from jsonb_build_object('currency',a.currency,'name',a.name,
     'childName',(select name from public.app_users where id=child),'period',inv.period,
     'generation',g::text,'day',(investment.settlement_time() at time zone inv.timezone)::date)
    then raise exception 'Preview changed'; end if;
  perform 1 from investment.clearance for share;
  if exists(select from investment.watch_project where project=target) then
    if kind='contribution' then
      return investment.transfer(actor,child,account,kind,amount,usd,request);
    end if;
    if kind is distinct from 'payout' then raise exception 'Invalid movement'; end if;
    return investment.transfer(actor,child,account,kind,amount,usd,request,terms,null,g);
  end if;
  cfg:=investment.market_config(target);
  if (target is distinct from 'local' or kind='payout') and cfg.project is null then raise exception 'Not cleared'; end if;
  if kind='contribution' then
    return investment.transfer(actor,child,account,kind,amount,usd,request);
  end if;
  if kind is distinct from 'payout' or obs->>'feed' is distinct from cfg.uptime_feed
    then raise exception 'Invalid feed'; end if;
  perform investment.book_gifts();
  verdict:=investment.finish_tick(g,obs,cfg.sessions,cfg.recovery_seconds);
  if verdict->>'status' is distinct from 'accepted' then raise exception 'Quote rejected: %',verdict->>'status'; end if;
  select * into strict quote from public.investment_quotes where round_id=(obs->>'round')::numeric;
  quote.observed_at:=(obs->>'observed')::timestamptz;
  quote.block_number:=(obs->>'block')::bigint;
  return investment.transfer(actor,child,account,kind,amount,usd,request,terms,quote,g,true,false,true);
end $$;
revoke all on all functions in schema investment from public,anon,authenticated,service_role;
