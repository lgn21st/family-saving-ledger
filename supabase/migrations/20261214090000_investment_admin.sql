-- Local to the environment. Only populate after independent market and deployment review.
create table investment.clearance (
  singleton boolean primary key default true check(singleton),
  project text not null check(project ~ '^[a-z0-9]{20}$' or project='local'),
  reviewed_at timestamptz not null default now(),
  valid_until timestamptz not null check(isfinite(valid_until) and valid_until>reviewed_at),
  uptime_feed text not null check(uptime_feed ~ '^0x[0-9a-fA-F]{40}$'),
  sessions jsonb not null check(jsonb_typeof(sessions)='array' and jsonb_array_length(sessions)>0),
  recovery_seconds integer not null check(recovery_seconds>0)
);

alter table investment.tick_status add column last_accepted_at timestamptz;
create function investment.record_acceptance() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status='accepted' then new.last_accepted_at:=new.finished_at; end if;
  return new;
end $$;
create trigger tick_accepted before update on investment.tick_status
  for each row execute function investment.record_acceptance();

create function investment.market_config(target text) returns investment.clearance
language sql set search_path='' set timezone='UTC' as $$
  select c from investment.clearance c where project=target and reviewed_at<=clock_timestamp()
    and valid_until>clock_timestamp() and exists(select from jsonb_array_elements(sessions) s
      where (s->>1)::timestamptz>clock_timestamp()
        and (s->>0)::timestamptz<(s->>1)::timestamptz
        and (s->>1)::timestamptz-(s->>0)::timestamptz<=interval '5 days')
$$;

create function investment.admin_status(target text) returns jsonb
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
    'pending',(select coalesce(sum(amount_usd),0) from public.investment_entries where quote_round is null),
    'earliest',(select min(due_at) from public.investment_entries where quote_round is null),
    'lastQuote',(select jsonb_build_object('round',round_id::text,'published',published_at,'observed',observed_at)
      from public.investment_quotes order by round_id desc limit 1),
    'tick',(select to_jsonb(t) from investment.tick_status t)
  ) into strict result from public.investment_plan p cross join public.settings s
    where s.id='00000000-0000-0000-0000-000000000001';
  return result;
end $$;

create function investment.admin_plan(target text, action text, preview jsonb) returns jsonb
language plpgsql set search_path='' set timezone='UTC' as $$
declare
  current_plan public.investment_plan;
  snapshot jsonb;
begin
  if action is null or action not in ('enable','pause','resume') or target is null
    or (target<>'local' and target !~ '^[a-z0-9]{20}$') then raise exception 'Invalid plan command'; end if;
  lock table public.app_users in share row exclusive mode;
  perform 1 from public.settings for share;
  select * into strict current_plan from public.investment_plan for update;
  if exists(select from investment.restore_guard) then raise exception 'Frozen'; end if;
  if action='enable' and current_plan.state<>'disabled' then return to_jsonb(current_plan); end if;
  perform 1 from investment.clearance for share;
  snapshot:=investment.admin_status(target);
  if preview is distinct from (snapshot - array['accounts','positions','pending','earliest','lastQuote','tick'])
    then raise exception 'Preview changed'; end if;
  if action<>'pause' then
    if jsonb_array_length(snapshot->'children')=0 then raise exception 'No children'; end if;
    if target<>'local' and (snapshot->>'clearanceUntil' is null or snapshot->>'credentials'<>'true')
      then raise exception 'Not cleared'; end if;
  end if;
  current_plan:=investment.change_plan(action);
  if action='enable' and (current_plan.enabled_at at time zone (snapshot->>'timezone'))::date
    <> (snapshot->>'day')::date then raise exception 'Preview changed'; end if;
  if target<>'local' and action<>'pause' then
    perform investment.schedule_ticks();
    perform investment.dispatch_tick();
  end if;
  return to_jsonb(current_plan);
end $$;

create function investment.admin_move(target text, actor uuid, child uuid, account uuid,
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
