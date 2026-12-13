do $test$
declare
  c uuid:=gen_random_uuid();
  g bigint;
  tick jsonb;
  signals jsonb := '{"chain":4663,"proxy":"0x319724394d3a0e3669269846abe664cd621f9f6a","name":"RHSPY / USD",
    "decimals":8,"round":"18446744073709551996","answer":"75000000000","block":100,
    "updated":"2026-12-14T00:12:00Z","observed":"2026-12-14T00:14:59Z","blockTime":"2026-12-14T00:14:58Z",
    "paused":false,"sequencerUp":true,"sequencerSince":"2026-12-10T01:00:00Z"}';
  windows jsonb := '[["2026-12-13T23:00:00Z","2026-12-18T22:00:00Z"]]';
  scheduled_id bigint;
  req bigint;
  check_row record;
begin
  if exists(select from pg_proc p cross join (values('anon'),('authenticated'),('service_role')) r(actor)
    where p.pronamespace='investment'::regnamespace and has_function_privilege(actor,p.oid,'execute'))
    then raise exception 'Unexpected private function access'; end if;
  execute $ddl$create or replace function investment.settlement_time() returns timestamptz
    language sql volatile set search_path='' as $$select '2026-12-14 08:15+08'::timestamptz$$$ddl$;
  execute replace(pg_get_functiondef('investment.book_gifts()'::regprocedure),'clock_timestamp()', 'investment.settlement_time()');
  delete from investment.restore_guard;
  delete from public.investment_entries;
  delete from public.investment_quotes;
  delete from public.investment_accounts;
  update public.investment_plan set state='disabled',enabled_at=null;
  if investment.dispatch_tick() is not null or investment.begin_tick()->>'status'<>'inactive'
    then raise exception 'Disabled plan ran'; end if;
  insert into public.app_users(id,name,role,pin) values(c,'模拟','child','1111');
  update public.investment_plan set state='active',enabled_at='2026-12-12 09:00+08' returning generation into g;
  insert into public.investment_accounts(child_id,opened_at,timezone) values(c,'2026-12-12 09:00+08','Asia/Singapore');
  tick:=investment.begin_tick();
  if tick->>'gifts'<>'3' or investment.begin_tick()->>'gifts'<>'0' then raise exception 'Wrong catchup'; end if;
  for check_row in select * from (values
    ('{"error":"timeout"}'::jsonb,windows,'oracle_error'),
    ('{"paused":true}',windows,'paused_or_unknown'),
    ('{"chain":1}',windows,'invalid_quote'),
    ('{"updated":"2026-12-11T16:00:00Z"}',windows,'stale'),
    ('{"updated":"2026-12-13T20:00:00Z"}',windows,'closed'),
    ('{}','[]','session_unverified'),
    ('{}','[["2026-12-14T00:13:00Z","2026-12-14T02:00:00Z"]]','session_unverified'),
    ('{"sequencerUp":false}',windows,'sequencer_unverified'),
    ('{"sequencerSince":"2026-12-14T00:01:00Z"}',windows,'sequencer_unverified')
  ) t(patch,calendar,expected) loop
    tick:=investment.finish_tick(g,signals||check_row.patch,check_row.calendar,3600);
    if tick->>'status' is distinct from check_row.expected then raise exception 'Unexpected status %',tick; end if;
  end loop;
  if exists(select from public.investment_quotes) then raise exception 'Unverified quote saved'; end if;
  insert into investment.restore_guard values(true);
  if investment.begin_tick()->>'status'<>'inactive' or investment.finish_tick(g,signals,windows,3600)->>'status'<>'inactive'
    or investment.dispatch_tick() is not null then raise exception 'Restore guard bypassed'; end if;
  delete from investment.restore_guard;
  update public.investment_plan set state='paused';
  update public.investment_plan set state='active';
  if investment.finish_tick(g,signals,windows,3600)->>'status'<>'inactive' then raise exception 'Stale generation'; end if;
  g:=(investment.begin_tick()->>'generation')::bigint;
  if investment.finish_tick(g,signals,windows,3600)->>'filled'<>'3' then raise exception 'No fills'; end if;
  if investment.finish_tick(g,signals,windows,3600)->>'filled'<>'0' or
    (select value_usd from investment.positions where child_id=c)<>15 then raise exception 'Bad replay'; end if;

  -- Only queue inside this rolled-back transaction. No HTTP request is released.
  -- Point the rollback-only dispatcher at test names, leaving existing secrets untouched.
  execute replace(replace(pg_get_functiondef('investment.dispatch_tick()'::regprocedure),
    'spy_project_url','test_url_'||c::text),'spy_tick_secret','test_secret_'||c::text);
  perform vault.create_secret('https://aaaaaaaaaaaaaaaaaaaa.supabase.co','test_url_'||c::text);
  perform vault.create_secret(repeat('x',32),'test_secret_'||c::text);
  scheduled_id:=investment.schedule_ticks();
  if investment.schedule_ticks()<>scheduled_id or not exists(select from cron.job where jobid=scheduled_id
    and schedule='*/15 * * * *' and command='select investment.dispatch_tick()')
    then raise exception 'Bad job'; end if;
  req:=investment.dispatch_tick();
  if not exists(select from net.http_request_queue where id=req and headers->>'x-spy-signature'=
    encode(extensions.hmac('spy-tick:'||(headers->>'x-spy-time'),repeat('x',32),'sha256'),'hex')
    and headers::text not like '%'||repeat('x',32)||'%'
    and url='https://aaaaaaaaaaaaaaaaaaaa.supabase.co/functions/v1/spy-tick')
    then raise exception 'Missing authenticated request'; end if;
  raise exception 'INVESTMENT_TICK_TESTS_PASSED';
end
$test$;
