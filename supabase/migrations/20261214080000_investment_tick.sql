-- Operational state stays local. No job, credentials or active plan installed by migration.
create table investment.tick_status (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null,
  finished_at timestamptz,
  status text not null,
  filled integer not null default 0
);

create function investment.begin_tick() returns jsonb language plpgsql set search_path='' as $$
declare
  g bigint;
  gifts integer;
begin
  select generation into g from public.investment_plan where state='active' for update;
  if not found or exists(select from investment.restore_guard) then
    return jsonb_build_object('status','inactive');
  end if;
  gifts := investment.book_gifts();
  insert into investment.tick_status(started_at,status) values(clock_timestamp(),'fetching')
    on conflict(singleton) do update set started_at=excluded.started_at, finished_at=null,status='fetching',filled=0;
  return jsonb_build_object('generation',g::text,'gifts',gifts);
end $$;

create function investment.finish_tick(g bigint, obs jsonb, sessions jsonb, grace integer)
returns jsonb language plpgsql set search_path='' set timezone='UTC' as $$
declare
  stamp timestamptz;
  q public.investment_quotes;
  reason text;
  n integer := 0;
begin
  perform 1 from public.investment_plan where state='active' and generation=g for update;
  if not found or exists(select from investment.restore_guard) then
    return jsonb_build_object('status','inactive','filled',0);
  end if;
  stamp := investment.settlement_time();
  if obs is null or obs ? 'error' then reason := 'oracle_error';
  else
    q := row((obs->>'round')::numeric,(obs->>'chain')::integer,lower(obs->>'proxy'),
      (obs->>'decimals')::integer,(obs->>'answer')::numeric,(obs->>'block')::bigint,
      (obs->>'updated')::timestamptz,(obs->>'observed')::timestamptz);
    reason := case
      when not (q is not null) or obs->>'name' is distinct from 'RHSPY / USD'
        or q.chain_id<>4663 or q.proxy<>'0x319724394d3a0e3669269846abe664cd621f9f6a'
        or q.decimals<>8 or q.answer<=0 or q.round_id<=0 or q.block_number<=0
        or q.published_at>q.observed_at or q.observed_at>stamp then 'invalid_quote'
      when not investment.week_open(stamp) or not investment.week_open(q.published_at) then 'closed'
      when stamp-q.published_at>interval '24 hours' or stamp-q.observed_at>interval '60 seconds'
        or obs->>'blockTime' is null or (obs->>'blockTime')::timestamptz not between stamp-interval '60 seconds' and stamp
        then 'stale'
      when obs->'paused' is distinct from 'false'::jsonb then 'paused_or_unknown'
      when not exists(select from jsonb_array_elements(sessions) s
        where isfinite((s->>0)::timestamptz) and isfinite((s->>1)::timestamptz)
          and (s->>0)::timestamptz <= q.published_at and stamp < (s->>1)::timestamptz
          and (s->>1)::timestamptz-(s->>0)::timestamptz <= interval '5 days')
        then 'session_unverified'
      when obs->'sequencerUp' is distinct from 'true'::jsonb or grace is null or grace<=0
        or obs->>'sequencerSince' is null or not isfinite((obs->>'sequencerSince')::timestamptz)
        or (obs->>'blockTime')::timestamptz-(obs->>'sequencerSince')::timestamptz <= make_interval(secs=>grace)
        or q.published_at < (obs->>'sequencerSince')::timestamptz then 'sequencer_unverified'
      when exists(select from public.investment_quotes where round_id>q.round_id or published_at>q.published_at
        or block_number>q.block_number or (round_id=q.round_id and (answer,published_at)<>(q.answer,q.published_at)))
        then 'quote_conflict'
      else 'accepted' end;
    if reason='accepted' then
      n := investment.settle(g,q,obs->>'name',true,false,true);
      if not exists(select from public.investment_quotes where round_id=q.round_id) then reason:='expired'; end if;
    end if;
  end if;
  update investment.tick_status set finished_at=clock_timestamp(),status=reason,filled=n;
  return jsonb_build_object('status',reason,'filled',n);
end $$;

-- Private job body. The cron command never contains a secret. Extensions are host-only.
create function investment.dispatch_tick() returns bigint language plpgsql set search_path='' as $$
declare
  endpoint text;
  token text;
  request_id bigint;
  epoch_seconds text := floor(extract(epoch from clock_timestamp()))::text;
  signature text;
begin
  if not exists(select from public.investment_plan where state='active')
    or exists(select from investment.restore_guard) then return null; end if;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name='spy_project_url'$q$ into strict endpoint;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name='spy_tick_secret'$q$ into strict token;
  if endpoint is null or endpoint !~ '^https://[a-z0-9]{20}[.]supabase[.]co$'
    or token is null or length(token)<32 then raise exception 'Invalid SPY scheduler configuration'; end if;
  -- Do not put the reusable Vault secret into pg_net's request queue.
  execute $q$select encode(extensions.hmac('spy-tick:'||$1,$2,'sha256'),'hex')$q$
    into signature using epoch_seconds,token;
  execute $q$select net.http_post(url:=$1, headers:=jsonb_build_object('x-spy-time',$2,'x-spy-signature',$3),
    body:='{}'::jsonb, timeout_milliseconds:=100000)$q$
    into request_id using endpoint||'/functions/v1/spy-tick',epoch_seconds,signature;
  return request_id;
end $$;

create function investment.schedule_ticks() returns bigint language plpgsql set search_path='' as $$
declare
  job bigint;
begin
  perform 1 from public.investment_plan where state='active' for update;
  if not found or exists(select from investment.restore_guard) or to_regnamespace('net') is null
    then raise exception 'SPY scheduler unavailable'; end if;
  execute $q$select cron.schedule('homebank-spy-tick','*/15 * * * *','select investment.dispatch_tick()')$q$ into job;
  return job;
end $$;
revoke all on all functions in schema investment from public,anon,authenticated,service_role;
