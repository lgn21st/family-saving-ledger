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
      '{"rest":{"bid":699.9,"ask":700.1,"generated":"2026-12-15T14:59:53Z"},
        "dex":{"paused":false,"valid":true,"height":100,"pools":[{},{}]}}','{"reason":"ok","down":true}');
  if investment.watch_tick()<>'waiting' or not exists(select from investment.positions where child_id=c and pending_usd=5)
    then raise exception 'Down'; end if;
  update spy_watch.samples set health='{"reason":"ok","down":false}';
  if investment.watch_tick()<>'accepted' then raise exception 'No fill'; end if;
  perform investment.watch_tick();
  if not exists(select from investment.positions where child_id=c and invested_usd=5 and pending_usd=0 and price_usd=700)
    or (select count(*) from public.investment_quotes)<>1 then raise exception 'Replay'; end if;
  expected:=jsonb_build_object('currency','SGD','name','测试储蓄','childName','测试孩子','period',1,
    'generation',g::text,'day','2026-12-15');
  terms:=investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',6,null,r,expected);
  perform set_config('test.instant',(t+interval '1 second')::text,true);
  perform investment.admin_move('aaaaaaaaaaaaaaaaaaaa',p,c,a,'payout',6,null,r,expected,null,terms);
  if public.get_account_balance(a)<>6 then raise exception 'Payout'; end if;
  perform set_config('test.instant',(t+interval '3 minutes')::text,true);
  if investment.watch_tick()<>'waiting' then raise exception 'Stale'; end if;
  perform investment.change_plan('pause');
  if investment.watch_tick()<>'inactive' then raise exception 'Pause'; end if;
  raise exception 'WATCH_SETTLEMENT_PASSED';
end $test$;
