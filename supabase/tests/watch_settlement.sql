do $test$
declare
  c uuid:=gen_random_uuid();
  p uuid:=gen_random_uuid();
  a uuid:=gen_random_uuid();
  r uuid:=gen_random_uuid();
  g bigint;
  terms jsonb;
  expected jsonb;
  t timestamptz:='2026-12-15 15:00:01+00';
begin
  execute $ddl$create or replace function investment.settlement_time() returns timestamptz
    language sql volatile set search_path='' as $$select current_setting('test.instant')::timestamptz$$$ddl$;
  execute replace(pg_get_functiondef('investment.book_gifts()'::regprocedure),'clock_timestamp()', 'investment.settlement_time()');
  perform set_config('test.instant',t::text,true);
  delete from investment.restore_guard;
  delete from public.investment_entries;
  delete from public.investment_quotes;
  delete from public.investment_accounts;
  delete from spy_watch.samples;
  update public.investment_plan set state='disabled',enabled_at=null;
  insert into public.app_users(id,name,role,pin) values(p,'测试家长','parent','1111'),(c,'测试孩子','child','2222');
  insert into public.accounts(id,name,currency,owner_child_id,created_by) values(a,'测试储蓄','SGD',c,p);
  insert into investment.watch_project(project) values('aaaaaaaaaaaaaaaaaaaa');
  update public.investment_plan set state='active',enabled_at=t-interval '1 hour' returning generation into g;
  insert into public.investment_accounts(child_id,opened_at,timezone) values(c,t-interval '1 hour','Asia/Singapore');
  if investment.watch_tick()<>'waiting' then raise exception 'Missing price'; end if;
  insert into spy_watch.samples(slot,finished,data,health)
    values(floor(extract(epoch from t)/60),t,
      '{"rest":{"error":null,"bid":699.9,"ask":700.1,"generated":"2026-12-15T14:59:59Z"},
        "dex":{"paused":false,"valid":true,"height":100,"pools":[{},{}]}}','{"reason":"ok","down":true}');
  if investment.watch_tick()<>'waiting' or not exists(select from investment.positions where child_id=c and pending_usd=5)
    then raise exception 'Before ten'; end if;
  update spy_watch.samples set health='{"reason":"dex","down":true}',
    data=jsonb_set(data,'{rest,generated}','"2026-12-15T15:00:00Z"');
  if investment.watch_tick()<>'accepted' then raise exception 'No fill'; end if;
  perform investment.watch_tick();
  if not exists(select from investment.positions where child_id=c and invested_usd=5 and pending_usd=0 and price_usd=700)
    or (select count(*) from public.investment_quotes)<>1 then raise exception 'Replay'; end if;
  expected:=jsonb_build_object('currency','SGD','name','测试储蓄','childName','测试孩子','period',1,
    'generation',g::text,'day','2026-12-15');
  -- Future contribution and weekend gifts are returned at face value.
  insert into public.transactions(account_id,type,amount,currency,note,created_by)
    values(a,'deposit',100,'SGD','测试',p);
  perform investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'contribution',100,77,gen_random_uuid(),expected);
  perform set_config('test.instant','2026-12-19 03:00+00',true);
  expected:=expected||'{"day":"2026-12-19"}';
  terms:=investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',6,null,r,expected);
  if not terms @> '{"pending":97,"usd":102}' then raise exception 'Mixed payout %',terms; end if;
  begin
    perform investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',6,null,r,expected,null,terms||'{"usd":1}');
    raise exception 'Tampered preview';
  exception when others then if sqlerrm<>'Preview changed' then raise; end if; end;
  perform investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',6,null,r,expected,null,terms);
  if public.get_account_balance(a)<>6 then raise exception 'Payout'; end if;
  perform investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',6,null,r,expected,null,terms);
  if exists(select from investment.pending_entries) or public.get_account_balance(a)<>6
    or not (public.read_investment(c,c) @> '{"period":2,"pending":0}') then raise exception 'Replay'; end if;
  perform set_config('test.instant','2026-12-20 03:00+00',true);
  expected:=expected||'{"day":"2026-12-20","period":2}';
  r:=gen_random_uuid();
  terms:=investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',7,null,r,expected);
  if not terms @> '{"usd":5,"round":null,"pending":5}' then raise exception 'Cash only'; end if;
  perform investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',7,null,r,expected,null,terms);
  if public.get_account_balance(a)<>13 or exists(select from investment.pending_entries)
    then raise exception 'Cash balance'; end if;
  perform set_config('test.instant','2026-12-21 15:00:01+00',true);
  insert into spy_watch.samples(slot,finished,data,health)
    select floor(extract(epoch from investment.settlement_time())/60),investment.settlement_time(),
      jsonb_set(data,'{rest,generated}','"2026-12-21T15:00:00Z"'),health from spy_watch.samples;
  if investment.watch_tick()<>'accepted' then raise exception 'Monday price'; end if;
  if exists(select from public.investment_entries where period<3
      and family_day>'2026-12-15' and source<>'payout' and quote_round is not null)
    or not (public.read_investment(c,c) @> '{"period":3,"invested":5,"pending":0}')
    then raise exception 'Closed cash reinvested'; end if;
  if investment.watch_tick()<>'waiting' then raise exception 'Stale'; end if;
  update investment.tick_status set finished_at=investment.settlement_time();
  if investment.daily_health()<>'ok' then raise exception 'Recovery'; end if;
  perform set_config('test.instant','2026-12-22 21:01:00+00',true);
  if investment.daily_health()<>'tick' then raise exception 'Missing heartbeat'; end if;
  update investment.tick_status set finished_at=investment.settlement_time();
  if investment.daily_health()<>'gift' then raise exception 'Missing gift'; end if;
  perform investment.book_gifts();
  if investment.daily_health()<>'missing' then raise exception 'Missing price alert'; end if;
  perform investment.change_plan('pause');
  if investment.watch_tick()<>'inactive' then raise exception 'Pause'; end if;
  raise exception 'WATCH_SETTLEMENT_PASSED';
end $test$;
